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
    const select=()=>page.$eval('[data-hit="scene:title"]',n=>n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true})));
    await select();await click('.resourceMenu','导出选区为组件…');await click('#resourceExport','完成');
    await page.click('[data-filter=effects]');
    await page.click('[data-portable=effect]');
    await click('#resourceEffect','导出');await click('#resourceExport','完成');
    const dir=path.join(directory,'Exports');
    for(const name of fs.readdirSync(dir))fs.copyFileSync(path.join(dir,name),path.join(tmp,name));
  });
  fs.rmSync(path.join(tmp,'A'),{recursive:true});
  const packages=fs.readdirSync(tmp).filter(name=>name.includes('.vb')).map(name=>path.join(tmp,name));
  assert.equal(packages.length,2);
  await run('B',async({directory,page,click})=>{
    await page.click('[data-filter=effects]');await click('#effectPresets','导入 / 导出');
    const chooser=page.waitForFileChooser();
    await click('#resourceHub','导入资源包');
    await (await chooser).accept(packages);
    for(let i=0;i<2;i++){
      await click('#resourceImport','导入当前工程');
      await page.waitForFunction(n=>document.querySelector('#resourceImport header strong')?.textContent!==n,{},path.basename(packages[i]));
    }
    await click('#resourceHub','插入');
    await click('#reviewDrawing','信任并插入');
    await page.waitForSelector('#resourceHub',{hidden:true});
    await page.click('[data-filter=effects]');await page.click('[data-portable=effect]');
    await click('#resourceEffect','应用');
    await page.click('#save');
    await page.waitForFunction(()=>!document.querySelector('#undo').disabled&&document.querySelector('#save').disabled);
    for(const file of packages)fs.unlinkSync(file);
    await page.waitForFunction(()=>!document.querySelector('#notice').textContent);
    await page.reload();await page.waitForSelector('[data-filter=components]');
    await page.click('[data-filter=components]');await page.waitForSelector('[data-portable=part]');
    const plan=JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json')));
    assert.equal(plan.resources.portable.length,2);
    assert.ok(plan.art&&fs.existsSync(path.join(directory,plan.art)));
    await page.waitForSelector('iframe[title="VidBricks TSX"]');
    const preview=await page.$('iframe[title="VidBricks TSX"]');
    await (await preview.contentFrame()).waitForSelector('[data-layer]');
    assert.match(fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8'),/vb-bounce/);
  });
  assert.deepEqual(errors,[]);
  console.log('跨工程导入、效果应用、删除来源、保存与重开通过');
}finally{
  await browser.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
