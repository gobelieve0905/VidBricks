import './offline-environment.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {fixture} from './creation-case.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {replaceMedia} from '../src/editor/library-model.mjs';
import {sourceOffsetLimit} from '../src/contract.mjs';
import {rangeValues} from '../src/guard.mjs';

test('独占会话，旧凭据失效，输入中的文字刷新可恢复且一次撤销',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-one-editor-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fixture(directory,false);
  const server=await startEditor({directory});
  t.after(()=>server.close());
  await assert.rejects(startEditor({directory}),/已打开/);
  const first=await fetch(server.url+'/editor-session');
  const key=first.headers.get('x-editor-session');
  assert(key);
  assert.equal((await fetch(server.url+'/editor-session')).status,409);
  await first.body.cancel();
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1380,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(12000);
    await page.goto(server.url);
    const ready=()=>page.waitForFunction(()=>window.vidbricks);
    await ready();
    assert.equal(await (await fetch(server.url+'/editor-status')).text(),'busy');
    const old=await fetch(server.url+'/save',{method:'POST',headers:{origin:server.url,'x-editor-session':key,'content-type':'application/json'},body:'{}'});
    assert.equal(old.status,409);
    await page.$eval('#insertText',n=>n.click());
    await page.click('#save');
    await page.waitForFunction(()=>document.getElementById('status').textContent==='已保存');
    const field=()=>page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('textarea[data-field=text]')?.value);
    const before=await field();
    assert(before);
    await page.evaluate(()=>{
      const field=document.querySelector('#panel').shadowRoot.querySelector('textarea[data-field=text]');
      field.focus();field.value='冬季影展';field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    assert.equal(await page.$eval('#save',n=>n.disabled),false);
    page.on('dialog',d=>d.accept());
    await page.reload();await ready();
    assert.equal(await field(),'冬季影展');
    await page.click('#undo');
    assert.equal(await field(),before);
    await page.click('#redo');
    assert.equal(await field(),'冬季影展');
    await page.click('#export');
    assert.equal(await page.$eval('#exportSource',n=>n.value),'save');
    await page.select('#format','png');await page.click('#render');
    await page.waitForFunction(()=>document.querySelector('#export').dataset.task==='done');
    assert(fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8').includes('冬季影展'));
    assert.deepEqual(errors,[]);
  });
});
test('音源时长按实例、区间和方向生效，拒绝越界起点',()=>{
  for(const [duration,seconds] of [[6,.75],[.75,6]]){
    const track={component:'Music',name:'voice',id:'a',audio:true,pivot:[0,0],from:0,to:90,mediaDuration:duration,
      props:{trimBefore:0,volume:61},content:{asset:{kind:'audio',default:'old.wav',options:[{path:'old.wav',name:'old'}]}}};
    const scene={id:'sample',duration:90,fps:30,layerVersion:1,objects:[track,{...track,id:'b'}]};
    const current={manifest:{compositions:[scene]},values:{}};
    const replace=scope=>replaceMedia({current,bound:{graph:layerGraph(scene,{}),describe:()=>({controls:[{key:'asset'}]})}},
      scene,['a'],{path:'new.wav',kind:'audio',duration:seconds},null,scope);
    for(const scope of [null,{kind:'range',from:8,to:25}]){
      const {manifest,values}=JSON.parse(JSON.stringify(replace(scope)));
      const next=manifest.compositions[0];
      for(const f of [0,8,24,25]){
        const rows=layerGraph(next,rangeValues(next,values,f)).nodes;
        assert.equal(rows.get('b').mediaDuration,duration);
        assert.equal(rows.get('a').props.volume,61);
        assert.equal(sourceOffsetLimit(rows.get('a'),30),Math.ceil((!scope||f>=8&&f<25?seconds:duration)*30)-1);
      }
    }
    track.props.trimBefore=30;
    if(seconds<1)assert.throws(()=>replace(null),/起播位置/);
  }
});
