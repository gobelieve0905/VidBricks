// Browser + RPC fixture. The editor and Pi can only reach the disposable project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-stage-ui-')));
process.env.VIDBRICKS_HOME=root;
process.env.PI_CODING_AGENT_SESSION_DIR=path.join(root,'sessions');
const {fixture}=await import('./creation-case.mjs');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(root,'project');
fixture(directory,false);
const log=path.join(root,'requests'),executable=path.join(root,'mock.mjs');
fs.writeFileSync(executable,`
import {createInterface} from 'node:readline';
import fs from 'node:fs';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const model={provider:'local',id:'studio',input:['image','text']};
const send=data=>console.log(JSON.stringify(data));
for await(const line of createInterface({input:process.stdin})){
  const {id,type,message}=JSON.parse(line);
  send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
  if(type!=='prompt')continue;
  const check=message.startsWith('验收生成视频');
  const log=${JSON.stringify(log)};
  fs.appendFileSync(log,check?'V':message.includes('# 休闲游戏广告创意总监')?'S':'?');
  const evidence=Object.fromEntries(['gameplay','art','motion','creative'].map(key=>[key,{frames:[0,89],pass:true,finding:'主体向右移动'}]));
  const text=JSON.stringify(check?fs.readFileSync(log,'utf8')==='SV'?{pass:true}:{pass:true,evidence}:
    {objects:[{id:'piece',kind:'ellipse',keys:[{f:0},{f:35,x:120}]}]});
  send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});
  send({type:'agent_settled'});
}`);
const editor=await startEditor({directory,executable});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(30000);
    page.on('dialog',d=>d.accept());
    const open=async()=>{
      await page.goto(editor.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForSelector('#aiModel option[value="local/studio"]');
    };
    try{
      await open();
      await page.type('#aiPrompt','做一条三消广告，原创，640x360，时长3秒');
      await page.click('#aiRequest');
      await page.waitForSelector('#aiRepair',{visible:true});
      await page.click('.aiRecovery summary');
      assert.match(await page.$eval('.aiRecovery',n=>n.textContent),/缺少通过依据/);
      assert.equal(await page.$eval('#aiAccept',n=>n.hidden),true);
      await page.click('#aiNewChat');
      await page.waitForFunction(()=>!document.querySelector('#aiRepair'));
      await open();
      await page.waitForSelector('.chatRow');
      await page.click('.chatRow');
      await page.waitForSelector('#aiSavedPreview',{visible:true});
      await page.click('#aiSavedPreview');
      await page.waitForSelector('#aiContinueChecked',{visible:true});
      assert.equal(await page.$eval('#aiAccept',n=>n.hidden),true);
      assert.equal(await page.$eval('#aiRevalidate',n=>n.hidden),true);
      await page.click('#aiContinueChecked');
      await page.waitForSelector('#aiAccept',{visible:true});
      assert.equal(fs.readFileSync(log,'utf8'),'SVV');
      assert.deepEqual(errors,[]);
      console.log('PASS isolated chat, interrupted preview, review-only resume and acceptance');
    }catch(error){
      console.log(errors,fs.existsSync(log)&&fs.readFileSync(log,'utf8'),await page.$eval('#aiSheet',n=>n.innerText.slice(-750)));
      throw error;
    }
  });
}finally{await editor.close();fs.rmSync(root,{recursive:true,force:true});}
