import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {demo} from './media-demo.mjs';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-hub-'));
console.log(out);
process.env.VIDBRICKS_HOME=path.join(out,'home');
const {startEditor}=await import('../editor.mjs');
const dir=path.join(out,'a'),other=path.join(out,'b');
demo(dir);
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),other,{recursive:true});
for(const i of [1,2,3])fs.copyFileSync(path.join(other,'public/artwork',i===2?'night.svg':'sunrise.svg'),path.join(dir,'public','frame-00'+i+'.svg'));
const editor=await startEditor({directory:dir}),second=await startEditor({directory:other});
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:940}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.on('dialog',d=>d.accept(d.type()==='prompt'?'潮汐片头':undefined));
    page.setDefaultTimeout(7000);
    await page.evaluateOnNewDocument(()=>{
      const original=window.fetch.bind(window);
      window.fetch=async(url,opts)=>{
        if(url!=='/ai')return original(url,opts);
        const body=JSON.parse(opts.body);
        if(body.action==='models')return Response.json({models:[{id:'local',provider:'fixture'}]});
        if(body.action!=='organize')throw Error(body.action);
        window.sent=body;
        return Response.json({items:body.items.map(({path})=>({path,meta:{name:'落日海面',folder:'海报/场景',usage:'主视觉',tags:['黄昏']}}))});
      };
    });
    const click=(sel,opt)=>page.click(sel,opt),wait=sel=>page.waitForSelector(sel,{visible:true});
    const button=async(scope,label)=>{
      const find=(scope,label)=>[...document.querySelectorAll(scope+' button')].find(n=>n.textContent===label);
      await page.waitForFunction(find,{},scope,label);
      await (await page.evaluateHandle(find,scope,label)).asElement().click();
    };
    const exportItem=async selector=>{
      await click(selector,{button:'right'});await click('[data-share]');
      await button('#resourceExport','完成');
    };
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    const open=async url=>{await page.goto(url);await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#assets button'));};
    const save=async()=>{await click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');};
    const rows=()=>page.evaluate(()=>window.vidbricks.sequences().filter(n=>!n.removed).map(n=>({id:n.id,component:n.component,anchor:n.anchorId,family:n.family,opacity:n.opacity})));
    try{
      await open(editor.url);
      await wait('.soundCard canvas');await wait('[data-sequence="3"]');
      const video='#assets [data-path="sea.webm"]',audio='#assets [data-path="bed.wav"]';
      await page.hover(video);await page.waitForFunction(()=>document.querySelector('#assets video').currentTime>0);
      await shot('media');await page.hover(audio);
      assert(await page.$eval('#assets video',v=>v.paused));
      await click(audio+' .listen');await page.waitForFunction(()=>document.querySelector('.listen').textContent==='Ⅱ');
      await click(audio+' .listen');
      await click('[data-sequence]');await click('.expandSequence');await wait('[data-path="frame-003.svg"]');
      await click(video);await click('#organize');await click('#organizeAssets footer button');
      await wait('.assetReview [data-field=name]');
      assert(await page.evaluate(()=>window.sent.items[0].image.startsWith('/9j/')));
      await shot('analysis');await click('#organizeAssets .primary');
      assert.equal(await page.$eval(video+' .cardName',n=>n.textContent),'落日海面');
      await exportItem(audio);
      await page.evaluate(()=>window.vidbricks.seek(35));
      await click('#hits [data-hit=title]');
      await click('[data-filter=components]');await click('#createPart');
      const card='#components [data-component^=vb-part-]';
      await wait(card);await click('#libraryInfo .resourceTools button');
      assert.equal((await rows()).filter(n=>n.component==='Group').length,2);
      await click('#libraryInfo [data-shared]');
      await page.$eval('#sharedValue',node=>{node.value='62';});
      await shot('shared');await click('#sharedEditor .primary');
      assert.deepEqual((await rows()).filter(n=>n.component==='Group').map(n=>n.opacity),[62,62]);
      await click('#libraryInfo [data-instance]');await click('#libraryInfo [data-detach]');
      assert.equal((await rows()).filter(n=>n.family.startsWith('vb-part-')).length,1);
      await exportItem(card);await save();
      const folder=path.join(dir,'Exports'),files=fs.readdirSync(folder).map(name=>path.join(folder,name));
      assert.equal(files.length,2);
      await click('[data-filter=favorites]');await click('#recentItems');await wait('#assets [data-component]');
      await open(second.url);await click('[data-filter=effects]');await button('#effectPresets','导入 / 导出');
      const chooser=page.waitForFileChooser();
      await button('#resourceHub','导入资源包');
      await (await chooser).accept(files);
      for(const file of files){
        await button('#resourceImport','导入当前工程');
        await page.waitForFunction(n=>document.querySelector('#resourceImport header strong')?.textContent!==n,{},path.basename(file));
      }
      const previous=await rows();
      await button('#resourceHub','图片 / 视频');
      await wait('#delivery[open]');
      await click('#render');
      await page.waitForFunction(()=>['done','failed'].includes(document.querySelector('#export').dataset.task),{timeout:30000});
      assert.equal(await page.$eval('#export',n=>n.dataset.task),'done',await page.$eval('#delivery output',n=>n.textContent));
      assert.deepEqual(await rows(),previous);
      await click('[data-filter=effects]');await button('#effectPresets','导入 / 导出');
      await shot('hub');await button('#resourceHub','插入');
      await page.waitForSelector('#resourceHub',{hidden:true});
      const imported=await rows(),sound=imported.find(n=>n.component==='AgentSfx');
      assert.equal(imported.find(n=>n.id===sound.anchor).component,'Title');
      assert.equal(imported.filter(n=>n.family.startsWith('vb-part-')).length,1);
      await save();await page.reload();
      await page.waitForFunction(()=>window.vidbricks);assert.equal((await rows()).length,imported.length);
      await click('[data-filter=audio]');await wait('[data-path="Media/bed.wav"]');
      assert.ok(fs.existsSync(path.join(other,'public','Media','bed.wav')));
      assert.deepEqual(errors,[]);console.log('PASS media, hub, AI, create, share, detach, import, save and reopen');
    }catch(err){
      await shot('error');
      console.error(await page.evaluate(()=>[...document.querySelectorAll('.warning,#notice')].map(n=>n.textContent)));
      throw err;
    }
  });
}finally{await editor.close();await second.close();}
