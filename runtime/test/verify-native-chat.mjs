// Only registered projects and VidBricks display records appear in the tree.
// Image input and draft media are exercised in verify-chat-images.
import './offline-environment.mjs';
import {copyStarter} from '../../test/starter-fixture.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withPage} from '../../scripts/render/browser.mjs';
import {registerProject} from '../../src/state.mjs';
import {linkAgent} from '../../src/agent-catalog.mjs';
import {startEditor} from '../editor.mjs';
import {remember,history} from '../assistant.mjs';

const root=fs.realpathSync(process.env.VIDBRICKS_HOME),composition='LayeredScene';
const folder=copyStarter(path.join(root,'Gallery')),other=copyStarter(path.join(root,'Voice'));
const log=path.join(root,'wire'),session=crypto.randomUUID();
const raw=path.join(root,'external','test.jsonl');
process.env.PI_CODING_AGENT_SESSION_DIR=path.dirname(raw);
fs.mkdirSync(path.dirname(raw));
const source=[{type:'session',version:3,id:crypto.randomUUID(),cwd:folder},
  {type:'message',id:crypto.randomUUID(),message:{role:'user',content:'private-native-history'}}].map(t=>JSON.stringify(t)).join('\n')+'\n';
fs.writeFileSync(raw,source);
registerProject(other,[]);
for(let i=0;i<65;i++)remember(other,{composition,session,at:20,piEntry:String(i),
  native:true,nativeSession:'old-client',prompt:'访谈旁白 '+i,result:'录音 '+i});
const gallery='  右栏放竖画\n图注在下方  ',additions=['\n两侧保持留白  ','\n两侧保持留白  '];
const requests=[{prompt:'旧稿的私密备注',updates:['未包含的补充']},{prompt:'旧稿的私密备注'},
  {prompt:[gallery,...additions].join('\n'),updates:additions}];
for(const [i,request] of requests.entries())
  remember(folder,{composition,session:'legacy',at:10,piEntry:String(i),...request,result:'画廊布局',
    native:true,nativeSession:'external-id',nativePermissions:'old-approval',taskChannel:'old-task'});
linkAgent({id:'inline',name:'Inline',protocol:'claude',command:process.execPath,
  args:[path.resolve(import.meta.dirname,'../../test/native-client-fixture.mjs'),'claude',log,'--capture-input','--capture-only']});
const editor=await startEditor({directory:folder,hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.evaluate(()=>{
      const fetch=window.fetch;
      window.sent=[];
      window.fetch=(url,options)=>{
        if(url==='/ai'){
          const {prompt,conversation,session,nativeSession}=JSON.parse(options.body);
          if(prompt)window.sent.push({turns:conversation?.length,session,nativeSession,
            bytes:new TextEncoder().encode(options.body).byteLength});
        }
        return fetch(url,options);
      };
    });
    await page.click('#assistant');
    const count=n=>page.waitForFunction(n=>document.querySelectorAll('.chatRow').length===n,{},n);
    const rows=n=>page.waitForFunction(n=>document.querySelectorAll('.chatReader article').length===n,{},n);
    const local='.chatPage .aiLog:not(.chatReader .aiLog)';
    try{
      await count(2);
      assert(!await page.$eval('.chatTree',n=>n.innerText.includes('private-native-history')));
      await page.waitForSelector(local+' article:nth-of-type(3)');
      const restored=local+' article:last-of-type';
      assert(!await page.$eval(local,n=>n.textContent.includes('未包含的补充')));
      assert.equal(await page.$(local+' article:first-of-type .chatReuseAll'),null);
      assert.deepEqual(await page.$$eval(restored+' .chatUpdate',nodes=>nodes.map(n=>n.textContent)),additions);
      await page.click(restored+' > button:first-of-type');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),gallery);
      await page.click(restored+' .chatReuseAll');
      await page.click('#aiDraftReuse .replace');
      await page.waitForFunction(text=>document.querySelector('#aiPrompt').value===text,{},requests[2].prompt);
      assert.deepEqual(await page.evaluate(()=>window.sent),[]);
      await page.$eval('#aiPrompt',n=>{n.value='';n.dispatchEvent(new Event('input'));});
      await page.type('#aiPrompt','未发送的草稿');
      await page.click('#aiMore');await page.click('#aiAttachFrame');
      await page.$eval('#aiPrompt',node=>node.dispatchEvent(new CustomEvent('resources',{
        detail:[{type:'asset',key:'artwork/sunrise.svg'}]
      })));
      const purpose='.aiChips [data-media-purpose="artwork/sunrise.svg"]';
      await page.select(purpose,'required');
      const draft=await page.$eval('#aiPrompt',n=>n.value);
      assert.match(draft,/未发送的草稿/);
      await page.click('.chatRow:not([data-session=legacy])');
      await rows(30);
      await page.click('.chatReader .chatEarlier');
      await rows(60);
      await page.click('.chatReader article:nth-of-type(2) .chatFork');
      await count(3);await rows(7);
      assert.equal(await page.$eval('.chatReader article:last-of-type .chatQuestion',n=>n.textContent),'访谈旁白 6');
      assert.deepEqual(history(other).filter(t=>t.session!==session).map(t=>t.result),Array.from({length:7},(_,i)=>'录音 '+i));
      await page.click('.chatReader button');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
      await page.click(local+' article:nth-of-type(2) .chatFork');
      await count(4);
      await page.waitForFunction(sel=>document.querySelectorAll(sel+' article').length===2&&
        document.querySelector(sel).textContent.includes('分支副本'),{},local);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
      assert.equal(await page.$eval('.aiChips',n=>n.childElementCount),0);
      assert(await page.$eval('.taskScope',n=>n.hidden&&!n.open));
      const branch=await page.$eval('#aiSession',n=>n.value);
      assert.notEqual(branch,'legacy');
      await page.waitForSelector('#agentPicker:enabled option[value=inline]');
      await page.select('#agentPicker','inline');
      await page.waitForFunction(()=>document.querySelector('#agentPicker:enabled')?.value==='inline'&&!document.querySelector('#aiModel[aria-busy=true]'));
      await page.type('#aiPrompt','查看当前画面的留白');
      await page.click('#aiRequest');
      await page.waitForFunction(sel=>document.querySelector(sel).textContent.includes('本地响应')&&!document.querySelector('#aiMode').disabled,{},local);
      const sent=await page.evaluate(()=>window.sent);
      assert.equal(sent.length,1);
      assert.equal(sent[0].session,branch);
      assert(!sent[0].turns);
      assert(!sent[0].nativeSession);
      const wire=fs.readFileSync(log,'utf8');
      assert.match(wire,/查看当前画面的留白/);
      assert.doesNotMatch(wire,/旧稿的私密备注|未发送的草稿|private-native-history|external-id|old-approval|old-task/);
      assert.equal(history(folder).filter(t=>t.session==='legacy').length,3);
      await page.locator('.chatRow[data-session=legacy]').click();
      await page.waitForSelector(purpose);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),draft);
      assert.equal(await page.$eval(purpose,n=>n.value),'required');
      assert.match(await page.$eval('.aiChips',n=>n.textContent),/附加帧/);
      await page.locator('.chatRow[data-session="'+branch+'"]').click();
      await page.waitForFunction(id=>document.querySelector('#aiSession').value===id,{},branch);
      const confirm=async(selector,accept)=>{
        page.once('dialog',d=>accept?d.accept():d.dismiss());
        await page.locator(selector).click();
      };
      const remove='.chatLine:has(.chatRow[data-session=legacy]) .chatDelete';
      await confirm(remove,false);
      assert.equal(history(folder).length,6);
      await confirm(remove,true);await count(3);
      assert(history(folder).every(t=>t.session===branch));
      await confirm('.chatClearHistory',false);
      assert.equal(history(folder).length,3);
      await confirm('.chatClearHistory',true);
      await page.waitForSelector('.chatClearHistory:disabled');
      assert.equal(history(folder).length,0);
      assert.equal(history(other).length,72);
      await confirm('.chatFolderDelete',true);
      await page.waitForFunction(()=>document.querySelectorAll('.chatFolder').length===1&&document.querySelector('.chatEmpty'));
      assert.equal(history(other).length,0);
      for(const dir of [folder,other])assert(fs.existsSync(path.join(dir,'vidbricks-project.json')));
      // The client succeeds but the final history rename fails. There must
      // be one submission and a readable reply, even after switching chats.
      await page.click('#aiNewChat');
      await page.waitForSelector('#agentPicker:enabled option[value=inline]');
      await page.select('#agentPicker','inline');
      await page.waitForFunction(()=>document.querySelector('#agentPicker:enabled')?.value==='inline'&&!document.querySelector('#aiModel[aria-busy=true]'));
      const temporary=await page.$eval('#aiSession',n=>n.value);
      const rename=fs.renameSync;
      try{
        fs.renameSync=(src,dst)=>{
          if(dst===path.join(folder,'.vidbricks','conversation','history.json'))throw Object.assign(Error('no space'),{code:'ENOSPC'});
          return rename(src,dst);
        };
        await page.type('#aiPrompt','只分析标题的对比度');
        await page.click('#aiRequest');
        await page.waitForSelector('.aiUnsaved button',{visible:true});
      }finally{fs.renameSync=rename;}
      assert.equal(history(folder).length,0);
      assert.match(await page.$eval('.aiUnsaved',n=>n.textContent),/磁盘空间不足/);
      await page.waitForFunction(()=>document.querySelector('.chatRow[aria-current=true]')?.textContent.includes('未保存'));
      assert.match(await page.$eval(local+' .aiAnswer',n=>n.textContent),/本地响应/);
      assert.equal(await page.$(local+' .chatFork'),null);
      await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,
        value:{writeText:async text=>{window.copied=text;}}}));
      await page.focus('.aiUnsaved button');await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(()=>window.copied),'本地响应');
      if(process.env.VB_SCREENSHOTS)await (await page.$('#aiPanel')).screenshot({path:path.join(process.env.VB_SCREENSHOTS,'unsaved.png')});
      await page.click('#aiNewChat');
      assert.equal(await page.$('.aiUnsaved'),null);
      await page.locator('.chatRow[data-session="'+temporary+'"]').click();
      await page.waitForSelector('.aiUnsaved button',{visible:true});
      await page.click('#aiSheet .close');await page.click('#assistant');
      await page.waitForSelector('.aiUnsaved button',{visible:true});
      await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('blocked');};});
      await page.click('.aiUnsaved button');
      await page.waitForSelector('.aiUnsaved textarea',{visible:true});
      assert(await page.$eval('.aiUnsaved textarea',n=>n.value==='本地响应'&&n.selectionStart===0&&n.selectionEnd===n.value.length));
      assert.equal(await page.evaluate(()=>window.sent.length),2);
      await page.type('#aiPrompt','说明一次可以采用的改动');
      await page.click('#aiRequest');
      await page.waitForSelector(local+' .chatFork',{visible:true});
      assert.equal(await page.$$eval(local+' article',a=>a.length),2);
      assert.equal(history(folder).length,1);
      await page.click(local+' .chatFork');
      await page.waitForFunction(id=>document.querySelector('#aiSession').value!==id,{},temporary);
      assert.equal(history(folder).length,2);
      assert(!history(folder).some(t=>t.prompt.includes('只分析标题')));
      assert.equal(await page.$('.aiUnsaved'),null);
      assert.equal(fs.readFileSync(raw,'utf8'),source);
      // The editor can display long transcripts without echoing old prompts
      // to the service. The native client continues its own bound session.
      await page.click('#aiNewChat');
      await page.waitForSelector('#agentPicker:enabled option[value=inline]');
      await page.select('#agentPicker','inline');
      await page.waitForFunction(()=>document.querySelector('#agentPicker:enabled')?.value==='inline'&&!document.querySelector('#aiModel[aria-busy=true]'));
      const brief=Array.from({length:1200},(_,i)=>'第 '+i+' 段访谈 · 注意停顿，保留原声与时间标记。').join('\n');
      const prompts=[brief,'第二段需要多长的停顿？','Where should the captions start?'];
      for(const [i,text] of prompts.entries()){
        if(i===2){await page.click('#aiSheet .close');await page.click('#assistant');}
        await page.$eval('#aiPrompt',(n,text)=>{n.value=text;n.dispatchEvent(new Event('input'));},text);
        await page.click('#aiRequest');
        await page.waitForFunction((selector,n)=>document.querySelectorAll(selector+' .aiAnswer').length===n&&
          !document.querySelector('#aiMode').disabled,{},local,i+1);
      }
      const recent=await page.evaluate(()=>window.sent.slice(-3));
      console.log('Browser request bytes',recent.map(r=>r.bytes),'previous turns',recent.map(r=>r.turns??0));
      const records=history(folder).filter(row=>row.session===recent[0].session);
      assert.equal(records.length,3);
      assert.ok(records[0].nativeSession&&records.every(t=>t.nativeSession===records[0].nativeSession));
      const delivered=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
        .filter(row=>row.method==='user').slice(-3).map(row=>row.params.message.content[0].text);
      for(const [i,text] of prompts.entries()){
        assert.ok(records[i].prompt===text&&delivered[i].startsWith(text));
        if(i)assert(!delivered[i].includes('第 870 段访谈'));
      }
      assert(recent.every(r=>!r.turns));
      const first=local+' article:first-of-type > button:first-of-type',last=local+' article:last-of-type > button:first-of-type';
      const draftText=()=>page.$eval('#aiPrompt',n=>n.value);
      await page.$eval(first,n=>n.click());
      assert.equal(await draftText(),brief);
      assert.equal(await page.$('#aiDraftReuse'),null);
      await page.click(last);
      assert.equal(await draftText(),brief);
      await page.click('#aiDraftReuse .replace');
      await page.waitForFunction(text=>document.querySelector('#aiPrompt').value===text,{},prompts[2]);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'aiPrompt');
      await page.click(last);
      assert.equal(await page.$('#aiDraftReuse'),null);
      const setDraft=text=>page.$eval('#aiPrompt',(n,t)=>{n.value=t;n.dispatchEvent(new Event('input'));},text);
      await setDraft('  \n ');
      await page.click(last);
      await page.waitForSelector('#aiDraftReuse[open]');
      await setDraft('刚恢复的另一份草稿');
      await page.click('#aiDraftReuse .replace');
      await page.waitForFunction(()=>!document.querySelector('#aiDraftReuse'));
      assert.equal(await draftText(),'刚恢复的另一份草稿');
      assert.deepEqual(await page.evaluate(()=>window.sent.slice(-3)),recent);
      assert.deepEqual(errors,[]);
      console.log('PASS · isolated native transcript, duplicate timestamps, local and paged branches, fresh client input, recycle and cancel');
    }catch(error){
      console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-520)));throw error;
    }
  });
}finally{await editor.close();}
