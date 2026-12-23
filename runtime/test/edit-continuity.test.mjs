import './offline-environment.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {fixture} from './creation-case.mjs';
import {startEditor} from '../editor.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {saveJson} from '../../src/files.mjs';

test('编辑器跨段选中，单选、解除、撤销、重做和重新关联',async t=>{
  for(const kind of ['rectangle','text']){
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-edit-group-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const {id,doc,settings}=fixture(root,false);
    doc.manifest.compositions[0].objects=[];
    doc.manifest.compositions[0].timing.events=[];
    saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
    const draft=await createAgentDraft({root,id,doc,settings,prompt:'展示两个阶段',autoSound:false,signal:t.signal});
    try{
      const objects=['first','second'].map((id,i)=>({id,kind,editGroup:'unit',from:i*45,to:(i+1)*45,
        pivot:[320,180],size:[160,100],...kind==='text'?{text:'Title'}:{}}));
      await draft.execute('video_write',{path:'scene.json',content:JSON.stringify({objects})});
      const {next}=draft.snapshot();
      saveJson(path.join(root,'vidbricks-project.json'),next.manifest);
      saveJson(path.join(root,'vidbricks-refine.json'),next.values);
    }finally{draft.close();}
    const server=await startEditor({directory:root});
    try{
      await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
        const errors=[];
        page.on('pageerror',err=>errors.push(err.message));
        page.setDefaultTimeout(6000);
        await page.goto(server.url);
        await page.waitForFunction(()=>window.vidbricks&&document.body.dataset.frame!==undefined);
        const select=(id,shiftKey=false)=>page.evaluate((id,shiftKey)=>{
          const tree=document.querySelector('#agent-layers').shadowRoot;
          tree.querySelector('.row[data-id="'+id+'"] .name').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey}));
        },id,shiftKey);
        const menu=(id,text)=>page.evaluate((id,text)=>{
          const tree=document.querySelector('#agent-layers').shadowRoot;
          tree.querySelector('.row[data-id="'+id+'"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
          const command=[...tree.querySelectorAll('.layerMenu button')].find(b=>b.textContent===text);
          if(!command)throw Error('缺少菜单 '+text);
          command.click();
        },id,text);
        const selection=()=>page.evaluate(()=>window.vidbricks.selection().sort());
        const pick=async id=>{
          const hit='#hits [data-hit="'+id+'"]:not(.outline)';
          await page.waitForSelector(hit);
          // Text can have transparent gaps inside the hit rectangle.
          const box=await (await page.$(hit)).boundingBox();
          for(const y of [.5,.3,.7])for(const x of [.5,.35,.65,.2,.8]){
            const at=[box.x+box.width*x,box.y+box.height*y];
            await page.mouse.click(...at);
            if((await selection()).includes(id))return at;
          }
          assert.fail('未命中可见图层 '+id);
        };
        await page.evaluate(()=>window.vidbricks.seek(16));
        const [x,y]=await pick('first');
        assert.deepEqual(await selection(),['first','second']);
        await page.mouse.move(x,y);
        await page.mouse.down();
        await page.mouse.move(x+42,y+18,{steps:4});
        await page.mouse.up();
        await page.evaluate(()=>window.vidbricks.seek(57));
        const shifted=await page.$eval('#hits [data-hit="second"]:not(.outline)',n=>n.getBoundingClientRect().x);
        await page.click('#undo');
        await page.waitForFunction(old=>document.querySelector('#hits [data-hit="second"]:not(.outline)')?.getBoundingClientRect().x<old-10,{},shifted);
        await page.evaluate(()=>window.vidbricks.seek(16));
        await select('second');
        assert.deepEqual(await selection(),['second']);
        await menu('second','解除所选关联');
        await pick('first');
        assert.deepEqual(await selection(),['first']);
        await page.click('#undo');
        await select('second');await pick('first');
        assert.deepEqual(await selection(),['first','second']);
        await page.click('#redo');
        await select('second');await pick('first');
        assert.deepEqual(await selection(),['first']);
        await select('second',true);await menu('first','关联所选图层');
        await select('first');
        await page.evaluate(()=>window.vidbricks.seek(57));
        await pick('second');
        assert.deepEqual(await selection(),['first','second']);
        assert.deepEqual(errors,[]);
      });
    }finally{await server.close();}
  }
});
