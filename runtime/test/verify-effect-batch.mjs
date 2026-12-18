// Run against a separate Chromium Headless Shell. Both projects are disposable.
import {launch} from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executablePath=process.env.VIDBRICKS_TEST_SHELL;
assert.match(path.basename(executablePath??''),/^chrome-headless-shell(?:\.exe)?$/);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-exchange-'));
process.env.VIDBRICKS_HOME=path.join(tmp,'home');
const {startEditor}=await import('../editor.mjs');
const browser=await launch({executablePath,headless:'shell'});
const errors=[];
async function run(key,fn){
  const directory=path.join(tmp,key);
  fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
  const config=path.join(directory,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(config));
  if(key==='A'){
    const title=manifest.compositions[0].objects.find(n=>n.id==='scene:title');
    title.component='Ribbon';title.props={radius:15};
  }else{
    delete manifest.art;delete manifest.components;delete manifest.componentVersions.Ribbon;
    fs.rmSync(path.join(directory,'src'),{recursive:true});
  }
  fs.writeFileSync(config,JSON.stringify(manifest));
  if(key==='A'){
    for(const n of manifest.compositions[0].objects.filter(n=>['scene:title','scene:artwork'].includes(n.id)))n.effects=[(await import('../src/effects.mjs')).templates[1]];
    fs.writeFileSync(config,JSON.stringify(manifest));
  }
  const editor=await startEditor({directory});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  const click=async(scope,label)=>{
    await page.waitForFunction((scope,label)=>[...document.querySelectorAll(scope+' button')].some(n=>n.textContent===label),{},scope,label);
    await page.evaluate((scope,label)=>[...document.querySelectorAll(scope+' button')].find(n=>n.textContent===label).click(),scope,label);
  };
  try{
    await page.setViewport({width:1440,height:960});
    await page.goto(editor.url);
    await page.waitForSelector('[data-hit="scene:title"]');
    await fn({directory,page,click});
  }finally{await page.close();await editor.close();}
}
try{
  await run('A',async({directory,page,click})=>{
    await page.click('[data-filter=effects]');
    await click('#effectPresets','导入 / 导出');
    await click('#resourceHub','共享参数与批量替换');
    await click('#effectBatch','应用更改');
    await page.waitForSelector('#effectBatch',{hidden:true});
    await click('#resourceHub','共享参数与批量替换');
    await page.select('#effectBatch [data-field=mode]','replace');
    await click('#effectBatch','应用更改');
    await page.waitForSelector('#effectBatch',{hidden:true});
    await click('#resourceHub','完成');
    await page.click('#undo');
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#save').disabled);
    await new Promise(r=>setTimeout(r,400));
    const values=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-refine.json')));
    const fx=Object.values(values.layers.LayeredScene.edits).map(e=>e.effects[0]);
    assert.equal(fx.length,2);assert.equal(fx[0].type,'glow');assert.ok(fx[0].shared.duration);assert.equal(fx[0].shared.duration,fx[1].shared.duration);
    assert.deepEqual(errors,[]);console.log('batch ok');
  });
}finally{
  await browser.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
