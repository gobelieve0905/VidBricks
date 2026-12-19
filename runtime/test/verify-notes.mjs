import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {notes} from '../notes.mjs';


const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-note-ui-'));
let editor;
try{
  const directory=path.join(root,'project');
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true});
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1450,height:900}}},async({page})=>{
    const errors=[];
    page.on('dialog',d=>d.accept());
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.evaluateOnNewDocument(()=>{
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.pathname==='/ai'){
          const body=JSON.parse(options.body);
          if(!body.privateNotes||body.action!=='refine'||body.attachment||body.prompt.includes('框选'))throw Error('批注发送内容不符');
          const next=body.doc;next.values.content={'scene:title':{text:'新标题'}};
          return Promise.resolve(Response.json({next}));
        }
        if(u.origin!==location.origin)throw Error('禁止外部或模型访问');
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
      await page.click('#markNote');
      await click('从选区新建');
      await save('更改标题',4);
      await page.click('.noteList article:last-child input');
      await click('核对所选');
      await page.waitForSelector('.notePanel pre');
      await click('发送并预览');
      const status=label=>page.waitForFunction(label=>document.querySelector('.noteList article:last-child').innerText.includes(label),{},label);
      await status('待确认');
      await click('整批应用');
      await status('已应用');
      await page.click('#undo');
      await status('待处理');
      await page.click('#redo');
      await status('已应用');
      await page.click('#undo');
      await status('待处理');
      await page.click('#markNote');
      await page.mouse.click(x(15),track.y+6);
      assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),15);
      const hit=await page.$eval('[data-hit="scene:title"]',n=>n.getBoundingClientRect().toJSON());
      await drag(hit.x+60,hit.y+12,hit.x+80,hit.y+20);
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
