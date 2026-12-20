// Offline RPC produces one valid receipt followed by a simulated upstream error.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {startEditor} from '../editor.mjs';
import {fixture} from './creation-case.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-ui-recovery-'));
process.env.VIDBRICKS_HOME=home;
const directory=path.join(home,'project'),executable=path.join(home,'offline.mjs');
let server;
try{
  fixture(directory,false);
  fs.writeFileSync(executable,`
    import fs from 'node:fs';
    import {createInterface} from 'node:readline';
    if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
    const model={provider:'local',id:'fixture',name:'Offline',input:['text']};
    const send=m=>console.log(JSON.stringify(m));
    for await(const line of createInterface({input:process.stdin})){
      const {id,type}=JSON.parse(line);
      send({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}});
      if(type!=='prompt')continue;
      const {checkWorkspace}=await import(${JSON.stringify(new URL('../agent-review.mjs',import.meta.url).href)});
      fs.writeFileSync('scene.json',JSON.stringify({name:'Recovered',soundtrack:false,objects:[
        {id:'sky',kind:'rectangle',size:['w','h']},
        {id:'ball',kind:'ellipse',motion:{x:'80*t**2'}}]}));
      const result=await checkWorkspace(process.cwd(),new AbortController().signal);
      send({type:'tool_execution_end',toolName:'video_check',result});
      send({type:'message_end',message:{role:'assistant',stopReason:'error',errorMessage:'offline disconnect'}});
      send({type:'agent_settled'});
    }`);
  server=await startEditor({directory,executable,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1480,height:980}}},async({page})=>{
    page.setDefaultTimeout(40000);
    const errors=[],dialogs=[],dismissed=Promise.withResolvers();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{dialogs.push(d.message());if(dialogs.length===1){await d.dismiss();dismissed.resolve();}else await d.accept();});
    try{
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.click('#assistant');
      await page.waitForSelector('#aiModel option[value="local/fixture"]');
      await page.type('#aiPrompt','制作视频，尺寸640x360，总时长6秒，30fps，画一个移动的圆形');
      await page.click('#aiRequest');
      await page.waitForSelector('.aiSettingsConflict .primary, .aiPending + .aiTrace');
      if(await page.$('.aiSettingsConflict .primary'))await page.click('.aiSettingsConflict .primary');
      await page.waitForSelector('#aiSavedPreview',{visible:true});
      assert(!await page.$('.stagePreview'));
      await page.click('#aiSavedPreview');
      await page.waitForSelector('#aiRevalidate',{visible:true});
      assert.match(await page.$eval('.aiConflict',n=>n.innerText),/offline disconnect/);
      assert(await page.$eval('#aiAccept',n=>n.hidden));
      assert(await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelectorAll('.bar.audio').length>0));
      // Observe the buffer the editor actually starts, not just its audio rows.
      await page.evaluate(()=>{
        const start=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){
          window.previewSound=this.buffer.duration===6&&this.buffer.getChannelData(0).some(v=>Math.abs(v)>.001);
          return start.apply(this,args);
        };
      });
      await page.click('#play');
      await page.waitForFunction(()=>window.previewSound&&+document.querySelector('#currentFrame').value>2);
      await page.click('#play');
      await page.click('#aiRevalidate');
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      const panel=()=>page.evaluate(()=>{
        const root=document.querySelector('#agent-layers').shadowRoot;
        return [root.querySelectorAll('.bar.audio').length,root.querySelector('.ruler .track').dataset.end];
      });
      const [sounds,end]=await panel();assert(sounds>0);assert.equal(end,'180');
      await page.evaluate(()=>{
        const track=document.querySelector('#agent-layers').shadowRoot.querySelector('.row[data-id="ball"] .track');
        const box=track.getBoundingClientRect();
        track.dispatchEvent(new MouseEvent('click',{clientX:box.left+.88*box.width}));
      });
      await page.waitForFunction(()=>+document.querySelector('#currentFrame').value>150);
      await page.click('#aiBefore');
      assert.equal(await page.$eval('#currentFrame',n=>n.value),'0');
      await page.click('#aiAfter');
      await page.click('#aiAccept');
      await Promise.race([dismissed.promise,new Promise((_,reject)=>{
        setTimeout(()=>reject(Error('未出现恢复确认')),10000).unref();
      })]);
      await page.waitForSelector('#aiAccept:enabled',{visible:true});
      assert.match(dialogs[0],/恢复版本/);
      assert.equal(await page.evaluate(()=>window.vidbricks.composition().objects[0].id),'scene:backdrop');
      await page.click('#aiAccept');
      await page.waitForFunction(()=>window.vidbricks.composition().objects.some(n=>n.id==='ball'));
      assert.deepEqual(errors,[]);
    }catch(error){console.error(errors,dialogs,await page.evaluate(()=>document.body.innerText.slice(-750)));throw error;}
  });
  console.log('PASS',process.platform,'checked preview, revalidation, sound, seek, cancel and apply');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
