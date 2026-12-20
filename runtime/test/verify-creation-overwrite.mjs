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

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-overwrite-ui-'));
process.env.VIDBRICKS_HOME=home;
const directory=path.join(home,'project'),executable=path.join(home,'offline.mjs');
let server;
try{
  const {doc}=fixture(directory,false),scene=doc.manifest.compositions[0];
  const refine=path.join(directory,'vidbricks-refine.json');
  doc.values=editLayers(scene,doc.values,{'scene:backdrop':{opacity:54}});
  saveJson(refine,doc.values);
  fs.writeFileSync(executable,`
    import {createInterface} from 'node:readline';
    if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
    const model={provider:'local',id:'fixture',name:'Offline',input:['text']};
    const send=m=>console.log(JSON.stringify(m));
    for await(const line of createInterface({input:process.stdin})){
      const {id,type}=JSON.parse(line);
      send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
      if(type!=='prompt')continue;
      const scene={name:'测试',soundtrack:'auto',objects:[
        {id:'sky',kind:'rectangle',size:['w','h']},
        {id:'heading',kind:'text',text:'Hello',motion:{y:'60*t'}}]};
      send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:JSON.stringify(scene)}]}});
      send({type:'agent_settled'});
    }`);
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
      await page.waitForSelector('#aiModel option[value="local/fixture"]');
    };
    const send=async msg=>{
      await page.$eval('#aiPrompt',(n,msg)=>{n.value=msg;n.dispatchEvent(new Event('input'));},msg);
      await page.click('#aiRequest');
    };
    try{
      await open();
      const snapshots=path.join(directory,'.vidbricks','snapshots');
      if(fs.existsSync(snapshots))fs.renameSync(snapshots,snapshots+'-before');
      fs.writeFileSync(snapshots,'temporarily unavailable');
      await send('制作视频，尺寸640x360，总时长4秒，30fps，只需内置图形和文字，第100帧标题缓慢移动');
      await page.waitForSelector('.aiSettingsConflict .primary, .aiPending + .aiTrace');
      if(await page.$('.aiSettingsConflict .primary'))await page.click('.aiSettingsConflict .primary');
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
      await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('恢复快照暂不可用'));
      await page.click('#aiAccept');
      await page.waitForFunction(()=>document.querySelector('#aiSheet').innerText.includes('无法创建恢复快照'));
      assert.equal(dialogs.length,0);
      assert.equal(await original(),'scene:backdrop');
      fs.unlinkSync(snapshots);
      if(fs.existsSync(snapshots+'-before'))fs.renameSync(snapshots+'-before',snapshots);
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.overwriteCancelled);
      assert.match(dialogs[0],/确认覆盖.*手调/s);
      assert.equal(await original(),'scene:backdrop');
      assert.deepEqual(protectedVersions(),[]);
      assert.deepEqual(readJson(refine),doc.values);
      const folder=path.join(directory,'.vidbricks','creation');
      const candidate=()=>readJson(path.join(folder,fs.readdirSync(folder)[0]));
      const {run,previewDigest}=candidate();
      assert.ok(previewDigest);
      await open();
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('制作视频'));
      await send('继续生成这个视频');
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      assert.equal(candidate().run,run);
      assert.equal(candidate().previewDigest,previewDigest);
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
      assert.equal(candidate().previewDigest,previewDigest);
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
    }catch(error){console.error(errors,dialogs,await page.evaluate(()=>document.body.innerText.slice(-750)));throw error;}
  });
  console.log('PASS',process.platform,'cancel overwrite, resume, checkpoint failure, retry, restore, undo');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
