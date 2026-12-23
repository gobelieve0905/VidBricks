import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {templates} from '../src/effects.mjs';
import {readJson,saveJson} from '../../src/files.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-detail-ui-'));
let editor;
try{
  const directory=path.join(root,'project');
  fs.cpSync(new URL('../../starter/',import.meta.url),directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  const plan=path.join(directory,'vidbricks-project.json');
  const manifest=readJson(plan),scene=manifest.compositions[0];
  const title=scene.objects.find(n=>n.id==='scene:title');
  title.effects=['glow','steam','burst'].map(type=>templates.find(n=>n.type===type));
  scene.objects.push({...title,id:'title-copy',pivot:[200,270]});
  saveJson(plan,manifest);
  editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1450,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.evaluateOnNewDocument(()=>{
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.origin!==location.origin||(u.pathname==='/ai'&&JSON.parse(options.body).action!=='checkpoint'))throw Error('禁止外部或模型访问');
        return send(url,options);
      };
    });
    const select=()=>page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .name').click());
    const field=(key,value,action)=>page.evaluate((key,value,action)=>{
      const control=document.querySelector('#panel').shadowRoot.querySelector('[data-field='+key+']');
      if(!action)return +control.value;
      control.value=value;
      let button=control.closest('label').nextElementSibling;
      while(button&&button.textContent!==action)button=button.nextElementSibling;
      button.click();
    },key,value,action);
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await select();
    await field('radius',170,'应用');
    assert.equal(await field('radius'),170);
    await field('radius',0,'重置');
    assert.equal(await field('radius'),100);
    await page.evaluate(()=>window.vidbricks.seek(30));
    await field('density',50,'添加关键帧');
    await page.evaluate(()=>window.vidbricks.seek(60));
    await field('density',150,'更新关键帧');
    await page.evaluate(()=>window.vidbricks.seek(45));
    assert.equal(await field('density'),100);
    await page.evaluate(()=>{
      const group=document.querySelector('#panel').shadowRoot.querySelector('[data-controls=members]');
      group.querySelector('summary').click();
      if(!group.open)throw Error('成员控制未展开');
    });
    await field('splitX',45,'拆出成员');
    const member=()=>document.querySelector('#panel').shadowRoot.querySelector('[data-field=starX]');
    await page.waitForFunction(()=>!!document.querySelector('#panel').shadowRoot.querySelector('[data-field=starX]'));
    assert.equal(await field('starX'),45);
    await page.click('#undo');
    assert.equal(await page.evaluate(member),null);
    await page.click('#redo');
    assert.equal(await field('starX'),45);
    await page.click('#save');
    await page.waitForFunction(()=>!document.querySelector('#undo').disabled&&document.querySelector('#save').disabled);
    const {edits}=readJson(path.join(directory,'vidbricks-refine.json')).layers[scene.id];
    assert.ok(!edits['title-copy']);
    assert.equal(edits[title.id].effects[1].detail.keys.length,2);
    await page.reload();
    await page.waitForFunction(()=>window.vidbricks);
    await select();
    await page.evaluate(()=>window.vidbricks.seek(60));
    assert.equal(await field('density'),150);
    assert.equal(await field('starX'),45);
    assert.deepEqual(errors,[]);
    console.log('PASS detail controls, reset, keys, sibling, reopen');
  });
}finally{try{await editor?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
