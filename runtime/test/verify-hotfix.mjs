import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from '../../test/hotfix-fixture.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {startEditor} from '../editor.mjs';
import {root} from '../build.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-hotfix-browser-'));
const directory=path.join(home,'project');
const {store,signed}=fixture(home);
const read=name=>fs.readFileSync(path.join(root,'src/editor',name),'utf8');
let server;
try {
  for(const name of ['remotion-agent-project.json','remotion-agent-refine.json','public'])
    fs.cpSync(path.join(root,name),path.join(directory,name),{recursive:true});
  server=await startEditor({directory,hotfixes:store});
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1440,height:940}}},async({page})=>{
    page.setDefaultTimeout(12000);
    const ready=n=>page.waitForFunction(n=>window.vidbricks&&document.documentElement.dataset.hotfix===String(n)
      &&document.body.dataset.frame!==undefined,{},n);
    await page.goto(server.url);
    await ready(0);
    await page.evaluate(()=>window.vidbricks.seek(12));
    await page.evaluate(()=>document.getElementById('insertText').click());
    await page.waitForSelector('#status.dirty');
    const selection=await page.evaluate(()=>window.vidbricks.selection());
    assert(selection.length);
    const files={'ui.mjs':read('ui.mjs')+'\ndocument.documentElement.dataset.probe="ok";',
      'editor.css':read('editor.css')+'\n:root{--hotfix-check: passed}'};
    await store.install(signed(1,files));
    await new Promise(resolve=>setTimeout(resolve,1700));
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.hotfix),'0');
    await page.evaluate(()=>document.getElementById('save').click());
    await ready(1);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.probe),'ok');
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--hotfix-check').trim()),'passed');
    assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),12);
    assert.deepEqual(await page.evaluate(()=>window.vidbricks.selection()),selection);
    assert.equal(await page.evaluate(()=>document.getElementById('undo').disabled),false);
    const saved=fs.readFileSync(path.join(directory,'remotion-agent-project.json'));
    await store.install(signed(2,{'index.mjs':'sessionStorage.removeItem("vidbricks.session"); throw Error("test boot failure")'}));
    await page.waitForFunction(async()=> (await (await fetch('/version')).json()).hotfix===1,{timeout:10000});
    await ready(1);
    assert.equal(store.status().highest,2);
    assert.equal(store.status().sequence,1);
    assert.equal(await page.evaluate(()=>window.vidbricks.playback().frame),12);
    await page.evaluate(()=>document.getElementById('export').click());
    await page.waitForSelector('#delivery[open]');
    store.rollback(1);
    await new Promise(resolve=>setTimeout(resolve,1700));
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.hotfix),'1');
    await page.evaluate(()=>document.getElementById('delivery').close());
    await ready(0);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.probe),undefined);
    await page.evaluate(()=>{
      const layers=document.getElementById('agent-layers').shadowRoot;
      layers.querySelector('[data-command="搜索图层"]').click();
      layers.activeElement.value='still typing';
    });
    await store.install(signed(3,files));
    await new Promise(resolve=>setTimeout(resolve,1600));
    assert.equal(await page.evaluate(()=>document.getElementById('agent-layers').shadowRoot.activeElement?.value),'still typing');
    await page.evaluate(()=>{
      const layers=document.getElementById('agent-layers').shadowRoot;
      layers.activeElement.blur();
      for(const pointerId of [1,2])window.dispatchEvent(new PointerEvent('pointerdown',{pointerId}));
      window.dispatchEvent(new PointerEvent('pointerup',{pointerId:1}));
    });
    await new Promise(resolve=>setTimeout(resolve,1600));
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.hotfix),'0');
    await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:2})));
    await ready(3);
    await store.install(signed(4,{'ui.mjs':read('ui.mjs')+
      '\nif(!sessionStorage.getItem("retry.probe")){sessionStorage.setItem("retry.probe","yes");throw Error("transient failure")}'}));
    await ready(4);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('retry.probe')),'yes');
    assert.equal(store.status().sequence,4);
    assert.deepEqual(fs.readFileSync(path.join(directory,'remotion-agent-project.json')),saved);
    const nodePatch=n=>signed(n,{'node/translation.mjs':'export async function translate(){return {count:'+n+'}}'},
      {format:'vidbricks-hotfix-v2'});
    await store.install(nodePatch(5));
    await ready(0);
    await page.evaluate(()=>window.nodeOnlyProbe=true);
    await store.install(nodePatch(6));
    await new Promise(resolve=>setTimeout(resolve,1700));
    assert.equal(await page.evaluate(()=>window.nodeOnlyProbe),true);
    assert.deepEqual(fs.readFileSync(path.join(directory,'remotion-agent-project.json')),saved);
    console.log('PASS editor hotfix: Node-only update without reload, draft, save, JS/CSS, frame, selection, history, startup rollback, open dialog, restore, nested input, multiple pointers, transient startup retry');
  });
}finally{
  await server?.close();
  fs.rmSync(home,{recursive:true,force:true});
}
