import assert from 'node:assert/strict';
import {checkImeKeys} from './ime-keys.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {withPage} from '../../scripts/render/browser.mjs';
import {macEncoder} from '../../scripts/render/encoder.mjs';
import {windowsEncoder} from '../../scripts/render/prepare.mjs';
import {startEditor} from '../editor.mjs';
import {fixture} from './creation-case.mjs';
import {readJson,saveJson} from '../../src/files.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-version-export-'));
process.env.VIDBRICKS_HOME=home;
const directory=path.join(home,'project'),file=path.join(directory,'vidbricks-project.json');
const {doc}=fixture(directory,false);
Object.assign(doc.manifest.compositions[0],{objects:[],timing:{duration:31,events:[]}});
saveJson(file,doc.manifest);
function verify(dest,width,fps,count){
  const raw=process.platform==='darwin'?execFileSync(macEncoder(),['--inspect',dest]):
    execFileSync(windowsEncoder().probe,['-v','error','-show_streams','-of','json',dest]);
  const {streams}=JSON.parse(raw);
  const video=streams.find(s=>s.codec_type==='video');
  const [n,d]=video.avg_frame_rate.split('/').map(Number);
  assert(Math.abs(n/d-fps)<0.001);
  assert.deepEqual([video.width,+video.nb_frames],[width,count]);
  for(const stream of streams)assert(Math.abs(+stream.duration-count/fps)<.001);
}
const editor=await startEditor({directory,executable:path.join(home,'offline.mjs'),hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1200,height:760}}},async({page})=>{
    page.setDefaultTimeout(18000);
    const errors=[];
    if(process.env.VB_TEST_PLATFORM)await page.evaluateOnNewDocument(platform=>{
      Object.defineProperty(navigator,'platform',{value:platform});
    },process.env.VB_TEST_PLATFORM);
    page.on('pageerror',e=>errors.push(e.message));
    await page.evaluateOnNewDocument(()=>{
      const send=window.fetch.bind(window);
      window.fetch=(url,options)=>{
        const u=new URL(url,location.href);
        if(u.origin!==location.origin||u.pathname==='/ai'&&!['versions','checkpoint'].includes(JSON.parse(options.body).action))
          throw Error('只允许本地版本操作');
        return send(url,options);
      };
    });
    await page.goto(editor.url);
    await page.waitForFunction(()=>window.vidbricks);
    const set=(selector,value)=>page.$eval(selector,(n,v)=>{
      n.value=v;n.dispatchEvent(new Event('input',{bubbles:true}));
    },value);
    const resize=async width=>{
      await page.evaluate(()=>document.querySelector('#panel').shadowRoot.querySelector('#resizeCanvas').click());
      await set('[data-field=canvasWidth]',width);
      await page.click('#applyCanvasSize');
      assert.equal(await page.evaluate(()=>window.vidbricks.composition().width),width);
    };
    const open=async()=>{
      await page.click('#export');
      await page.select('#exportSource','history');
      await page.waitForSelector('#exportName:enabled');
    };
    const save=async name=>{
      await set('#exportName',name);
      await page.focus('#exportName');
      await checkImeKeys(page,'#exportName');
      assert.equal(await page.$eval('#saveExportVersion',n=>n.disabled),false);
      await page.click('#saveExportVersion');
      await page.waitForSelector('.exportPoints input:checked');
    };
    await open();await save('A');
    await page.keyboard.press('Escape');
    await resize(320);
    await open();await save('B');
    await page.click('.exportPoints input:not(:checked)');
    await set('#exportFps',121);
    await page.click('#render');
    assert(await page.$('#delivery[open]'));
    await set('#exportFps',24);
    if(process.argv[2])await (await page.$('#delivery')).screenshot({path:path.join(process.argv[2],'versions.png')});
    await page.click('#render');
    await page.waitForSelector('#export[data-task=batch]');
    await page.click('#export');
    await page.click('#pauseBatch');
    await page.waitForSelector('#resumeBatch');
    await page.click('#editEdition');
    await resize(400);
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    assert.equal(readJson(file).compositions[0].width,400);
    await page.click('#export');
    await page.click('#resumeBatch');
    await page.click('#editEdition');
    const wait=async()=>{
      await page.waitForSelector('#export:is([data-task=done],[data-task=failed])',{timeout:60000});
    };
    await wait();
    const out=path.join(directory,'exports'),folder=path.join(out,fs.readdirSync(out).find(x=>x.startsWith('VidBricks-')));
    const batch=readJson(path.join(folder,'manifest.json'));
    assert.equal(batch.done,2,JSON.stringify(batch.jobs));
    assert.deepEqual(batch.jobs.map(j=>j.params.name).sort(),['A','B']);
    for(const job of batch.jobs)verify(job.destination,job.params.name==='A'?640:320,24,25);
    await page.click('#export');
    await page.click('#editEdition');
    await page.click('#export');
    await set('#exportFps',59.94);
    await page.click('#render');
    await page.waitForSelector('#export[data-task=running]');
    await resize(512);
    await page.click('#save');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    await wait();
    assert.equal(await page.$eval('#export',n=>n.dataset.task),'done',await page.$eval('#delivery output',n=>n.textContent));
    verify(path.join(out,fs.readdirSync(out).find(n=>n.endsWith('.mp4'))),400,59.94,62);
    const scene=readJson(file).compositions[0];
    assert.deepEqual([scene.width,scene.fps,scene.timing.duration],[512,30,31]);
    assert.deepEqual(errors,[]);
    console.log('PASS named versions, pause, edit/save during export, output fps and A/V duration');
  });
}finally{await editor.close();fs.rmSync(home,{recursive:true,force:true});}
