import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import {exercise} from './design-fixture.mjs';
import {hash} from '../../src/files.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {prepare} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {validateProject} from '../src/contract.mjs';
import {contentValue} from '../../src/content.mjs';
import {assistant} from '../assistant.mjs';

const scene=s=>s.job.manifest.compositions[0];
const source=process.argv[2];
async function compare(a,b,out) {
  const frame=async(page,k)=>{
    await page.evaluate(f=>window.seekFrame(f),k);
    const bytes=await page.screenshot();
    return hash(PNG.sync.read(Buffer.from(bytes)).data);
  };
  const graph=s=>validateProject(s.registry,s.job.manifest,s.job.values).get(scene(s).id);
  const signature=(g,k)=>{
    const {cues,visuals}=g.frame(k);
    return JSON.stringify([cues,visuals.map(({row,input})=>[row.id,row.alpha,row.tr,row.time,input])]);
  };
  const left=graph(a),right=graph(b);
  const rows=[];
  await withPage(a,async({page:p})=>withPage(b,async({page:q})=>{
    for(const k of [35,...Array.from({length:360},(_,i)=>90+i)]) {
      const [first,second]=await Promise.all([frame(p,k),frame(q,k)]);
      if(k===35)assert.notEqual(first,second);
      else {
        assert.equal(first,second,'RGBA '+k);
        assert.equal(signature(left,k),signature(right,k),'timing '+k);
      }
      rows.push({k,first,second});
    }
  }));
  fs.writeFileSync(path.join(out,'frames.json'),JSON.stringify(rows));
  const samples=await Promise.all([a,b].map(snapshot=>mixAudio(snapshot)));
  const tail=s=>Buffer.from(s.buffer,s.byteOffset+3*48000*2*4,s.byteLength-3*48000*2*4);
  assert(tail(samples[0]).equals(tail(samples[1])));
  return {rgbaFrames:360,timing:360,samples:tail(samples[0]).length/4,pcm:hash(tail(samples[0]))};
}
await exercise('rebuild',source,async({out,directory,report,page,seek,set,openAI,send,shot,ready,save})=>{
  const original=await prepare({directory});
  const accept=async()=>{
    assert.equal(await page.$$eval('#aiSheet .comparisons img',items=>items.length),2);
    await page.click('#aiAccept');await ready();await save();await page.reload();await ready();
  };
  await seek(42);await openAI('rebuild');
  await page.select('[data-field=scope]','range');await set('[data-field=from]',0);await set('[data-field=to]',90);
  await send('重做前三秒。开场主标题改为「柚香正好」，开场底色改浅绿 #DDEFC0，必须在开场背景层上面新增一条独立可编辑的深绿短横线，x 50 y 94 宽 16 高 0.5。商品、品牌、价格及音效保持原样。');
  await shot('opening');await accept();
  const local=await prepare({directory});
  assert(scene(local).objects.length>scene(original).objects.length);
  fs.cpSync(directory,path.join(out,'前三秒'),{recursive:true});
  const compareTask=compare(original,local,out).then(v=>report.comparison=v).catch(e=>{report.errors.push(e.message);});
  await seek(389);await openAI('rebuild');await page.select('[data-field=scope]','all');
  await send('三个镜头统一重构成清爽的湖蓝主题。各镜头的背景色统一 #D9F6FC，主标题颜色 #143F65 并改成不同的短中文标题。每个镜头背景之上新增独立小圆点装饰，x 6 y 94。保留商品、价格、按钮、品牌和声音。');
  await shot('full');await accept();
  const full=await prepare({directory});
  assert(scene(full).objects.length>scene(local).objects.length);
  const check=validateProject(full.registry,full.job.manifest,full.job.values).get(scene(full).id);
  report.identities=[];
  for(const layer of scene(original).objects.filter(n=>['price','product','brand'].includes(n.role))) {
    const current=check.graph.nodes.get(layer.id);
    const field=layer.role==='product'?'asset':'text';
    assert.equal(contentValue(original.job.values,layer,field),contentValue(full.job.values,current,field));
    assert(check.describe(layer.id).controls.some(c=>c.key===field));
    report.identities.push(layer.id);
  }
  fs.cpSync(directory,path.join(out,'整片'),{recursive:true});
  await seek(42);await openAI('rebuild');
  await send('只调整首镜主标题为「开场预览」。');
  assert.equal(await page.$$eval('#aiSheet .comparisons img',n=>n.length),2);
  await page.click('#aiDiscard');await page.keyboard.press('Escape');await page.reload();await ready();
  const reopened=await prepare({directory});
  assert.deepEqual(reopened.job.manifest,full.job.manifest);assert.deepEqual(reopened.job.values,full.job.values);
  report.discard=true;
  const failed=()=>assistant({directory,state:full,signal:new AbortController().signal,
    invoke:async()=>JSON.stringify({layers:[{name:'坏图层',kind:'ellipse',anchor:scene(full).objects[1].id,color:'red'}]})},
    {action:'rebuild',frame:42,scope:{kind:'all'},id:scene(full).id,prompt:'无效方案',doc:{manifest:full.job.manifest,values:full.job.values}});
  await assert.rejects(failed,/颜色/);
  assert.deepEqual((await prepare({directory})).job.manifest,full.job.manifest);report.failed=true;
  await seek(42);await page.click('#assistant');await page.select('#aiMode','restore');
  await page.waitForFunction(()=>document.querySelector('#snapshots')?.options.length>=4);
  const key=await page.$eval('#snapshots',n=>Array.from(n.options).find(o=>o.textContent.includes('重做前三秒')).value);
  await page.select('#snapshots',key);
  await page.click('#aiRequest');await page.waitForFunction(()=>!document.querySelector('#aiMode').disabled);
  await shot('restore');await accept();
  const restored=await prepare({directory});
  assert.deepEqual(restored.job.manifest,original.job.manifest);assert.deepEqual(restored.job.values,original.job.values);
  report.restored=true;
  await compareTask;
});
