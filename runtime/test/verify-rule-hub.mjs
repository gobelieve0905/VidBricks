import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {fixture} from './creation-case.mjs';
import {levels} from './rule-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {saveJson} from '../../src/files.mjs';

const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-rule-hub-'));
let editor;
try{
  process.env.VIDBRICKS_HOME=path.join(out,'home');
  const {startEditor}=await import('../editor.mjs');
  const directory=path.join(out,'project'),body=fixture(directory,false);
  const p=levels(),s=p.playback.segments[1];
  s.params={wait:8};s.rules[0].when=['gt','elapsed','wait'];
  const scene=compileScene(p,{...body,brief:'',files:body.media}).scene;
  const doc=replaceScene(body.doc,body.id,scene);
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),doc.values);
  editor=await startEditor({directory});
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:940}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.evaluateOnNewDocument(()=>{
      const local=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const path=new URL(url,location.href);
        if(path.origin!==location.origin||path.pathname.startsWith('/ai')){
          if(path.pathname==='/ai'&&JSON.parse(options.body).action==='agents')return Promise.resolve(Response.json({agents:[],apps:[]}));
          if(path.pathname==='/ai'&&JSON.parse(options.body).action==='models')return Promise.resolve(Response.json({models:[]}));
          throw Error('离线验证不允许模型或外部请求');
        }
        return local(url,options);
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#hubShortcut'));
    await page.click('#hubShortcut');
    const select='#resourceHub [data-field=moduleSource]';
    await page.waitForSelector(select,{visible:true});
    assert.equal(await page.$eval(select,n=>n.value),'current');
    await page.select(select,'source');
    assert.equal(await page.$eval(select,n=>n.value),'source');
    await page.select(select,'current');
    const click=(scope,label)=>page.evaluate((scope,label)=>{
      const btn=[...document.querySelectorAll(scope+' button')].find(n=>n.textContent===label);
      if(!btn)throw Error('找不到 '+label);
      btn.click();
    },scope,label);
    await click('#resourceHub','提取完整玩法');
    await click('#resourceHub','预览与测试');
    await page.waitForSelector('#logicPreview canvas',{visible:true});
    const set=async(key,value)=>page.$eval('#logicPreview [data-field="'+key+'"]',(n,v)=>{
      n.value=v;n.dispatchEvent(new Event('change'));
    },value);
    await set('wait','50');
    await click('#logicPreview','另存版本');
    await page.waitForFunction(()=>document.querySelector('#logicPreview .warning')?.textContent.includes('基准'));
    await set('wait','10');
    const diff=await page.$eval('.moduleChanges',n=>n.textContent);
    assert.match(diff,/wait  8 → 10/);
    assert.match(diff,/l2-join @ 39/);
    assert.match(diff,/l2-join @ 41/);
    await set('expected-l2-join','41');
    await click('#logicPreview','另存版本');
    await page.waitForFunction(()=>!document.querySelector('#logicPreview')&&document.querySelector('#resourceHub').textContent.includes('v1.0.1'));
    assert.deepEqual(errors,[]);
  });
}finally{
  try{await editor?.close();}finally{fs.rmSync(out,{recursive:true,force:true});}
}
