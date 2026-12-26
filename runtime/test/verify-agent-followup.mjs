import './offline-environment.mjs';
import {startEditor} from '../editor.mjs';
import {addEdition} from '../src/editions.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const directory=path.join(process.env.VIDBRICKS_HOME,'example');
fs.cpSync('starter',directory,{recursive:true,filter:p=>path.basename(p)!=='.vidbricks'});
const project=path.join(directory,'vidbricks-project.json');
const manifest=JSON.parse(fs.readFileSync(project));
const variant=addEdition({manifest},manifest.compositions[0].id,'variant','Short cut');
fs.writeFileSync(project,JSON.stringify(variant.doc.manifest));
const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
try {
 await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
 page.setDefaultTimeout(15000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.evaluateOnNewDocument(()=>{
   const original=window.fetch.bind(window);window.queries=[];
   window.fetch=async(url,options)=>{
     if(url!=='/ai')return original(url,options);
     const {action,scope,doc,prompt,frame,attachment,references,files,chatImages,requireInline}=JSON.parse(options.body);
     if(action==='agents'||action==='chooseAgent')return Response.json({agents:[{id:'fixture',protocol:'acp',name:'Offline',available:true,identity:'fixture'}],preferred:'fixture',apps:[]});
     if(action==='inspectAgent'||action==='models')return Response.json({status:'ready',models:[]});
     if(action==='history')return Response.json({turns:[],snapshots:[]});
     if(action==='resumeCreation')return Response.json({});
     const index=window.queries.push({action,scope,prompt,frame,references,files,chatImages,requireInline,attachment:attachment?.at,inline:attachment?.requireInline});
     if(index===1)await new Promise(resolve=>window.release=resolve);
     options.signal.throwIfAborted();
     if(index===window.failAt)return new Response('模拟失败',{status:500});
     if(window.partial&&action!=='consult')return Response.json(window.partial==='preview'?
       {native:true,next:doc,previewOnly:true}:{native:true,answer:'没有候选'});
     if(action==='consult')return Response.json({answer:'只读'});
     return Response.json({next:doc,nextScope:window.nextScope??scope,changes:[],
       ...window.nativePreview?{native:true,summary:'旧会话回复',nativeSession:'private-session'}:{}});
   }
 });
 const fill=async t=>page.$eval('#aiPrompt',(n,t)=>{n.value=t;n.dispatchEvent(new Event('input'))},t);
 const send=async text=>{await fill(text);await page.click('#aiRequest');};
 const queue=async text=>{await fill(text);await page.click('#aiQueueSend');};
 const queries=()=>page.evaluate(()=>window.queries);
 const done=n=>page.waitForFunction(n=>queries.length===n&&!document.querySelector('#aiMode').disabled,{},n);
 const release=()=>page.evaluate(()=>window.release());
 async function start(partial){
   await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
   await page.evaluate(value=>{window.partial=value;return window.vidbricks.seek(26);},partial);
   const r=await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track').getBoundingClientRect().toJSON());
   await page.keyboard.down('Shift');await page.mouse.move(r.x+r.width*.2,r.y+6);
   await page.mouse.down();await page.mouse.move(r.x+r.width*.4,r.y+6);await page.mouse.up();await page.keyboard.up('Shift');
   await page.waitForSelector('#aiPrompt');await send('片段慢一点');await page.waitForFunction(()=>!!window.release);
 }
 const range={kind:'range',from:18,to:37};
 // An image-only follow-up belongs to its own queued turn. A later draft
 // and a failed send must neither replace it nor replay it automatically.
 const paste=width=>page.$eval('#aiPrompt',(prompt,width)=>{
   const canvas=document.createElement('canvas');canvas.width=width;
   const data=canvas.toDataURL().split(',')[1];
   const transfer=new DataTransfer();
   transfer.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'chart.png',{type:'image/png'}));
   prompt.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
   return data;
 },width);
 // An explicit stop still cancels only this request. A different draft stays
 // in the composer and the interrupted text remains recoverable.
 await start();
 await fill('另一条消息');
 await page.click('#aiSheet .close');
 await page.click('#assistant');
 await page.click('#aiRequest');
 await release();await done(1);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'另一条消息');
 assert.equal(await page.$eval('.queueRow span',n=>n.textContent),'片段慢一点');
 assert.equal(await page.$eval('#assistant',b=>b.dataset.activity),undefined);
 // The user can keep editing or open a new edition while waiting. A queued
 // edit for the previous version cannot be sent against the new selection.
 await start();
 await queue('补充镜头');
 await paste(275);await fill('母版私有草稿');
 const edition=async key=>{
   await page.click('#production');
   await page.click('[data-page=variant]');
   await page.click('[data-edition="'+key+'"]');
   await page.click('#editEdition');
 };
 await edition(variant.item.id);
 await page.waitForSelector('#aiSheet[hidden]');
 await page.click('#assistant');
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
 assert.equal(await page.$('.chatImages img'),null);
 assert.equal(await page.$('.queueRow'),null);
 await fill('短版只保留标题');
 await release();
 await page.waitForSelector('#assistant[data-activity=updated]');
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'短版只保留标题');
 assert.equal((await queries()).length,1);
 await edition('master');
 await page.waitForSelector('#aiSheet[hidden]');
 await page.click('#assistant');
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'母版私有草稿');
 assert.equal(await page.$$eval('.chatImages img',rows=>rows.length),1);
 assert.equal(await page.$$eval('.queueRow',rows=>rows.length),2);
 assert.deepEqual(errors,[]);
 await start();
 const firstImage=await paste(120);
 await page.click('.aiChips [data-inline-image]');await page.click('#aiQueueSend');
 const nextImage=await paste(360);
 await fill('比较另一张表格');
 await page.evaluate(()=>{window.failAt=2;});
 await page.click('#aiSheet .close');
 assert.equal(await page.$('#aiPrompt'),null);
 assert.equal(await page.$eval('#assistant',b=>b.dataset.activity),'running');
 assert.equal(await page.$eval('#assistant',b=>b.getAttribute('aria-expanded')),'false');
 await release();
 await page.waitForFunction(()=>queries.length===2&&document.querySelector('#assistant').dataset.activity==='updated');
 assert.equal(await page.$('.aiCompare'),null);
 assert.equal(await page.$('.stagePreview'),null);
 await page.click('#assistant');
 await done(2);
 await page.waitForSelector('.aiQueue>button',{visible:true});
 const imageTurn=(await queries())[1];
 assert.equal(imageTurn.chatImages[0].data,firstImage);
 assert.equal(imageTurn.prompt,'');
 assert.equal(imageTurn.requireInline,true);
 assert.deepEqual(imageTurn.scope,range);
 await page.click('.queueRow [data-inline-image]');await page.click('.aiQueue>button');await done(3);
 assert.deepEqual((await queries())[2],{...imageTurn,requireInline:false});
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'比较另一张表格');
 await page.click('#aiRequest');await done(4);
 assert.equal((await queries())[3].chatImages[0].data,nextImage);
 // A later draft must not overwrite media choices already queued.
 await start();
 const attach=async path=>page.$eval('#aiPrompt',(node,key)=>{
   node.dispatchEvent(new CustomEvent('resources',{detail:[{type:'asset',key}]}));
 },path);
 const asset='artwork/sunrise.svg',other='artwork/night.svg';
 const use=path=>'.aiChips [data-media-purpose="'+path+'"]';
 await fill('用两份素材做对照');
 await attach(asset);await attach(other);
 await page.select(use(asset),'reference-only');
 await page.select(use(other),'excluded');
 await attach(asset);
 assert.equal(await page.$eval(use(asset),n=>n.value),'reference-only');
 await page.click('#aiQueueSend');
 await fill('单独修改另一稿');await attach(asset);
 await page.select(use(asset),'required');
 await release();await done(2);
 const queued=(await queries())[1];
 assert.deepEqual(queued.references.map(({path,purpose})=>[path,purpose]).sort(),
   [[other,'excluded'],[asset,'reference-only']]);
 assert.deepEqual(queued.files,[]);
 assert.equal(await page.$eval(use(asset),n=>n.value),'required');
 await page.click('#aiRequest');await done(3);
 assert.deepEqual((await queries())[2].files,[asset]);
 await fill('审核本轮两个来源');await attach(asset);await attach(other);
 assert.equal(await page.$eval(use(asset),n=>n.value),'reference');
 await page.select(use(asset),'required');await page.select(use(other),'excluded');
 await page.evaluate(()=>{window.failAt=4;});
 await page.click('#aiRequest');await done(4);
 assert.equal(await page.$eval(use(asset),n=>n.value),'required');
 assert.equal(await page.$eval(use(other),n=>n.value),'excluded');
 await page.click('#aiRequest');await done(5);
 assert.deepEqual((await queries())[4].references,(await queries())[3].references);
 await start();
 await page.evaluate(()=>{window.nativePreview=true;});
 await release();await done(1);
 await fill('按这两张图调整对比度');await attach(asset);await attach(other);
 await page.select(use(asset),'required');await page.select(use(other),'reference-only');
 await page.click('#aiRequest');await done(2);
 const original=(await queries())[1];
 await fill('未发送的委托');await attach(other);await page.select(use(other),'excluded');
 await paste(92);
 const session=await page.$eval('#aiSession',n=>n.value);
 await page.$eval('#aiForkDraft',b=>b.click());
 await page.waitForFunction(id=>document.querySelector('#aiSession').value!==id&&
   !document.querySelector('#agentPicker').disabled,{},session);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),original.prompt);
 assert.equal(await page.$('.chatImages img'),null);
 assert.equal(await page.$eval(use(asset),n=>n.value),'required');
 assert.equal(await page.$eval(use(other),n=>n.value),'reference-only');
 assert.ok(!(await page.$eval('#aiSheet',n=>n.innerText)).includes('旧会话回复'));
 assert.equal((await queries()).length,2);
 await page.click('#aiRequest');await done(3);
 const forwarded=(await queries())[2];
 assert.deepEqual(forwarded.references,original.references);
 assert.deepEqual(forwarded.scope,original.scope);
 assert.deepEqual(forwarded.files,original.files);
 assert.equal(forwarded.chatImages,undefined);
 await start();
 await release();await done(1);
 await send('再慢一点');await done(2);
 assert.deepEqual((await queries()).map(q=>q.scope),[range,range]);
 await send('重做整片');await done(3);
 assert.deepEqual((await queries())[2].scope,{kind:'all'});
 await start();
 await page.evaluate(()=>{window.failAt=1;});
 await page.focus('#aiPrompt');await page.keyboard.press('Escape');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant');
 await release();await page.waitForSelector('#assistant[data-activity=updated]');
 await page.click('#assistant');await done(1);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'片段慢一点');
 assert.match(await page.$eval('.taskScope summary',n=>n.textContent),/18–36/);
 await page.click('#aiRequest');await done(2);
 assert.deepEqual((await queries())[1].scope,range);
 await start();
 await page.click('#hits [data-hit="scene:title"]:not(.outline)');
 await page.waitForFunction(()=>window.vidbricks.selection().includes('scene:title')&&document.querySelector('.aiChips button'));
 await queue('换一行标题');await release();await done(2);
 assert.deepEqual((await queries())[1].scope,{kind:'selection',ids:['scene:title']});
 await start();
 await fill('再慢一点');
 assert.match(await page.$eval('.taskScope summary',n=>n.textContent),/18–36/);
 await page.click('#aiQueueSend');
 await page.evaluate(()=>{window.failAt=3;});
 await page.click('#aiMore');
 await page.evaluate(()=>[...document.querySelectorAll('.aiQuick button')].find(b=>b.textContent.includes('附加当前帧')).click());
 await page.click('.aiChips [data-inline-image]');
 await queue('故障');await queue('调整结尾');
 await fill('尚未发送的草稿');await release();
 await page.waitForFunction(()=>document.querySelector('.aiQueue>button')?.innerText==='重试');
 assert.deepEqual((await queries()).map(q=>q.scope),[range,range,range]);
 assert.equal(await page.$$eval('.queueRow',ns=>ns.length),2);
 assert.equal((await queries())[2].inline,true);
 await page.click('.queueRow [data-inline-image]');
 assert.equal(await page.$eval('.queueRow [data-inline-image]',n=>n.ariaPressed),'false');
 await page.click('.queueRow button');
 await page.$eval('.queueRow textarea',n=>n.value='修改转场');
 await page.click('.queueRow button');await page.click('.aiQueue>button');
 await done(5);
 const [failed,retried]=(await queries()).slice(2);
 assert.equal(retried.inline,false);
 assert.ok(Number.isInteger(failed.attachment));
 assert.equal(retried.attachment,failed.attachment);
 assert.deepEqual((await queries()).slice(3).map(q=>q.prompt),['修改转场','调整结尾']);
 assert.ok((await queries()).every(q=>q.scope.from===range.from&&q.scope.to===range.to));
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'尚未发送的草稿');
 // A follow-up must retarget the actual edited object after a replacement.
 await start();
 const replacement={...range,targets:['scene:artwork']};
 await page.evaluate(scope=>{window.nextScope=scope;},replacement);
 await queue('再改一次');await release();await done(2);
 assert.deepEqual((await queries())[1].scope,replacement);
 // A local edit while queued invalidates the send. It stays editable and
 // does not overwrite the current text or trigger a second request.
 await start();
 await queue('保留新标题，调整时长');
 await page.click('#hits [data-hit="scene:title"]:not(.outline)');
 await page.evaluate(()=>{
   const input=document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]');
   input.value='这是用户的手调';input.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await release();
 await page.waitForSelector('.aiQueue>button',{visible:true});
 assert.equal((await queries()).length,1);
 assert.match(await page.$eval('.aiQueue',n=>n.textContent),/保留新标题/);
 assert.equal(await page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]').value),'这是用户的手调');
 for(const partial of ['answer','preview']){
   await start(partial);
   await queue('继续调整');await queue('只分析，哪里可以改进？');
   await release();await done(2);
   assert.deepEqual((await queries()).map(q=>q.action),['refine','consult']);
   assert.match(await page.$eval('.aiQueue',n=>n.textContent),/继续调整/);
   await page.click('.queueRow button:last-child');
   assert.equal(await page.$('.queueRow'),null);
 }
 console.log('PASS · direct and queued ranges, retry, independent questions and missing drafts');
 });
} finally {await editor.close();}
