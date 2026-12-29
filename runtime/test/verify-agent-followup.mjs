import './offline-environment.mjs';
import {startEditor} from '../editor.mjs';
import {fixture} from './creation-case.mjs';
import {installAuthor} from './offline-author.mjs';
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
     if(action==='history'){
       if(sessionStorage.getItem('holdHistory')){
         sessionStorage.removeItem('holdHistory');
         await new Promise(resolve=>window.releaseHistory=resolve);
       }
       return Response.json({turns:[],snapshots:[]});
     }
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
 const firstImage=await paste(120),otherImage=await paste(240);
 await page.focus('.chatImages select');await page.select('.chatImages select','2');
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
 assert.deepEqual(imageTurn.chatImages.map(image=>image.data),[otherImage,firstImage]);
 assert.equal(imageTurn.prompt,'');
 assert.equal(imageTurn.requireInline,true);
 assert.deepEqual(imageTurn.scope,range);
 await page.click('.queueRow [data-inline-image]');await page.click('.aiQueue>button');await done(3);
 assert.deepEqual((await queries())[2],{...imageTurn,requireInline:false});
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'比较另一张表格');
 await page.click('#aiRequest');await done(4);
 assert.equal((await queries())[3].chatImages[0].data,nextImage);
 const attach=async path=>page.$eval('#aiPrompt',(node,key)=>{
   node.dispatchEvent(new CustomEvent('resources',{detail:[{type:'asset',key}]}));
 },path);
 const asset='artwork/sunrise.svg',other='artwork/night.svg';
 // Queued words are never a command to switch versions, undo a turn or
 // replace the next draft. Preserve the actual media binding as well.
 await start();
 await fill('回到上一版 ');
 await attach(other);
 const scoped=await page.$eval('#aiPrompt',n=>n.value);
 assert.match(scoped,/@【/);
 await page.click('#aiQueueSend');
 await fill('另一个任务，保留草稿。');
 await release();await done(2);
 const revision=(await queries())[1];
 assert.equal(revision.prompt,scoped);
 assert.deepEqual(revision.scope,range);
 assert.equal(revision.references[0].path,other);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'另一个任务，保留草稿。');
 assert.equal(await page.$('#historyDialog'),null);
 const use=path=>'.aiChips [data-media-purpose="'+path+'"]';
 // Removing a repeated mention changes only its spans. The two endpoints
 // may straddle several instances, including one partially selected token.
 await fill('');await attach(other);await attach(asset);
 const [remove,keep]=await page.$eval('#aiPrompt',n=>n.value.match(/@【[^】]*】/g));
 const prefix='  🌅 场景一\n\t',middle='  依照时间码剪辑  \n',suffix='\t\n ';
 await fill(prefix+remove+middle+remove+keep+suffix);
 await page.select(use(asset),'reference-only');
 const attached=await paste(11);
 await page.$eval('#aiPrompt',(n,start)=>n.setSelectionRange(start,n.value.length-1,'backward'),prefix.length+2);
 await page.click(use(other)+' + button');
 const preserved=prefix+middle+keep+suffix;
 assert.deepEqual(await page.$eval('#aiPrompt',n=>[n.value,n.selectionStart,n.selectionEnd,n.selectionDirection]),
   [preserved,prefix.length,preserved.length-1,'backward']);
 assert.equal(await page.$(use(other)),null);
 assert.equal(await page.$eval(use(asset),n=>n.value),'reference-only');
 await page.click('#aiRequest');await done(3);
 const reduced=(await queries())[2];
 assert.equal(reduced.prompt,preserved);
 assert.deepEqual(reduced.references.map(r=>r.path),[asset]);
 assert.equal(reduced.chatImages[0].data,attached);
 assert.deepEqual(reduced.scope,range);
 // A later draft must not overwrite media choices already queued.
 await start();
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
 // Quoting a request, changing language or editing a draft never discards
 // an inherited interval. Only an explicit control may widen it.
 const quoted='重做整片，是旧意见。现在只调这段的展览标题。';
 await send(quoted);await done(3);
 assert.equal((await queries())[2].prompt,quoted);
 assert.deepEqual((await queries())[2].scope,range);
 const whole='.aiChips [data-whole-scope]';
 const toggle=async state=>{
   await page.click(whole);
   assert.equal(await page.$eval(whole,n=>n.ariaPressed),String(state));
 };
 await fill('重做整片');
 assert.match(await page.$eval('.taskScope summary',n=>n.textContent),/18–36/);
 if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,'scope-range.png')});
 await toggle(true);
 assert.doesNotMatch(await page.$eval('.taskScope summary',n=>n.textContent),/18–36/);
 if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,'scope-whole.png')});
 await page.click('#aiSheet .close');await page.click('#assistant');
 await toggle(false);
 assert.match(await page.$eval('.taskScope summary',n=>n.textContent),/18–36/);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'重做整片');
 await toggle(true);await page.click('#aiRequest');await done(4);
 assert.deepEqual((await queries())[3].scope,{kind:'all'});
 await start();
 const mixed='Redo the whole video, they said. Can you instead adjust only the chart in these frames?';
 await queue(mixed);
 await fill('为所有章节统一色板');
 await toggle(true);await page.click('#aiQueueSend');
 await page.click('#hits [data-hit="scene:title"]:not(.outline)');
 await fill('只改标题');
 await release();await done(3);
 assert.deepEqual((await queries()).map(q=>q.scope),[range,range,{kind:'all'}]);
 assert.equal((await queries())[1].prompt,mixed);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'只改标题');
 await page.click('#aiRequest');await done(4);
 assert.deepEqual((await queries())[3].scope,{kind:'selection',ids:['scene:title']});
 // A change while waiting for the connection must invalidate the unsent
 // snapshot. No fallback to a previous, broader target.
 await page.evaluate(()=>sessionStorage.setItem('holdHistory','1'));
 await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
 await page.evaluate(()=>window.vidbricks.seek(26));
 await page.click('#hits [data-hit="scene:title"]:not(.outline)');
 await page.click('#assistant');await page.waitForFunction(()=>!!window.releaseHistory);
 await fill('修改展厅名称');await toggle(true);
 await page.click('#aiRequest');await toggle(false);
 await page.evaluate(()=>window.releaseHistory());
 await page.waitForFunction(()=>queries.length||document.querySelector('#aiSheet footer .warning')?.textContent.includes('范围已变化'));
 assert.equal((await queries()).length,0);
 assert.equal(await page.$eval('#aiPrompt',n=>n.value),'修改展厅名称');
 await page.click('#aiRequest');await page.waitForFunction(()=>!!window.release);
 await release();await done(1);
 assert.deepEqual((await queries())[0].scope,{kind:'selection',ids:['scene:title']});
 await start();await release();await done(1);
 await fill('只改标题 ');
 await page.$eval('#aiPrompt',n=>n.dispatchEvent(new CustomEvent('resources',{detail:[{type:'layer',key:'scene:title'}]})));
 await page.click('#aiRequest');await done(2);
 assert.deepEqual((await queries())[1].scope,{...range,targets:['scene:title']});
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

// Cross the native protocol and its task CLI in a different project.
const root=process.env.VIDBRICKS_HOME,game=path.join(root,'play'),executable=path.join(root,'scope-peer.mjs');
const {doc}=fixture(game,true);
const layer=doc.manifest.compositions[0].objects.find(o=>o.component==='Shape').id;
installAuthor(executable,async({call,prompt})=>{
  const reply=await call('studio_selection');
  assert(!reply.isError,reply.content[0].text);
  const tool=JSON.parse(reply.content[0].text);
  const {context}=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"schema":"vidbricks.reference.')));
  fs.appendFileSync(import.meta.filename+'.requests',JSON.stringify({text:prompt.split('\n')[0],
    scope:context.scope,selection:context.selection,tool:tool.scope})+'\n');
  return '已核对';
});
const server=await startEditor({directory:game,executable,hotfixes:{current:()=>undefined}});
try{
 await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1280,height:800}}},async({page})=>{
   page.setDefaultTimeout(20000);
   await page.goto(server.url);await page.waitForFunction(()=>window.vidbricks);
   await page.click('#hits [data-hit="'+layer+'"]:not(.outline)');
   await page.click('#assistant');
   await page.waitForFunction(()=>document.querySelector('#agentPicker')?.value==='pi');
   const send=async(text,full,n)=>{
     await page.$eval('#aiPrompt',(node,value)=>{
       node.dispatchEvent(new CustomEvent('referencerange',{detail:{from:7,to:29}}));
       node.value=value;node.dispatchEvent(new Event('input'));
     },text);
     if(full)await page.click('[data-whole-scope]');
     await page.click('#aiRequest');
     await page.waitForFunction(n=>document.querySelectorAll('.aiLog .aiAnswer').length===n&&
       !document.querySelector('#aiMode').disabled,{},n);
   };
   const first='Edit the whole video, or just this interval? Check the launcher first.';
   const second='核对所有关卡的碰撞位置。';
   await send(first,false,1);await send(second,true,2);
   const requests=fs.readFileSync(executable+'.requests','utf8').trim().split('\n').map(JSON.parse);
   assert.deepEqual(requests.map(r=>r.text),[first,second]);
   assert.deepEqual(requests.map(r=>r.selection),[[layer],[]]);
   assert.deepEqual(requests.map(r=>r.scope),[{kind:'range',from:7,to:29,targets:[layer]},{kind:'all'}]);
   for(const r of requests)assert.deepEqual(r.tool,r.scope);
   console.log('PASS · native scope, exact request and studio_selection');
 });
}finally{await server.close();}
