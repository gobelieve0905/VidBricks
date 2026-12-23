import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {templates} from '../src/effects.mjs';
import {notes} from '../notes.mjs';


const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-note-ui-'));
let editor;
try{
  const directory=path.join(root,'project');
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const plan=path.join(directory,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(plan,'utf8'));
  manifest.compositions[0].objects.find(row=>row.id==='scene:title').effects=
    ['glow','steam'].map(type=>templates.find(f=>f.type===type));
  fs.writeFileSync(plan,JSON.stringify(manifest));
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1450,height:900}}},async({page})=>{
    const errors=[];
    page.on('dialog',d=>d.accept());
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.evaluateOnNewDocument(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.pathname==='/ai'){
          if(JSON.parse(options.body).action==='agents')return new Promise(resolve=>setTimeout(()=>resolve(Response.json({
            agents:[{id:'fixture',protocol:'acp',identity:'notes-test',name:'Offline',available:true}],preferred:'fixture',apps:[]})),250));
          if(JSON.parse(options.body).action==='checkpoint'){
            if(!JSON.parse(options.body).protect)throw Error('非保护备份');
            window.noteBackup=true;
            return send(url,options);
          }
          window.noteCalls=(window.noteCalls??0)+1;
          const body=window.sentNote=JSON.parse(options.body);
          if(!body.privateNotes||body.action!=='refine'||body.attachment||body.prompt.includes('框选'))throw Error('批注发送内容不符');
          const next=body.doc;next.values.content={'scene:title':{text:'新标题'}};
          const job='note-'+window.noteCalls;
          window.noteJob={job,next,viewer:body.viewer,answers:[]};
          return Promise.resolve(Response.json({job}));
        }
        if(u.pathname==='/ai-job'){
          const body=JSON.parse(options.body),pending=window.noteJob;
          if(body.job!==pending.job||body.viewer!==pending.viewer)throw Error('批注设计稿不属于当前请求');
          const id=pending.job+'-'+pending.answers.length;
          if(body.command==='stop')pending.cancelled=true;
          if(body.command==='answer'){
            if(pending.cancelled||body.request!==id)throw Error('收到了过期批注操作');
            pending.answers.push(body.value);
          }
          const poll={events:[],cursor:0};
          if(pending.answers.at(-1)===true)poll.terminal={result:{next:pending.next}};
          else if(!body.command){
            const images=['#215372','#e3965a'].map(color=>{
              const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
              canvas.width=640;canvas.height=360;ctx.fillStyle=color;ctx.fillRect(0,0,640,360);
              ctx.fillStyle='white';ctx.font='60px sans-serif';ctx.fillText('新标题',80+pending.answers.length*50,200);
              return {type:'image',mimeType:'image/png',data:canvas.toDataURL().split(',')[1]};
            });
            poll.question=body.seenQuestion===id?{id}:{id,kind:'confirm',design:true,images,detail:'预览标题'};
          }
          return Promise.resolve(Response.json(poll));
        }
        if(u.origin!==location.origin)throw Error('禁止外部或模型访问');
        if(u.pathname==="/save")return send(url,options).then(r=>{window.savedOk=r.ok;return r;});
        return send(url,options);
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    const click=label=>page.evaluate(label=>[...document.querySelectorAll('.notePanel button')].find(b=>b.textContent===label).click(),label);
    const save=async(message,count)=>{
      await page.waitForSelector('.noteForm textarea',{visible:true});
      await page.type('.noteForm textarea',message);
      await click('保存批注');
      await page.waitForFunction(n=>document.querySelectorAll('.noteList article').length===n,{},count);
    };
    const drag=async(x,y,x2,y2)=>{
      await page.mouse.move(x,y);await page.mouse.down();
      await page.mouse.move(x2,y2,{steps:4});await page.mouse.up();
    };
    const rect=()=>page.$eval('#bounds',n=>n.getBoundingClientRect().toJSON());
    const data=()=>notes(directory,{action:'list'}).items;
    try{
      await page.select('#zoom','75');
      await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('m');
      await page.waitForSelector('.notePlane',{visible:true});
      const b=await rect();
      await drag(b.x+60,b.y+45,b.x+180,b.y+90);
      assert.ok(await page.$$eval('[data-field=noteTarget] option',options=>options.length>2));
      await save('框选',1);
      assert.deepEqual(data()[0].box,[80,60,160,60]);
      await page.click('#hand');
      await drag(b.x+100,b.y+50,b.x+160,b.y+75);
      const p=await rect();
      assert.ok(p.x>b.x);
      await page.click('#markNote');
      await page.mouse.click(p.x+120,p.y+75);
      await save('点选',2);
      assert.deepEqual(data()[1].box,[160,100,0,0]);
      const track=await page.evaluate(()=>{
        const t=document.querySelector('#agent-layers').shadowRoot.querySelector('.ruler .track');
        return {...t.getBoundingClientRect().toJSON(),end:+t.dataset.end};
      });
      const x=f=>track.x+track.width*f/track.end;
      await drag(x(10),track.y+6,x(20),track.y+6);
      await save('时段',3);
      assert.deepEqual([data()[2].from,data()[2].to],[10,21]);
      await click('上一条');
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),10);
      await click('下一条');
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),0);
      await page.waitForSelector('.notePin');
      for(const key of ['Escape','blur','pointercancel']){
        await page.mouse.move(p.x+45,p.y+40);await page.mouse.down();await page.mouse.move(p.x+190,p.y+150);
        if(key==='Escape')await page.keyboard.press(key);
        else await page.evaluate(key=>key==='blur'?window.dispatchEvent(new Event('blur')):document.querySelector('.notePlane').dispatchEvent(new PointerEvent(key)),key);
        await page.mouse.up();
        assert.equal(await page.$('.noteForm textarea'),null);
      }
      await click('从选区新建');
      await page.evaluate(()=>document.querySelector('.noteForm textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true})));
      assert.ok(await page.$('.noteForm textarea'));
      await page.type('.noteForm textarea','m');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      assert.equal(await page.$eval('.notePlane',n=>n.hidden),true);
      assert.equal(data().length,3);
      await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .name').click());
      await page.waitForSelector('.quickNote',{visible:true});
      await page.click('.quickNote');
      await page.waitForSelector('.inlineNote textarea',{visible:true});
      assert.equal(await page.evaluate(()=>document.activeElement.tagName),'TEXTAREA');
      await save('更改标题',4);
      assert.deepEqual(data()[3].targets,['scene:title']);
      await page.waitForSelector('.passivePins button',{visible:true});
      assert.equal(await page.$eval('.pendingNotes',n=>n.textContent),'4');
      await page.$eval('#viewMenu label:last-child input',n=>n.click());
      assert.equal(await page.$('.passivePins button'),null);
      await page.$eval('#viewMenu label:last-child input',n=>n.click());
      await page.waitForSelector('.passivePins button',{visible:true});
      await page.click('#markNote');
      await page.waitForSelector('.noteList article',{visible:true});
      await page.waitForSelector('.noteProcess',{visible:true});
      await page.click('.noteBulk button:first-child');
      assert.ok(await page.$('.noteList input:checked'));
      await page.click('.noteBulk button:first-child');
      assert.equal(await page.$('.noteList input:checked'),null);
      await page.click('.noteList article:last-child input');
      await click('从选区新建');
      await save('更改标题',5);
      await page.click('.noteList article:last-child input');
      await click('核对所选');
      await page.waitForSelector('.notePanel .noteCard');
      const card=await page.$eval('.noteCard',n=>n.innerText);
      assert.match(card,/标记在第 0 帧/);
      assert.match(card,/第 0–89 帧 · 3 秒/);
      assert.match(card,/未附画面/);
      assert.equal(await page.$eval('.noteCards details',n=>n.open),false);
      await click('复制所选摘要');
      const copied=await page.evaluate(()=>window.copied);
      assert.ok(copied.startsWith(card.split('定位')[0].trim()));
      assert.match(copied,/#5/);
      assert.equal(await page.$$eval('.noteCard',nodes=>nodes.length),2);
      assert.doesNotMatch(copied,/框选|点选|时段/);
      await click('发送并预览');
      const approve='.notePanel .designApprove:enabled';
      const stale=await page.waitForSelector(approve,{visible:true});
      assert.equal(await page.$('#agentQuestion'),null);
      await click('取消');
      await page.waitForFunction(()=>window.noteJob.cancelled&&document.querySelector('.noteBulk button:last-child:enabled'));
      assert(await stale.evaluate(button=>!button.isConnected&&button.disabled));
      assert.deepEqual(await page.evaluate(()=>window.noteJob.answers),[]);
      assert.equal(await page.$('.notePanel .designReview'),null);
      await click('核对所选');
      await page.waitForSelector('.notePanel .noteCard');
      await click('发送并预览');
      await page.waitForSelector(approve,{visible:true});
      assert.equal(await page.$$eval('.notePanel .designGallery img',rows=>rows.filter(img=>img.naturalWidth&&img.clientHeight).length),2);
      assert.ok(await page.$eval('.notePanel',node=>node.scrollWidth<=node.clientWidth));
      await page.click('.notePanel .designDecline');
      await page.waitForSelector(approve,{visible:true});
      assert.equal((await page.$$('.notePanel .designReview')).length,2);
      assert.equal((await page.$$('.notePanel .designActions')).length,1);
      await page.click(approve);
      const status=label=>page.waitForFunction(label=>document.querySelector('.noteList article:last-child')?.innerText.includes(label),{},label);
      await status('待确认');
      assert.deepEqual(await page.evaluate(()=>window.noteJob.answers),[false,true]);
      assert.equal(await page.$('.notePanel .designActions'),null);
      const sent=await page.evaluate(()=>window.sentNote);
      assert.equal(sent.agent,'fixture');
      assert.equal(sent.agentIdentity,'notes-test');
      assert.deepEqual(sent.scope,{kind:'range',from:0,to:90,targets:['scene:title']});
      assert.deepEqual(JSON.parse(sent.prompt).map(n=>n.number),[4,5]);
      await click('整批应用');
      await status('已应用');
      await page.waitForFunction(()=>document.querySelector('.noteBindingHint')?.textContent.includes('#1'));
      assert.equal(await page.$eval('.noteList article:first-child input',n=>n.disabled),true);
      await page.click('#undo');
      await status('待处理');
      await page.click('#redo');
      await status('已应用');
      assert.equal(await page.evaluate(()=>window.noteBackup),true);
      assert.equal(await page.$$eval('.noteList article',rows=>rows.filter(n=>n.innerText.includes('已应用')).length),2);
      await page.click('#save');
      await page.waitForFunction(()=>window.savedOk);
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      await page.keyboard.press('m');
      await status('已应用');
      assert.equal(data().filter(n=>!n.result).length,3);
      for(let i=1;i<=3;i++){
        await page.evaluate(i=>Array.from(document.querySelectorAll('.noteList article:nth-child('+i+') button')).find(b=>b.textContent==='编辑').click(),i);
        assert.equal(await page.$eval('.noteForm textarea',n=>n.value),data()[i-1].message);
        await click('取消');
      }
      await page.click('#markNote');
      await page.mouse.click(x(15),track.y+6);
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),15);
      const hit=await page.$eval('[data-hit="scene:title"]',n=>n.getBoundingClientRect().toJSON());
      // The title box includes transparent side margins. Drag over its text,
      // so alpha-aware hit testing does not pass through to the backdrop.
      const cx=hit.x+hit.width/2,cy=hit.y+hit.height/2;
      await drag(cx,cy,cx+20,cy+8);
      assert.equal(await page.evaluate(()=>window.vidbricks.selection()[0]),'scene:title');
      assert.equal(await page.$eval('#undo',n=>n.disabled),false);
      const chord=async key=>{await page.keyboard.down(key);await page.keyboard.press('z');await page.keyboard.up(key);};
      await chord('Meta');
      assert.equal(await page.$eval('#undo',n=>n.disabled),true);
      await page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('[data-key-action=toggle]').click());
      const tick=await page.evaluate(()=>{
        const n=document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .tick');
        n.scrollIntoView({block:'center'});return n.getBoundingClientRect().toJSON();
      });
      await drag(tick.x+4,tick.y+4,tick.x+32,tick.y+4);
      assert.notEqual(await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .tick').getBoundingClientRect().x),tick.x);
      await chord('Control');
      for(const [i,value] of [undefined,'scene:title',''].entries()){
        await page.reload();
        await page.waitForFunction(()=>window.vidbricks);
        await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .name').click());
        await page.evaluate(()=>document.activeElement.blur());
        await page.keyboard.press('m');
        await page.waitForSelector('.notePlane',{visible:true});
        const hit=await page.$eval('[data-hit="scene:title"]',n=>n.getBoundingClientRect().toJSON());
        await page.mouse.click(hit.x+hit.width/2,hit.y+hit.height/2);
        const selector='[data-field=noteTarget]';
        const info=()=>page.$eval(selector,n=>[n.value,...Array.from(n.options,o=>o.value)]);
        assert.equal((await info())[0],'scene:title');
        assert.ok((await info()).includes('scene:backdrop'));
        assert.ok(await page.$('[data-hit="scene:title"].related'));
        if(value!==undefined)await page.select(selector,value);
        await save('标题改成夏日特惠',data().length+1);
        await page.click('.noteList article:last-child input');
        await click('核对所选');
        await page.waitForFunction(()=>/请指定|发送并预览/.test(document.querySelector('.notePanel').innerText));
        if(value===''){
          await page.click('.noteList article:nth-last-child(2) input');
          await click('核对所选');
          await page.waitForFunction(()=>document.querySelector('.notePanel').innerText.includes('排除 #'));
          assert.equal(await page.evaluate(()=>window.noteCalls??0),0);
          assert.equal(await page.$('.notePanel .noteCard'),null);
        }
        assert.deepEqual(data().at(-1).targets,value===''?[]:['scene:title']);
        assert.equal(!!await page.$('.notePanel .noteCard'),value!=='');
        await page.evaluate(()=>Array.from(document.querySelectorAll('.noteList article:last-child button')).find(b=>b.textContent==='编辑').click());
        assert.equal((await info())[0],value??'scene:title');
        assert.ok((await info()).slice(1).includes('scene:title'));
        await click('取消');
        await page.keyboard.press('Escape');

      }
      const saved=data().at(-1);
      await page.reload();await page.waitForFunction(()=>window.vidbricks);
      await page.keyboard.press('m');
      const reopen=()=>page.evaluate(()=>Array.from(document.querySelectorAll('.noteList article:last-child button')).find(b=>b.textContent==='编辑').click());
      await page.waitForSelector('.noteList article:last-child button');
      await reopen();
      await click('重新点选或框选');
      const titleBox=await page.$eval('[data-hit="scene:title"]',n=>n.getBoundingClientRect().toJSON());
      await page.mouse.click(titleBox.x+85,titleBox.y+15);
      await click('取消');
      assert.deepEqual(data().at(-1),saved);
      await reopen();
      await page.select('[data-field=noteTarget]','scene:title');
      await click('保存批注');
      await page.waitForSelector('.noteForm textarea',{hidden:true});
      const updated=data().at(-1);
      assert.deepEqual(updated.targets,['scene:title']);
      for(const k of ['number','id','created','message','box','from','to','limit'])assert.deepEqual(updated[k],saved[k]);
      await reopen();
      assert.deepEqual(await page.$$eval('[data-field=noteExact] option',nodes=>nodes.map(n=>n.value)),['','radius','density']);
      await page.select('[data-field=noteExact]','radius');
      await page.$eval('[data-field=noteAmount]',n=>n.value='301');
      await click('保存批注');
      assert.deepEqual(data().at(-1),updated);
      await page.$eval('[data-field=noteAmount]',n=>n.value='150');
      await click('保存批注');
      await page.waitForSelector('.noteForm textarea',{hidden:true});
      assert.equal(data().at(-1).message,'150%');
      await page.click('.noteList article:last-child input');
      await click('核对所选');
      await page.waitForSelector('.noteCard');
      await click('本地预览');
      await page.waitForFunction(()=>document.querySelector('.notePanel').innerText.includes('整批应用'));
      await click('查看试改前');
      const blocked=()=>page.evaluate(()=>[...document.querySelectorAll('.notePanel button')].find(b=>b.textContent==='整批应用').disabled);
      assert.equal(await blocked(),true);
      assert.equal(await page.$eval('#viewport',n=>n.classList.contains('proposal')),false);
      await click('查看试改后');
      assert.equal(await blocked(),false);
      assert.equal(await page.$eval('#viewport',n=>n.classList.contains('proposal')),true);
      assert.equal(await page.evaluate(()=>window.noteCalls??0),0);
      await click('放弃预览');
      await page.setViewport({width:720,height:800,deviceScaleFactor:2});
      await page.evaluate(()=>{sessionStorage.setItem('vidbricks.language.editor','en');});
      await page.reload();
      await page.waitForFunction(()=>window.vidbricks);
      await page.keyboard.press('m');
      await page.waitForSelector('.notePanel',{visible:true});
      assert.match(await page.$eval('.notePanel',n=>n.innerText),/Local notes/);
      assert.ok(await page.$eval('.notePanel',n=>n.scrollWidth<=n.clientWidth));
      assert.deepEqual(errors,[]);
      console.log('PASS notes: box, pan, point, ruler and navigation');
    }catch(e){
      console.error(errors,await page.$eval('.notePanel',p=>p.innerText));
      throw e;
    }
  });
}finally{try{await editor?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
