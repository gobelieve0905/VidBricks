import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withPage} from '../../scripts/render/browser.mjs';
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-pi-ui-')));
process.env.VIDBRICKS_HOME=root;
process.env.PI_CODING_AGENT_SESSION_DIR=path.join(root,'sessions');
const {startEditor}=await import('../editor.mjs');
const {remember}=await import('../assistant.mjs');
const folder=path.join(root,'project');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),folder,{recursive:true});
const dir=process.env.PI_CODING_AGENT_SESSION_DIR;
fs.mkdirSync(dir);
const timestamp=new Date().toISOString();
const records=[{type:'session',version:3,id:crypto.randomUUID(),timestamp,cwd:root}];
for(let i=0;i<35;i++)for(const role of ['user','assistant'])records.push({type:'message',id:crypto.randomUUID(),parentId:records.length>1?records.at(-1).id:null,timestamp,message:{role,content:role+' test '+i}});
fs.writeFileSync(path.join(dir,'test.jsonl'),records.map(t=>JSON.stringify(t)).join('\n')+'\n');
remember(folder,{composition:'LayeredScene',session:'legacy',prompt:'local test',result:'local result'});
const executable=path.join(root,'fixture.mjs');
fs.writeFileSync(executable,`import {createInterface} from 'node:readline';
if(process.argv.includes('--version')){console.log('1.10.0');process.exit();}
const model={id:'mock',provider:'local',input:['text','image']};
for await(const l of createInterface({input:process.stdin})){
const {id,type,images,message}=JSON.parse(l);
console.log(JSON.stringify({type:'response',id,success:true,data:{model,models:[model],disposition:'started'}}));
if(type==='prompt'){
 const ok=images?.length===(message.includes('两张')?2:1)&&images.every(img=>img.mimeType==='image/jpeg'&&img.data.startsWith('/9j/'));
 const content=ok?(message.includes('生成一张图片')?[{type:'image',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]:[{type:'text',text:JSON.stringify({answer:'received image'})}]):[];
 console.log(JSON.stringify({type:'message_end',message:{role:'assistant',content}}));
 console.log(JSON.stringify({type:'agent_settled'}));
}
}`);
const editor=await startEditor({directory:folder,executable});
try{
 await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
   page.setDefaultTimeout(7000);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(editor.url);
   await page.waitForFunction(()=>window.vidbricks);
   await page.click('#assistant');
   await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===2);
   await page.click('.chatRow:not([data-session=legacy])');
   await page.waitForSelector('.piCompose textarea',{visible:true});
   await page.waitForFunction(()=>document.querySelectorAll('.chatReader article').length===30);
   await page.click('.chatReader .aiLog button:not(.chatFork)');
   await page.waitForFunction(()=>document.querySelectorAll('.chatReader article').length===35);
   await page.click('.chatReader .chatFork');
   await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===3&&document.querySelectorAll('.chatReader article').length===1);
   await page.click('.chatReader button');
   await page.click('.chatRow[data-session=legacy]');
   await page.waitForSelector('.chatPage > :not(.chatReader) .chatFork',{visible:true});
   await page.click('.chatPage > :not(.chatReader) .chatFork');
   await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===4);
   const removeLegacy='.chatLine:has(.chatRow[data-session=legacy]) .chatDelete';
   page.once('dialog',d=>d.dismiss());
   await page.$eval(removeLegacy,n=>n.click());
   assert.equal(await page.$$eval('.chatRow',r=>r.length),4);
   page.once('dialog',d=>d.accept());
   await page.$eval(removeLegacy,n=>n.click());
   await page.waitForFunction(()=>document.querySelectorAll('.chatRow').length===3&&!document.querySelector('.chatRow[data-session=legacy]'),{timeout:6000});
   const del='.chatClearHistory';
   assert.equal(await page.$$eval('.chatFolderDelete',r=>r.length),1);
   page.once('dialog',d=>d.dismiss());
   await page.click(del);
   assert.equal(await page.$$eval('.chatFolder',r=>r.length),2);
   page.once('dialog',d=>d.accept());
   await page.click(del);
   await page.waitForSelector('.chatClearHistory:disabled',{timeout:6000});
   assert.equal(await page.$$eval('.chatFolder',r=>r.length),2);
   page.once('dialog',d=>d.accept());
   await page.click('.chatFolderDelete');
   await page.waitForFunction(()=>document.querySelectorAll('.chatFolder').length===1&&document.querySelector('.chatEmpty'),{timeout:6000});
   assert(fs.existsSync(folder));
   async function pasteAndSend(text){
     await page.evaluate(text=>{
       const prompt=document.querySelector('#aiPrompt');
       prompt.value=text;prompt.setSelectionRange(text.length,text.length);
       const data=new DataTransfer(),canvas=document.createElement('canvas');
       const png=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),s=>s.charCodeAt(0));
       data.items.add(new File([png],'test.png',{type:'image/png'}));
       if(text.includes('两张')){
         canvas.width=120;
         const second=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),s=>s.charCodeAt(0));
         data.items.add(new File([second],'second.png',{type:'image/png'}));
       }
       prompt.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
     },text);
     await page.waitForFunction(()=>document.querySelector('#aiPrompt').value.includes('@【'));
     await page.click('#aiRequest');
   }
   await pasteAndSend('只分析这两张图片');
   await page.waitForFunction(()=>document.body.innerText.includes('received image'));
   const session=()=>page.$eval('#aiSession',n=>n.value);
   const switchTo=async id=>{
     const selector='.chatRow[data-session="'+id+'"]';
     await page.waitForSelector(selector,{visible:true});
     await page.$eval(selector,n=>n.click());
     await page.waitForFunction(id=>document.querySelector('#aiSession').value===id,{},id);
   };
   const originalID=await session();
   await page.$eval('#aiPrompt',n=>{n.value='旧会话独有；保留第二条';n.dispatchEvent(new Event('input'));});
   await page.click('.taskScope summary');
   await page.click('#aiMore');await page.click('.aiQuick button:last-child');
   await page.click('#aiMore');await page.click('.aiQuick button:nth-child(2)');
   await page.click('.chatFile input');
   await page.focus('#aiPrompt');
   const originalChips=await page.$eval('.aiChips',n=>n.textContent);
   assert.match(originalChips,/附加帧.*必用/);
   const clean=async()=>{
     assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
     assert.equal(await page.$eval('.aiChips',n=>n.childElementCount),0);
     assert(await page.$eval('.taskScope',n=>n.hidden&&!n.open&&!n.textContent));
     assert.equal(await page.$eval('.aiLog',n=>n.textContent),'');
   };
   await page.click('#aiNewChat');
   await clean();
   const draftID=await session();
   assert.notEqual(originalID,draftID);
   await page.click('#aiMore');await page.click('.aiQuick button:last-child');
   await page.click('#aiNewChat');await clean();
   await page.click('#aiNewChat');await clean();
   await page.click('#assistant');await page.click('#assistant');
   await switchTo(draftID);
   assert.match(await page.$eval('.aiChips',n=>n.textContent),/^附加帧/);
   assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
   await switchTo(originalID);
   assert.equal(await page.$eval('#aiPrompt',n=>n.value),'旧会话独有；保留第二条');
   assert.equal(await page.$eval('.aiChips',n=>n.textContent),originalChips);
   assert(await page.$eval('.taskScope',n=>n.open&&n.textContent.includes('本次任务')));
   await page.click('#aiNewChat');await clean();
   await page.evaluate(()=>{
     const fetch=window.fetch;
     window.fetch=(url,opts)=>{
       if(url==='/ai'&&JSON.parse(opts.body).action==='consult')window.sent=JSON.parse(opts.body);
       return fetch(url,opts);
     };
   });
   await pasteAndSend('参考这张图生成一张图片');
   await page.waitForFunction(()=>window.sent,{timeout:3500}).catch(async e=>{
     console.log(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-320)));throw e;
   });
   const sent=await page.evaluate(()=>window.sent);
   assert.deepEqual(sent.conversation,[]);
   assert(!sent.attachment&&sent.visuals.length===1&&!sent.prompt.includes('旧会话'));
   assert.notEqual(sent.session,originalID);
   await page.waitForFunction(()=>document.querySelector('.aiLog a[download] img')?.naturalWidth===1);
   await page.$eval('#aiPrompt',n=>{n.value='把当前画布尺寸改为 1920×1080';n.dispatchEvent(new Event('input'));});
   await page.click('#aiRequest');
   await page.waitForSelector('#aiAccept',{visible:true,timeout:15000});
   assert.equal(await page.$('.aiSettingsConflict'),null);
   assert.match(await page.$eval('#aiSheet',n=>n.innerText),/1920 × 1080/);
   await page.click('#aiAccept');
   await page.waitForFunction(()=>!document.querySelector('#save').disabled,{timeout:4000}).catch(async e=>{
     console.log(await page.evaluate(()=>[document.querySelector('#status').textContent,document.querySelector('#aiSheet')?.innerText.slice(-260)]),errors);throw e;
   });
   await page.click('#save');
   await page.waitForFunction(()=>document.querySelector('#save').disabled&&document.querySelector('#status').textContent==='已保存');
   const saved=JSON.parse(fs.readFileSync(path.join(folder,'vidbricks-project.json'),'utf8')).compositions[0];
   assert.deepEqual([saved.width,saved.height],[1920,1080]);
   assert.deepEqual(errors,[]);
   console.log('PASS Pi history, folders, branches, two image inputs and inline PNG reply');
 });
}finally{await editor.close();fs.rmSync(root,{recursive:true,force:true});}
