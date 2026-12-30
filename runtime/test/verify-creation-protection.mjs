import './offline-environment.mjs';
// No provider discovery. Every RPC is served by a local, deterministic fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {levels} from './rule-case.mjs';
import {fixture,revisionCase} from './creation-case.mjs';
import {installAuthor} from './offline-author.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {editLayers} from '../../src/layers.mjs';
import {prepare,still} from '../host.mjs';
import {startEditor} from '../editor.mjs';
import {hotfixStore} from '../hotfix.mjs';
import {saveJson,readJson} from '../../src/files.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-protect-'));
let server;
try{
  const directory=path.join(home,'project'),executable=path.join(home,'fixture.mjs');
  const setup=fixture(directory,false),{id}=setup;
  const {scene}=compileScene(revisionCase(),{...setup,files:setup.media,brief:''});
  const doc=replaceScene(setup.doc,id,scene);
  const starter=path.resolve(import.meta.dirname,'../../starter');
  const {art,components}=readJson(path.join(starter,'vidbricks-project.json'));
  fs.cpSync(path.join(starter,'src'),path.join(directory,'src'),{recursive:true});
  Object.assign(doc.manifest,{art,components});
  doc.manifest.componentVersions.Ribbon=1;
  scene.objects.push({id:'badge',name:'徽标',component:'Ribbon',props:{radius:12},content:{text:'徽标',color:'#265544'},
    pivot:[55,330],size:[80,36],from:0,to:90,scalable:true});
  doc.values=editLayers(scene,{...doc.values,content:{'gel-23':{asset:'gel-2.svg'}}},{sky:{locked:true}});
  const script=path.join(directory,'src/components/Ribbon.tsx'),originalScript=fs.readFileSync(script);
  const click=async(page,scope,label)=>{
    await page.waitForFunction((s,l)=>[...document.querySelectorAll(s+' button')].some(n=>n.textContent===l),{},scope,label);
    await page.evaluate((s,l)=>[...document.querySelectorAll(s+' button')].find(n=>n.textContent===l).click(),scope,label);
  };
  const file=path.join(directory,'vidbricks-project.json');
  saveJson(file,doc.manifest);saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
  const countFile=path.join(home,'requests.txt');
  fs.writeFileSync(countFile,'');
  const calls=()=>fs.statSync(countFile).size;
  const four=compileScene(revisionCase('four'),{...setup,files:setup.media,brief:''}).scene;
  four.objects.push(scene.objects.at(-1));
  four.objects.find(n=>n.id==='gel-24').pivot=[260,80];
  const changed=levels();
  for(const segment of changed.playback.segments.slice(1))segment.rules[0].count=4;
  const enlarged=revisionCase(),merge=revisionCase('four');
  enlarged.objects.find(o=>o.id==='gel-23').size=[52,52];
  fs.writeFileSync(executable+'.json',JSON.stringify({countFile,four:{...four,duration:four.timing.duration},changed,enlarged,merge}));
  installAuthor(executable,async({prompt,call})=>{
    const {countFile,four,changed,enlarged,merge}=JSON.parse(fs.readFileSync(import.meta.filename+'.json','utf8'));
    fs.appendFileSync(countFile,'1');
    const run=async (name,args)=>{
      const r=await call(name,args);
      assert(!r.isError,name+' '+r.content[0].text?.slice(0,260));
      return r;
    };
    if(prompt.startsWith('如果')){
      await run('video_pick',{source:'draft',frames:[38]});
      return '四球建议，未提交修改';
    }
    const zoom=prompt.startsWith('只放大'),rules=prompt.startsWith('从第二关');
    const sketch=zoom?enlarged:rules?changed:merge;
    const frames=zoom?[0,38]:rules?[35,41]:[20,64];
    const goal=zoom?'只放大第 23 个球':rules?'从第二关开始四球融合':'四个球飞入中心';
    const path='work/preview.json';
    await run('video_workspace',{action:'write',path,content:JSON.stringify(sketch)});
    const shown=await run('video_workspace',{action:'present',path,frames,outcomes:[{goal,kind:zoom?'visual':'change'}]});
    assert.equal(JSON.parse(shown.content[0].text).status,'approved');
    if(zoom){
      const blocked=await call('video_patch',{patches:[{id:'sky',changes:{color:'#ff0000'}}]});
      assert(blocked.isError&&/锁定/.test(blocked.content[0].text));
      await run('video_patch',{patches:[{id:'gel-23',changes:{size:[52,52]}}]});
    }else{
      const program=rules?changed:four;
      await run('video_write',{path:'scene.json',content:JSON.stringify(program)});
    }
    const inspect=rules?[...frames,65,71]:frames;
    const read=await run('video_pick',{source:'draft',frames:inspect});
    const {revision}=JSON.parse(read.content[0].text);
    const ids=zoom?['gel-23']:rules?['l2-node0','l2-product','l3-node0','l3-product']:four.timing.events[0].sources;
    const finding=zoom?'第 23 个球的直径大于周围的球':rules?'第二、三关分别有四球消失，中心显示融合结果':'四球向中央移动，融合后出现新球';
    const outcome={frames:inspect,ids,pass:true,finding};
    const report=await run('video_verify',{review:{revision,pass:true,outcomes:[outcome],
      ...zoom?{}:{evidence:{gameplay:outcome}}}});
    const {delivery}=JSON.parse(report.content[0].text);
    assert.equal(delivery.status,'passed',JSON.stringify(delivery));
    return '完成图层修改';
  });
  const waitForCandidate=async page=>{
    // Approval starts the draft write, frame reads and verification. The
    // editor unlocks mode in the same finally block that updates Accept.
    await page.waitForFunction(()=>document.querySelector('#aiMode')?.disabled===false,{timeout:120000});
    assert(await page.$eval('#aiAccept',button=>button.matches(':enabled')&&button.getClientRects().length>0),
      '任务结束后没有可采用的候选');
  };
  const approve=async page=>{
    const selector='#aiSheet .designApprove:enabled';
    await page.waitForSelector(selector,{visible:true});
    assert.equal(await page.$eval(selector,button=>
      [...button.closest('.designReview').querySelectorAll('img')].filter(img=>img.naturalWidth).length),2);
    await page.click(selector);
  };
  server=await startEditor({directory,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(25000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const open=async(text,trial=false)=>{
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
      await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},text);
      await page.click('#aiRequest');
      if(trial){
        await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('四球建议，未提交修改'));
        assert(await page.$eval('#aiAccept',n=>n.hidden||n.disabled));
        return;
      }
      try{await approve(page);await waitForCandidate(page);}
      catch(err){if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8'));console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-500)));throw err;}
    };
    const ready=()=>page.waitForFunction(()=>window.vidbricks?.sequences().some(n=>n.id==='sky'&&n.locked));
    const state=()=>page.evaluate(()=>{
      const scene=window.vidbricks.composition(),get=id=>scene.objects.find(n=>n.id===id);
      return [get('gel-23').size[0],scene.timing.events[0].sources.length,get('sky').props.tint,!!get('bgm')];
    });
    const original=[36,5,'#162346',true];
    await page.goto(server.url);await ready();
    await open('如果改四球会怎样？',true);
    assert.deepEqual(await state(),original);
    await page.reload();await ready();
    assert.deepEqual(await state(),original);
    const start=calls();
    await page.evaluate(()=>{
      const send=window.fetch;
      window.steps=[];
      window.fetch=(url,options)=>{
        if(url==='/ai')window.steps.push([JSON.parse(options.body).action,Math.round(performance.now())]);
        return send(url,options);
      };
    });
    const mark=label=>page.evaluate(name=>window.steps.push([name,Math.round(performance.now())]),label);
    await open('只放大第 23 个球');
    await mark('candidate');
    const generated=calls()-start;
    assert.ok(generated>0);
    assert.deepEqual(await state(),original);
    const steps=await page.evaluate(()=>window.steps);
    assert.equal(generated,1);
    assert(!steps.some(([name])=>name==='createShot'));
    assert.equal(calls()-start,generated);
    assert.deepEqual(await state(),original);
    fs.appendFileSync(script,'\n// external edit');
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('脚本已变化'));
    assert.deepEqual(await state(),original);
    fs.writeFileSync(script,originalScript);
    await page.click('#aiDiscard');
    assert.deepEqual(await state(),original);
    await page.reload();await ready();await open('只放大第 23 个球');
    const external=readJson(file);
    external.compositions[0].objects.find(n=>n.id==='gel-24').pivot=[260,80];
    saveJson(file,external);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('已合并最新草稿'));
    assert.deepEqual(await state(),original);
    const preserved=()=>page.evaluate(()=>window.vidbricks.composition().objects.find(n=>n.id==='gel-24').pivot);
    assert.deepEqual(await preserved(),[260,80]);
    await page.click('#aiAccept');
    await page.waitForFunction(()=>document.querySelector('#status').classList.contains('dirty'));
    assert.deepEqual(await state(),[52,...original.slice(1)]);
    await page.click('#undo');assert.deepEqual(await state(),original);assert.deepEqual(await preserved(),[260,80]);
    await page.reload();await ready();
    await open('这次让四个飞进去');
    await page.click('#aiAccept');
    await page.waitForFunction(()=>window.vidbricks.composition().timing.events[0].sources.length===4);
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    await page.click('#undo');assert.deepEqual(await state(),original);
    await page.click('#redo');
    await page.evaluate(()=>{
      const send=window.fetch;
      window.fetch=(url,options)=>{
        if(url==='/save'){
          window.fetch=send;
          return send(url,{...options,body:JSON.stringify({...JSON.parse(options.body),revision:'stale'})});
        }
        return send(url,options);
      };
    });
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('工程文件已变化'));
    assert.equal(readJson(file).compositions[0].timing.events[0].sources.length,5);
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    assert.deepEqual(fs.readFileSync(script),originalScript);
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    await page.reload();await ready();
    assert.deepEqual(await state(),[36,4,...original.slice(2)]);
    assert.equal(readJson(file).compositions[0].objects.find(n=>n.id==='gel-13').to,90);
    assert.deepEqual(fs.readFileSync(script),originalScript);
    assert.equal(readJson(path.join(directory,'vidbricks-refine.json')).content['gel-23'].asset,'gel-2.svg');
    assert(fs.existsSync(path.join(directory,'public/gel-2.svg')));
    await page.$eval('[data-hit="badge"]',n=>n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true})));
    await click(page,'.resourceMenu','导出选区为组件…');await click(page,'#resourceExport','完成');
    assert.deepEqual(errors,[]);
  });
  await server.close();server=null;
  const dir=path.join(directory,'Exports'),transfer=path.join(home,'badge.vbcomponent');
  fs.copyFileSync(path.join(dir,fs.readdirSync(dir).find(n=>n.endsWith('.vbcomponent'))),transfer);
  const dest=path.join(home,'dest');
  fixture(dest,false);
  fs.rmSync(directory,{recursive:true});
  server=await startEditor({directory:dest,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(12000);
    await page.goto(server.url);
    await page.waitForSelector('[data-filter=effects]');
    await page.click('[data-filter=effects]');await click(page,'#effectPresets','导入 / 导出');
    const chooser=page.waitForFileChooser();
    await click(page,'#resourceHub','导入资源包');await (await chooser).accept([transfer]);
    await click(page,'#resourceImport','导入当前工程');
    await page.waitForSelector('#resourceImport',{hidden:true});
    await click(page,'#resourceHub','插入');
    await click(page,'#reviewDrawing','信任并插入');
    await page.waitForSelector('#resourceHub',{hidden:true});
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    fs.unlinkSync(transfer);
    await page.reload();
    await page.waitForSelector('iframe[title="VidBricks TSX"]');
  });
  const exported=await prepare({directory:dest,mode:'export'});
  assert(exported.job.manifest.art&&fs.existsSync(path.join(dest,exported.job.manifest.art)));
  assert((await still(exported,20)).length>1000);
  await server.close();server=null;
  const game=path.join(home,'game'),data=fixture(game,false);
  const gameScene=compileScene(levels(),{...data,files:data.media,brief:''}).scene;
  const gameDoc=replaceScene(data.doc,id,gameScene);
  const gameFile=path.join(game,'vidbricks-project.json');
  saveJson(gameFile,gameDoc.manifest);
  server=await startEditor({directory:game,executable,hotfixes:hotfixStore({home})});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(15000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.url);await page.waitForSelector('#assistant');
    await page.click('#assistant');
    await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
    await page.$eval('#aiPrompt',n=>{n.value='从第二关起都四球融合';n.dispatchEvent(new Event('input'));});
    await page.click('#aiRequest');
    try{
      await approve(page);
      await waitForCandidate(page);
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.vidbricks.composition().timing.events[1].sources.length===4);
      await page.click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      assert.deepEqual(readJson(gameFile).compositions[0].timing.events.map(e=>e.sources.length),[5,4,4]);
      await page.reload();await page.waitForSelector('[data-filter=effects]');
      await page.click('[data-filter=effects]');await click(page,'#effectPresets','导入 / 导出');
      await click(page,'#resourceHub','提取当前关卡');
      await click(page,'#resourceHub','预览与测试');
      await page.waitForSelector('#logicPreview canvas');
      await click(page,'#logicPreview','另存版本');
      await page.waitForFunction(()=>document.querySelector('#resourceHub').innerText.includes('1.0.1'));
      await click(page,'#resourceHub','导出');
      await page.waitForSelector('#resourceExport');
      assert.match(await page.$eval('#resourceExport',el=>el.innerText),/vbcomponent/);
      await click(page,'#resourceExport','完成');
      assert.deepEqual(errors,[]);
    }catch(e){console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-800)));throw e;}
  });
  console.log('PASS',process.platform,'rule edit, playback, version, module export');
  console.log('PASS',process.platform,'offline fixture, locks, script conflict, refreshed preview, event, undo, save retry, reopen, cross-project TSX export');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
