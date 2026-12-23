import './offline-environment.mjs';
// Offline desktop flow. The only executable is the local RPC fixture below.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {editLayers} from '../../src/layers.mjs';
import {readJson,saveJson} from '../../src/files.mjs';
import {startEditor} from '../editor.mjs';
import {restoreDraft} from '../version-restore.mjs';
import {listVersions} from '../version-store.mjs';
import {fixture} from './creation-case.mjs';
import {installAuthor} from './offline-author.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-overwrite-ui-'));
process.env.VIDBRICKS_HOME=home;
const directory=path.join(home,'project'),executable=path.join(home,'offline.mjs');
let server;
try{
  const {doc}=fixture(directory,false),scene=doc.manifest.compositions[0];
  const refine=path.join(directory,'vidbricks-refine.json');
  doc.values=editLayers(scene,doc.values,{'scene:backdrop':{opacity:54}});
  saveJson(refine,doc.values);
  installAuthor(executable,async({call,prompt})=>{
    assert(prompt.startsWith('制作视频'));
    fs.writeFileSync(import.meta.filename+'.once','1',{flag:'wx'});
    const scene={name:'测试',seconds:4,fps:30,soundtrack:'auto',objects:[
      {id:'sky',kind:'rectangle',size:['w','h']},
      {id:'heading',kind:'text',text:'Hello',motion:{y:'60*t'}}]};
    const read=async(name,args)=>{
      const reply=await call(name,args);
      assert(!reply.isError,reply.content[0].text);
      return JSON.parse(reply.content[0].text);
    };
    const path='work/title.json',frames=[0,100];
    await read('video_workspace',{action:'write',path,content:JSON.stringify(scene)});
    const design=await read('video_workspace',{action:'present',path,frames,
      outcomes:[{kind:'change',goal:'标题缓慢下移'}]});
    assert.equal(design.status,'approved');
    const reply=await call('video_write',{path:'scene.json',content:JSON.stringify(scene)});
    assert(!reply.isError,reply.content[0].text);
    const {revision}=await read('video_pick',{source:'draft',frames});
    const report=await read('video_verify',{review:{revision,pass:true,
      outcomes:[{frames,ids:['heading'],finding:'第 100 帧的标题低于开场位置',pass:true}]}});
    assert.equal(report.delivery.status,'passed',JSON.stringify(report.delivery));
    return '完成';
  });
  server=await startEditor({directory,executable,hotfixes:{current:()=>undefined}});
  const protectedVersions=()=>listVersions(directory).filter(v=>v.source==='protect');
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(18000);
    const errors=[],dialogs=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{
      dialogs.push(d.message());
      if(dialogs.length===1){
        await d.dismiss();
        await page.evaluate(()=>window.overwriteCancelled=true);
      }else await d.accept();
    });
    const original=()=>page.evaluate(()=>window.vidbricks.composition().objects[0].id);
    const open=async()=>{
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
    };
    const send=async msg=>{
      await page.$eval('#aiPrompt',(n,msg)=>{n.value=msg;n.dispatchEvent(new Event('input'));},msg);
      await page.click('#aiRequest');
    };
    try{
      await open();
      await send('制作视频，尺寸640x360，总时长4秒，30fps，只需内置图形和文字，第100帧标题缓慢移动');
      await page.waitForSelector('#aiSheet .designApprove:enabled',{visible:true});
      assert.equal(await page.$$eval('.designReview img',imgs=>imgs.filter(img=>img.naturalWidth).length),2);
      assert.equal(await original(),'scene:backdrop');
      await page.click('#aiSheet .designApprove:enabled');
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      assert.match(await page.$eval('.aiConflict',n=>n.innerText),/窗景底色/);
      const panel=()=>page.evaluate(()=>{
        const root=document.querySelector('#agent-layers').shadowRoot;
        return {rows:[...root.querySelectorAll('.row[data-id]')].map(n=>n.dataset.id),
          end:root.querySelector('.ruler .track').dataset.end,readonly:root.querySelector('nav').textContent.includes('只读'),
          audio:root.querySelectorAll('.bar.audio').length};
      });
      const preview=await panel();
      assert(preview.readonly&&preview.rows.includes('heading')&&preview.audio>0);
      assert.equal(preview.end,'120');
      await page.click('#aiBefore');
      assert.deepEqual((await panel()).rows,['scene:backdrop']);
      await page.click('#aiAfter');
      assert.deepEqual(await panel(),preview);
      assert.equal(await original(),'scene:backdrop');
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.overwriteCancelled);
      assert.match(dialogs[0],/确认覆盖.*手调/s);
      assert.equal(await original(),'scene:backdrop');
      assert.deepEqual(protectedVersions(),[]);
      assert.deepEqual(readJson(refine),doc.values);
      // A different client can start from the candidate without applying
      // it first. Only a user send may start a new native turn.
      await page.$eval('#aiForkDraft',b=>b.click());
      await page.waitForFunction(()=>document.querySelector('#aiPrompt')?.value.includes('标题缓慢移动')&&
        !document.querySelector('#agentPicker')?.disabled);
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      assert.deepEqual(await panel(),preview);
      assert.equal(await original(),'scene:backdrop');
      assert.equal(fs.readFileSync(executable+'.once','utf8'),'1');
      await open();
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('制作视频'));
      await page.waitForSelector('#recoverAgentDraft',{visible:true});
      await page.click('#recoverAgentDraft');
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      assert.equal(fs.readFileSync(executable+'.once','utf8'),'1');
      // A failed protection checkpoint must leave the same candidate usable.
      await page.evaluate(()=>{
        const send=window.fetch;
        window.fetch=(url,options)=>{
          if(url==='/ai'&&JSON.parse(options.body).action==='checkpoint'){
            window.fetch=send;
            return Promise.resolve(new Response('测试快照写入失败',{status:507}));
          }
          return send(url,options);
        };
      });
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('测试快照写入失败'));
      assert.equal(await original(),'scene:backdrop');
      assert.deepEqual(protectedVersions(),[]);
      assert.equal(fs.readFileSync(executable+'.once','utf8'),'1');
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.vidbricks.composition().objects.some(n=>n.id==='heading'));
      assert.deepEqual(dialogs,[dialogs[0],dialogs[0],dialogs[0]]);
      assert.equal(protectedVersions().length,1);
      const {next}=await restoreDraft(directory,protectedVersions()[0].id);
      assert.equal(next.values.layers[scene.id].edits['scene:backdrop'].opacity,54);
      await page.click('#undo');
      assert.equal(await original(),'scene:backdrop');
      assert.deepEqual(readJson(refine),doc.values);
      assert.deepEqual(errors,[]);
    }catch(error){if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8'));console.error(errors,dialogs,await page.evaluate(()=>document.body.innerText.slice(-750)));throw error;}
  });
  console.log('PASS',process.platform,'cancel overwrite, resume, checkpoint failure, retry, restore, undo');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
