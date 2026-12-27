// Exercise the editor and the export renderer using an isolated, blank project.
import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {withPage} from '../../scripts/render/browser.mjs';
import {startEditor} from '../editor.mjs';
import {fixture} from './creation-case.mjs';
import {readJson,saveJson} from '../../src/files.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-size-'));
process.env.VIDBRICKS_HOME=home;
const folder=path.join(home,'blank'),file=path.join(folder,'vidbricks-project.json');
const {doc}=fixture(folder,false);
const scene=doc.manifest.compositions[0],original=scene.objects;
scene.objects=[];
saveJson(file,doc.manifest);
let server;
try{
  server=await startEditor({directory:folder,executable:path.join(home,'offline.mjs'),hotfixes:{current:()=>undefined}});
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(18000);
    const load=async()=>{
      await page.goto(server.url);
      await page.waitForFunction(()=>window.vidbricks&&document.querySelector('#panel')?.shadowRoot.querySelector('#resizeCanvas'));
    };
    const open=async()=>{
      await page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('#resizeCanvas').click());
      await page.waitForSelector('#canvasSize[open]');
    };
    const dims=()=>page.evaluate(()=>{
      const s=window.vidbricks.composition(),node=document.querySelector('#surface');
      return [s.width,s.height,node.offsetWidth,node.offsetHeight];
    });
    const set=(w,h)=>page.evaluate(([w,h])=>{
      for(const [n,v] of [['canvasWidth',w],['canvasHeight',h]]){
        const input=document.querySelector('[data-field='+n+']');
        input.value=v;input.dispatchEvent(new Event('input',{bubbles:true}));
      }
    },[w,h]);
    try{
      await load();
      await page.focus('#currentFrame');
      await checkImeKeys(page,'#currentFrame');
      await page.keyboard.press('Enter');
      assert.equal(await page.$eval('#currentFrame',n=>n.matches(':focus')),false);
      assert.deepEqual(await dims(),[640,360,640,360]);
      await page.select('#zoom','100');
      const gesture=await page.$eval('#surface',surface=>{
        const before=surface.getBoundingClientRect(),clientX=Math.round(before.x+160),clientY=Math.round(before.y+90);
        const wheel=metaKey=>surface.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,metaKey,
          clientX,clientY,deltaY:-1,deltaMode:1}));
        const scroll=wheel(false),zoom=wheel(true),after=surface.getBoundingClientRect();
        return {scroll,zoom,increased:after.width>before.width,
          x:after.x+after.width*.25-clientX,y:after.y+after.height*.25-clientY};
      });
      assert(gesture.scroll&&!gesture.zoom&&gesture.increased);
      assert(Math.abs(gesture.x)<1&&Math.abs(gesture.y)<1);
      await page.select('#zoom','fit');
      await open();
      await page.select('[data-field=canvasPreset]','1080x1920');
      if(process.argv[2])await page.screenshot({path:path.join(process.argv[2],'canvas.png')});
      await page.click('.canvasDimensions button');
      assert.equal(await page.$eval('[data-field=canvasWidth]',n=>n.value),'1920');
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!document.querySelector('#canvasSize'));
      assert.deepEqual(await dims(),[640,360,640,360]);
      await open();
      for(const pair of [[431,768],[0,900],[4098,640],[640,'']]){
        await set(...pair);
        await page.click('#applyCanvasSize');
        assert.match(await page.$eval('#canvasSize output',n=>n.textContent),/128/);
        assert.deepEqual(await dims(),[640,360,640,360]);
      }
      await set(432,768);
      await page.focus('[data-field=canvasHeight]');
      await checkImeKeys(page,'[data-field=canvasHeight]');
      assert.deepEqual(await dims(),[640,360,640,360]);
      await page.keyboard.press('Enter');
      assert.deepEqual(await dims(),[432,768,432,768]);
      assert.equal(readJson(file).compositions[0].width,640);
      if(process.argv[2])await page.screenshot({path:path.join(process.argv[2],'resized.png')});
      await page.click('#undo');
      assert.deepEqual(await dims(),[640,360,640,360]);
      await page.click('#redo');
      assert.deepEqual(await dims(),[432,768,432,768]);
      await page.click('#save');
      await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
      assert.deepEqual(readJson(file).compositions[0],{...scene,width:432,height:768});
      await page.reload();
      await page.waitForFunction(()=>window.vidbricks);
      assert.deepEqual(await dims(),[432,768,432,768]);
      await page.click('#export');
      await page.select('#format','png');
      await page.click('#render');
      await page.waitForFunction(()=>document.querySelector('#delivery output').textContent.includes('已保存至'));
      const exports=path.join(folder,'exports');
      const png=fs.readFileSync(path.join(exports,fs.readdirSync(exports).find(n=>n.endsWith('.png'))));
      assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[432,768]);
      scene.objects=original;
      saveJson(file,doc.manifest);
      await load();
      await open();
      await page.select('[data-field=canvasPreset]','1080x1920');
      await page.click('#applyCanvasSize');
      assert.deepEqual(await dims(),[1080,1920,1080,1920]);
      assert.deepEqual(await page.evaluate(()=>window.vidbricks.composition().objects),original);
      assert.deepEqual(errors,[]);
    }catch(error){
      console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-480)));
      throw error;
    }
  });
  console.log('PASS canvas size, presets, swap, cancel, validation, undo/redo, save/reopen, PNG dimensions and layer preservation');
}finally{
  try{await server?.close();}finally{fs.rmSync(home,{recursive:true,force:true});}
}
