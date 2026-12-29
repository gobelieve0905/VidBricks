import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-online-'));
process.env.VIDBRICKS_HOME=path.join(tmp,'home');
const realFetch=globalThis.fetch;
let offline=false,attempts=0;
globalThis.fetch=(url,options)=>{
 if(String(url).startsWith('https://vidbrickslibrary.gobelievehub.top/')){
  attempts++;
  if(offline)throw Error('offline');
 }
 return realFetch(url,options);
};
const {startEditor}=await import('../editor.mjs');
const directory=path.join(tmp,'sample');
copyStarter(directory);
const editor=await startEditor({directory});
const browser=await puppeteer.launch({executablePath:process.env.VIDBRICKS_SHELL,headless:'shell'});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(25000);
 await page.setViewport({width:1440,height:900});
 page.on('pageerror',e=>console.error(e.message));
 page.on('console',m=>{if(m.type()==='error')console.log(m.text());});
 const click=s=>page.click(s),wait=s=>page.waitForSelector(s,{visible:true});
 const open=async()=>{await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);await page.evaluate(()=>window.vidbricks.seek(35));};
 const library=async()=>{await click('#openOnline');await wait('[data-resource=bounce]');};
 const audio=async()=>{await click('[data-resource=k-powerup3]');await wait('.onlineBars');};
 const close=async()=>{await click('#onlineLibrary .close');await page.waitForSelector('#onlineLibrary',{hidden:true});};
 const rows=()=>page.evaluate(()=>window.vidbricks.sequences().filter(r=>!r.removed).length);
 try{
  await open();assert.equal(attempts,0);const before=await rows();
  await wait('#hits [data-hit="scene:title"]');await click('#hits [data-hit="scene:title"]');
  await library();await click('[data-resource=bounce]');await wait('.onlinePreview[data-frame]');
  await page.waitForFunction(()=>+document.querySelector('.onlinePreview').dataset.frame>2);
  console.log('motion preview');
  if(process.env.VB_ONLINE_SCREENSHOT)await page.screenshot({path:process.env.VB_ONLINE_SCREENSHOT});
  await click('.onlineOriginal input');
  await click('.onlineSettings .onlineTools button');
  await page.type('#onlineLibrary input[type=search]','拾取金币');
  assert.equal((await page.$$('.onlineRow')).length,1);
  await close();assert.equal(await rows(),before);
  await library();await click('[data-resource=ac-heartbeat]');await wait('.onlinePreview[data-frame]');
  await click('#onlineLibrary .primary');await wait('#undo:enabled');await click('#undo');await wait('#redo:enabled');await click('#redo');
  const files=fs.readdirSync(path.join(directory,'public'),{recursive:true});
  await library();await audio();await click('.onlineSettings button:last-child');
  await wait('.onlineBars .past');
  assert.equal(await page.$eval('#onlineLibrary output',e=>e.textContent),'');
  await close();assert.equal(await rows(),before);
  assert.deepEqual(fs.readdirSync(path.join(directory,'public'),{recursive:true}),files);
  await library();await audio();await click('#onlineLibrary .primary');
  await page.waitForSelector('#onlineLibrary',{hidden:true});
  assert.equal(await rows(),before+1);
  await click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
  offline=true;
  const calls=attempts;
  await open();assert.equal(await rows(),before+1);assert.equal(attempts,calls);
  assert.match(fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8')+fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8'),/ac-heartbeat/);
  await click('#openOnline');await page.waitForFunction(()=>document.querySelector('#onlineLibrary output')?.textContent.includes('网络'));
  await close();assert.equal(await rows(),before+1);
  console.log('online library verified');
 }catch(e){
  console.log(await page.evaluate(()=>[...document.querySelectorAll('#notice,#onlineLibrary output,.onlinePreview')].map(e=>e.textContent)));
  throw e;
 }
}finally{globalThis.fetch=realFetch;await browser.close();await editor.close();fs.rmSync(tmp,{recursive:true,force:true});}
