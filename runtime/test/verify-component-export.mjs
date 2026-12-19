import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PNG} from 'pngjs';
import {startEditor} from '../editor.mjs';
import {hotfixStore} from '../hotfix.mjs';
import {withPage} from '../../scripts/render/browser.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-component-export-'));
const directory=path.join(home,'fixture');
fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
const plan=path.join(directory,'vidbricks-project.json'),refine=path.join(directory,'vidbricks-refine.json');
const manifest=JSON.parse(fs.readFileSync(plan));
const tile=manifest.compositions[0].objects.find(n=>n.id==='cards:b:tile');
Object.assign(tile,{from:21,to:33});
fs.writeFileSync(plan,JSON.stringify(manifest));
const original=()=>[plan,refine].map(p=>fs.readFileSync(p,'utf8'));
const before=original();
const editor=await startEditor({directory,hotfixes:hotfixStore({home})});
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:850}}},async({page})=>{
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>console.error(e.message));
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    await page.click('[data-filter=components]');
    const run=async format=>{
      await page.click('#components [data-component=Tile]',{button:'right'});
      await page.click('.resourceMenu:popover-open [data-export-media]');
      await page.waitForSelector('#delivery[open]');
      assert.equal(await page.$$eval('#mediaInstance option',items=>items.length),2);
      await page.select('#mediaInstance',tile.id);
      await page.select('#format',format);
      assert.equal(await page.$eval('#mediaFrame',n=>n.min),'21');
      await page.click('#render');
      await page.waitForFunction(()=>['done','failed'].includes(document.querySelector('#export').dataset.task),{timeout:60000});
      assert.equal(await page.$eval('#export',n=>n.dataset.task),'done',await page.$eval('#delivery output',n=>n.textContent));
      const dir=path.join(directory,'exports');
      const file=fs.readdirSync(dir).find(f=>f.endsWith('.'+format));
      return path.join(dir,file);
    };
    const image=PNG.sync.read(fs.readFileSync(await run('png')));
    assert.equal(image.data[3],0);
    let pixels=0;
    for(let i=3;i<image.data.length;i+=4)if(image.data[i]){
      assert((i>>2)%image.width>image.width/2,'unselected instance visible');
      pixels++;
    }
    assert(pixels>100);
    const video=await run('mp4');
    assert(fs.statSync(video).size>1000);
    const seconds=await page.evaluate(async data=>{
      const v=document.createElement('video');
      v.src='data:video/mp4;base64,'+data;
      await new Promise((ok,fail)=>{v.onloadedmetadata=ok;v.onerror=()=>fail(Error('Cannot read video duration'));});
      return v.duration;
    },fs.readFileSync(video,'base64'));
    assert(Math.abs(seconds-12/30)<.05,String(seconds));
    await page.click('#hits [data-hit="scene:title"]:not(.outline)',{button:'right'});
    await page.evaluate(()=>[...document.querySelectorAll('.resourceMenu:popover-open button')].find(n=>n.textContent==='导出图片或视频…').click());
    await page.waitForSelector('#delivery[open]');
    assert.equal(await page.$eval('#delivery .deliveryBody strong',n=>n.textContent),'展示台标题');
    await page.keyboard.press('Escape');
    await page.click('#export');
    assert.equal(await page.$eval('#deliveryTitle span',n=>n.textContent),'导出已保存版本');
    assert.deepEqual(original(),before);
    console.log('PASS transparent PNG, isolated instance, MP4 range, unchanged project');
  });
}finally{await editor.close();fs.rmSync(home,{recursive:true,force:true});}
