import {copyStarter} from '../../test/starter-fixture.mjs';
import {checkImeKeys} from './ime-keys.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

// Use a disposable project and simulated responses. No user model or browser is needed.
const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-ai-panel-'));
process.env.VIDBRICKS_HOME=out;
const directory=path.join(out,'fixture');
copyStarter(directory);
const editor=await startEditor({directory});
console.log(out);
try {
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
    const errors=[];
    page.on('dialog',dialog=>dialog.accept());
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    page.setDefaultTimeout(10000);
    await page.evaluateOnNewDocument(()=>{
      const original=window.fetch.bind(window);
      window.queries=[];
      window.fetch=async(url,options)=>{
        if(url!=='/ai')return original(url,options);
        const {action,scope,doc,prompt,frame}=JSON.parse(options.body);
        if(action==='agents'||action==='chooseAgent')return Response.json({agents:[{id:'fixture',protocol:'acp',name:'Offline',available:true,identity:'fixture'}],preferred:'fixture',apps:[]});
        if(action==='inspectAgent')return Response.json({status:window.connectionState||'ready',models:[]});
        if(action==='models'&&window.connectionState)return Response.json({status:window.connectionState,models:[]});
        if(action==='models')return Response.json({models:[{id:'测试模型',provider:'fixture'}]});
        if(action==='history')return Response.json({turns:window.turns??[],snapshots:[]});
        if(action==='resumeCreation')return Response.json({});
        window.queries.push({action,scope,prompt,frame});
        if(window.hold&&action==='refine'){
          await new Promise(resolve=>window.release=resolve);
          options.signal.throwIfAborted();
          window.turns?.push({session:'legacy',composition:'LayeredScene',prompt,action,at:Date.now(),result:'已调整层级'});
        }
        if(prompt==='失败测试')return new Response('测试失败',{status:500});
        if(action==='refine')return Response.json({next:doc,changes:[{label:'标题',before:'A',after:'B'}]});
        throw Error(action);
      };
    });
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    const value=sel=>page.$eval(sel,e=>e.value);
    const hit=id=>page.click('#hits [data-hit="'+id+'"]:not(.outline)');
    const selectTitle=()=>hit('scene:title');
    const place=mode=>page.select('#aiDock',mode);
    try{
      await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>window.vidbricks.seek(26));
      const selectRange=async()=>{
        const ruler=await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track').getBoundingClientRect().toJSON());
        await page.keyboard.down('Shift');await page.mouse.move(ruler.x+ruler.width*.2,ruler.y+6);await page.mouse.down();
        await page.mouse.move(ruler.x+ruler.width*.4,ruler.y+6);await page.mouse.up();await page.keyboard.up('Shift');
      };
      await selectRange();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'aiPrompt');
      assert.match(await page.$eval('.aiChips',e=>e.textContent),/0.60–1.23 s/);
      await page.click('.aiChips button');
      assert.equal(await value('#aiMode'),'generate');
      await page.waitForSelector('.taskIdeas button',{visible:true});
      await page.click('.taskIdeas button');
      assert.match(await value('#aiPrompt'),/制作/);
      assert.equal(await page.evaluate(()=>queries.length),0);
      const measure=text=>page.$eval('#aiPrompt',(n,text)=>{
        const changes=new MutationObserver(()=>{});
        changes.observe(document.querySelector('.taskScope summary'),{childList:true});
        n.value=text;n.dispatchEvent(new Event('input'));n.focus();
        const {height,width}=n.getBoundingClientRect();
        return {height,width,changes:changes.takeRecords().length,resize:getComputedStyle(n).resize};
      },text);
      const short=await measure('保留现场声');
      const lines='采访旁白\n保留现场声\n把第二句移到画面切换后\n标注拍摄时间\n片尾留白';
      const expanded=await measure(lines);
      assert.equal(expanded.changes,1);
      assert(expanded.height>short.height&&expanded.width===short.width);
      assert.equal(expanded.resize,'vertical');
      const long=await measure('Roadmap '.repeat(400));
      assert(long.height<=810*.24+1&&long.width===short.width);
      assert(await page.$eval('#aiPrompt',n=>n.scrollHeight>n.clientHeight&&n.value.length===3200));
      assert.equal((await measure('第一段')).height,short.height);
      await page.keyboard.down('Shift');await page.keyboard.press('Enter');await page.keyboard.up('Shift');
      await page.keyboard.sendCharacter('第二段');
      await checkImeKeys(page,'#aiPrompt',['Enter','Escape']);
      assert.equal(await value('#aiPrompt'),'第一段\n第二段');
      assert.equal(await page.evaluate(()=>queries.length),0);
      // A selection can move before the browser delivers selectionchange.
      // A stale pointer or Enter must not replace that text or send it.
      const interview='先放旁白 @\n保留受访者的停顿';
      for(const activate of ['pointer','Enter']){
        const state=await page.$eval('#aiPrompt',(n,{text,activate})=>{
          n.value=text;
          const at=text.indexOf('@')+1;
          n.setSelectionRange(at,at);
          n.dispatchEvent(new Event('input'));
          const list=document.querySelector('#aiMentions');
          if(list.hidden)throw Error('mention list missing');
          n.setSelectionRange(2,text.length,'backward');
          if(activate==='pointer')list.querySelector('[role=option]').click();
          else n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
          return [n.value,n.selectionStart,n.selectionEnd,n.selectionDirection,list.hidden];
        },{text:interview,activate});
        assert.deepEqual(state,[interview,2,interview.length,'backward',true]);
      }
      await measure('画面说明 @');
      await page.waitForSelector('#aiMentions [role=option]',{visible:true});
      const active=()=>page.$eval('#aiPrompt',n=>n.getAttribute('aria-activedescendant'));
      const first=await active();
      assert(first);
      await checkImeKeys(page,'#aiPrompt',['ArrowDown','ArrowUp','Enter','Escape']);
      assert.equal(await active(),first);
      await page.keyboard.down('Shift');await page.keyboard.press('Enter');await page.keyboard.up('Shift');
      assert.equal(await value('#aiPrompt'),'画面说明 @\n');
      assert.equal(await page.evaluate(()=>queries.length),0);
      await page.$eval('#aiPrompt',n=>{n.value='';n.dispatchEvent(new Event('input'));n.focus();});
      await page.keyboard.sendCharacter('只改标题；保留价格；最后停一下');
      await page.click('.taskScope summary');
      await page.waitForSelector('.briefRows button',{visible:true});
      assert.deepEqual(await page.$$eval('.briefRows>div button:first-child',buttons=>buttons.map(b=>b.textContent)),
        ['#1 · 只改标题','#2 · 保留价格','#3 · 最后停一下']);
      await page.click('.briefRows>div:nth-child(2) button:first-child');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value.slice(n.selectionStart,n.selectionEnd)),'保留价格');
      await page.click('.briefRows>div:last-child button:last-child');
      assert.equal(await value('#aiPrompt'),'只改标题；保留价格');
      await page.click('.undoBriefRemoval');
      assert.equal(await value('#aiPrompt'),'只改标题；保留价格；最后停一下');
      const source='  图表 (1, 2)；删除此段\n\n  🎬 收尾  ';
      await page.$eval('#aiPrompt',(n,text)=>{
        n.value=text;n.dispatchEvent(new Event('input'));n.focus();
        n.setSelectionRange(text.indexOf('🎬'),text.length-2,'backward');
      },source);
      const selected=()=>page.$eval('#aiPrompt',n=>[n.value,n.value.slice(n.selectionStart,n.selectionEnd),n.selectionDirection]);
      await page.click('.briefRows>div:nth-child(2) button:last-child');
      assert.deepEqual(await selected(),['  图表 (1, 2)\n\n  🎬 收尾  ','🎬 收尾','backward']);
      await page.click('.undoBriefRemoval');
      assert.deepEqual(await selected(),[source,'🎬 收尾','backward']);
      await page.click('.briefRows>div:first-child button:last-child');
      await page.$eval('#aiPrompt',n=>{
        const undo=document.querySelector('.undoBriefRemoval');
        n.value='新要求';n.dispatchEvent(new Event('input'));
        undo.click();
      });
      assert.equal(await value('#aiPrompt'),'新要求');
      assert.equal(await page.$('.undoBriefRemoval'),null);
      assert.equal(await page.evaluate(()=>queries.length),0);
      await page.click('.taskScope summary');
      await page.$eval('#aiPrompt',n=>{n.value='';n.dispatchEvent(new Event('input'));n.focus();});
      const text='保持原来的版式';
      await page.keyboard.sendCharacter(text);
      await page.click('.taskScope summary');
      assert.ok(await page.$eval('.taskScope',n=>n.open));
      assert.match(await page.$eval('.taskScope summary',n=>n.innerText),/本次任务.*当前合成/);
      await page.click('.taskScope summary');
      assert.equal(await page.$eval('.taskScope',n=>n.open),false);
      assert.equal(await page.$eval('#aiMode',n=>n.getClientRects().length),0);
      assert.doesNotMatch(await page.$eval('.taskScope summary',n=>n.innerText),/Standard|Pro|精修草稿|制作视频/);
      assert.equal(await value('#aiPrompt'),text);
      await selectTitle();
      assert.equal(await value('#aiMode'),'refine');
      assert.equal(await page.$('[data-field=scope]'),null);
      assert.equal(await value('#aiPrompt'),text);
      assert.equal(await page.evaluate(()=>queries.length),0);
      await page.click('#aiMore');
      await page.evaluate(()=>[...document.querySelectorAll('.aiQuick button')].find(b=>b.textContent.includes('附加当前帧')).click());
      for(const [state,label] of [['login','请先在原生客户端登录'],['unknown','请在客户端确认状态'],['ready','已连接']]){
        await page.evaluate(state=>{
          window.connectionState=state;
          const panel=document.querySelector('#agentPicker').closest('details');
          panel.open=true;
          [...panel.querySelectorAll('button')].find(b=>b.textContent.includes('检查连接')).click();
        },state);
        await page.waitForFunction(label=>document.querySelector('#agentPicker').closest('details').innerText.includes(label),{},label);
        const connection=await page.$eval('#agentPicker',n=>n.closest('details').innerText);
        assert.equal(connection.includes('客户端未列出模型'),state!=='login');
        assert.equal(await value('#aiPrompt'),text);
        assert.match(await page.$eval('.aiChips',n=>n.textContent),/展示台标题.*附加帧/);
        assert.equal(await page.evaluate(()=>queries.length),0);
      }
      await page.evaluate(()=>{document.querySelector('#agentPicker').closest('details').open=false;});
      await page.evaluate(()=>[...document.querySelectorAll('.aiChips button')].find(b=>b.textContent.includes('附加帧')).click());
      await shot('side');
      await hit('scene:artwork');
      assert.match(await page.$eval('.aiChips',e=>e.textContent),/展览图案/);
      assert(!await page.$('#aiSettings'));
      await selectTitle();
      assert.equal(await value('#aiPrompt'),text);
      assert(await page.evaluate(()=>!document.querySelector('#panel').shadowRoot.querySelector('.protectTools,[data-lock],[data-unlock]')));
      await page.evaluate(()=>{
        const n=document.querySelector('#panel').shadowRoot.querySelector('[data-field=text]');
        n.value='新春展厅';n.dispatchEvent(new Event('change',{bubbles:true}));
      });
      assert.equal(await page.$('.aiDirty'),null);
      await shot('dirty');
      await page.evaluate(()=>{window.hold=true;});
      await page.click('#aiRequest');
      await page.waitForFunction(()=>!!window.release);
      await hit('scene:artwork');
      await page.type('#aiPrompt','放大图案');await page.keyboard.press('Enter');
      await selectTitle();
      await page.type('#aiPrompt','缩短标题');await page.click('#aiQueueSend');
      await page.type('#aiPrompt','尚未发送');
      assert.equal(await page.$$eval('.queueRow',ns=>ns.length),2);
      await page.evaluate(()=>{window.hold=false;window.release();});
      await page.waitForFunction(()=>queries.length===3&&!document.querySelector('#aiMode').disabled);
      assert.deepEqual(await page.evaluate(()=>queries.map(q=>[q.prompt,q.scope.ids])),[
        [text,['scene:title']],['放大图案',['scene:artwork']],['缩短标题',['scene:title']]]);
      assert.equal(await value('#aiPrompt'),'尚未发送');
      await page.waitForSelector('#aiAccept',{visible:true});
      await page.click('#undo');
      assert.equal(await page.$eval('#aiAccept',n=>n.disabled),true);
      await page.click('#redo');
      await page.click('#save');
      await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      await page.$eval('#aiPrompt',n=>{
        n.value='';n.dispatchEvent(new Event('input'));
        const transfer=new DataTransfer(),canvas=document.createElement('canvas');
        canvas.width=160;canvas.height=90;
        transfer.items.add(new File([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))],
          '下一条.png',{type:'image/png'}));
        n.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
      });
      await page.waitForSelector('.chatImages img');
      await page.click('.aiChips [data-inline-image]');
      await page.click('#aiDiscard');
      assert.equal(await value('#aiPrompt'),'');
      assert.equal(await page.$eval('.chatImages img',n=>n.alt),'下一条.png');
      assert.equal(await page.$eval('.aiChips [data-inline-image]',n=>n.ariaPressed),'true');
      await page.click('.chatImages [data-remove-image]');
      await place('left');
      await page.focus('#aiPanel .divider');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.$eval('#aiPanel',el=>el.offsetWidth),560);
      assert.equal(await page.$eval('#aiPanel',p=>p.offsetLeft),0);
      await page.click('#viewport',{offset:{x:5,y:5}});
      await selectTitle();
      await page.$eval('#aiPrompt',n=>{n.value='修改标题';n.dispatchEvent(new Event('input'));});
      await page.setViewport({width:1250,height:740});
      await page.waitForFunction(()=>document.querySelector('#panel').offsetWidth===0);
      await shot('compact');
      await page.setViewport({width:950,height:690});
      await page.waitForFunction(()=>document.querySelector('#aiPanel').dataset.mode==='float');
      await page.setViewport({width:1470,height:810});
      await page.waitForFunction(()=>document.querySelector('#aiPanel').dataset.mode==='left');
      await page.click('#aiRequest');
      await page.waitForSelector('#aiAccept',{visible:true});
      await page.click('#aiSheet .close');
      await page.click('#viewport',{offset:{x:5,y:5}});
      await page.click('#assistant');
      assert.equal(await page.$eval('#aiAccept',n=>n.hidden),false);
      assert.equal(await page.$('[data-field=scope]'),null);
      await selectTitle();
      const grip=await (await page.$('#aiSheet header strong')).boundingBox();
      await page.mouse.move(grip.x+5,grip.y+5);
      await page.mouse.down();
      await page.mouse.move(grip.x+250,grip.y+35,{steps:8});
      await page.mouse.up();
      assert.equal(await page.$eval('#aiPanel',el=>el.dataset.mode),'float');
      await place('float');
      await shot('float');
      await page.focus('#aiSheet header strong');
      const x=await page.$eval('#aiPanel',el=>el.offsetLeft);
      await page.keyboard.press('ArrowLeft');
      assert.equal(await page.$eval('#aiPanel',el=>el.offsetLeft),x-10);
      await page.click('#aiSheet .close');await page.click('#assistant');
      assert.equal(await value('#aiPrompt'),'');
      await page.select('#aiMode','generate');
      await page.waitForSelector('#briefFiles');
      await page.select('#aiMode','restore');
      await page.waitForSelector('#snapshots',{visible:true});
      await page.select('#aiMode','refine');
      await page.click('#aiSheet .close');
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>window.vidbricks.seek(26));
      await selectTitle();await page.click('#assistant');
      await page.evaluate(()=>{window.hold=true;});
      await page.type('#aiPrompt','失败测试');await page.click('#aiRequest');
      await page.waitForFunction(()=>!!window.release);
      await page.type('#aiPrompt','生成新的广告视频');await page.click('#aiQueueSend');
      await page.type('#aiPrompt','保留这条草稿');
      await page.evaluate(()=>{window.hold=false;window.release();});
      await page.waitForSelector('.aiQueue>button',{visible:true});
      assert.equal(await page.evaluate(()=>queries.length),1);
      // The first turn was not delivered. Preserve it separately from the
      // queued request and the third, still unsent, message.
      assert.deepEqual(await page.$$eval('.queueRow span',rows=>rows.map(r=>r.textContent)),['失败测试','生成新的广告视频']);
      await page.click('.queueRow button[aria-label="从队列移除"]');
      await page.click('.aiQueue>button');
      await page.waitForFunction(()=>queries.length===2);
      assert.equal(await page.evaluate(()=>queries[1].prompt),'生成新的广告视频');
      assert(!await page.$('.aiSettingsConflict'));
      assert.equal(await value('#aiPrompt'),'保留这条草稿');
      assert(!await page.$('.queueRow'));
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      await selectTitle();
      await selectRange();
      assert.match(await page.$eval('.aiChips',e=>e.textContent),/展示台标题.*0.60–1.23 s/);
      await page.evaluate(()=>[...document.querySelectorAll('.aiChips button')].find(b=>b.textContent.includes('展示台标题')).click());
      await page.type('#aiPrompt','能否把这里改得更快一点？');await page.click('#aiRequest');
      await page.waitForFunction(()=>queries.length>0);
      assert.equal(await page.evaluate(()=>queries[0].action),'refine');
      assert.deepEqual(await page.evaluate(()=>queries[0].scope),{kind:'range',from:18,to:37});
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>{
        window.hold=true;
        window.turns=Array.from({length:10},(_,i)=>({session:'legacy',composition:'LayeredScene',
          at:1000+i,action:'consult',prompt:'查看图层 '+i,result:'标题与环境图层分别可编辑。'}));
      });
      await selectTitle();await page.click('#assistant');
      await page.waitForSelector('.aiLog .aiAnswer');
      assert.equal(await page.$eval('.taskIdeas',n=>n.hidden),true);
      await page.type('#aiPrompt','调整标题层级');await page.click('#aiRequest');
      await page.waitForFunction(()=>!!window.release);
      const body='#aiSheet .chatPage>.dialogBody';
      await page.$eval(body,n=>n.scrollTop=0);
      await page.evaluate(()=>window.release());
      await page.waitForFunction(()=>document.querySelector('.aiLog').innerText.includes('已调整层级'));
      assert.equal(await page.$eval(body,n=>n.scrollTop),0);
      await page.click('#aiLatest');
      await page.waitForSelector('#aiLatest',{hidden:true});
      assert(await page.$eval(body,n=>n.scrollHeight-n.clientHeight-n.scrollTop<2));
      assert.deepEqual(errors,[]);
      console.log('PASS AI panel');
    } catch(error){
      console.error(error.message,await page.evaluate(()=>document.querySelector('#aiSheet')?.innerText.slice(-600)).catch(()=>null));
      await shot('failure').catch(()=>{});throw error;
    }
  });
}finally{await editor.close();fs.rmSync(out,{recursive:true,force:true});}
