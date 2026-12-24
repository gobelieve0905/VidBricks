import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {renderStream} from './frame-pipeline.mjs';
import {wave} from './pcm.mjs';

test('interleaved 48 kHz PCM clamps at the signed 16-bit limits',()=>{
  const data=wave([-40000,40000,-1,1],2);
  assert.equal(data.readUInt32LE(24),48000);
  assert.equal(data.readUInt16LE(22),2);
  assert.equal(data.readUInt32LE(40),8);
  assert.deepEqual([0,1,2,3].map(i=>data.readInt16LE(44+i*2)),[-32768,32767,-1,1]);
});

test('offline decoder preserves stereo samples and pans mono at equal power',async()=>{
  const {readPcm}=await import('./read-audio.mjs');
  const mono=readPcm(wave([-32768,0,32767]));
  assert.equal(mono.length,6);
  assert(Math.abs(mono[0]+Math.SQRT1_2)<1e-6);assert.equal(mono[0],mono[1]);
  assert.deepEqual(Array.from(readPcm(wave([0,8192,16384,-32768],2))),[0,.25,.5,-1]);
  assert.equal(readPcm(Buffer.from('not audio')),undefined);
});

test('damaged offline renderer archives never get installed', {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  const {prepareShell,prepareRenderer}=await import('./prepare.mjs');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'render-setup-'));
  const before=process.env.VIDBRICKS_TOOL_CACHE;
  const target=path.join(base,'安装 位置');
  process.env.VIDBRICKS_TOOL_CACHE=target;
  t.after(()=>{
    if(before===undefined)delete process.env.VIDBRICKS_TOOL_CACHE;else process.env.VIDBRICKS_TOOL_CACHE=before;
    fs.rmSync(base,{recursive:true,force:true});
  });
  const archive=path.join(base,'official.zip');
  fs.writeFileSync(archive,'truncated');
  await assert.rejects(prepareShell({archive}),/SHA-256/);
  const encoderArchive=archive;
  if(process.platform==='win32'){
    await assert.rejects(prepareRenderer({archive}),/--encoder-archive/);
    await assert.rejects(prepareRenderer({encoderArchive}),/--archive /);
    await assert.rejects(prepareRenderer({archive,encoderArchive}),/SHA-256/);
  } else await assert.rejects(prepareRenderer({encoderArchive}),/仅适用于 Windows/);
  await assert.rejects(prepareRenderer({archive,encoderArchive:process.platform==='win32'?archive:undefined,
    signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.deepEqual(fs.readdirSync(target),[]);
});

// Uses the independently prepared renderer and the platform encoder.
test('switch capture on overlay and transparency without changing the final pixels',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'视频 渲染-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
    const options={
      job:{scene:{width:320,height:180,fps:30}},count:6,channels:2,
      makeAudio:()=>new Int16Array(6*1600*2),
      script:`
        const stage=document.querySelector('#stage');
        const canvas=document.createElement('canvas');
        canvas.width=320;canvas.height=180;
        canvas.dataset.frameSurface='';
        canvas.style.display='block';
        const plane=document.createElement('div');
        stage.append(plane);plane.append(canvas);
        const ctx=canvas.getContext('2d');
        const overlay=document.createElement('span');
        overlay.style.cssText='position:absolute;inset:10px;background:#fff8';
        window.seekFrame=async f=>{
          overlay.remove();
          plane.style.filter=f===4?'brightness(0.8)':'none';
          if(f===5){plane.remove();stage.append(canvas);}
          ctx.fillStyle='rgb('+f*30+',40,60)';
          ctx.fillRect(0,0,320,180);
          if(f===1)stage.append(overlay);
          if(f===3)ctx.clearRect(0,0,1,1);
          document.body.dataset.frame=String(f);
        };`
    };
    const raw=path.join(base,'auto');
    const auto=await renderStream({...options,job:{...options.job,mode:'export'},raw});
    assert.deepEqual(auto.routesByFrame,['canvas','screen','canvas','screen','screen','canvas']);
    assert.equal(auto.checkedFrames,0);
    assert.equal(fs.existsSync(path.join(raw,'output.mp4')),true);
    assert.equal(fs.readdirSync(raw).some(n=>n.endsWith('.png')),false);
    const control=path.join(base,'control');
    const reference=await renderStream({...options,raw:control});
    assert.equal(reference.routes.screen,options.count);
    const hashes=dir=>JSON.parse(fs.readFileSync(path.join(dir,'rgba-hashes.json')));
    assert.deepEqual(hashes(raw),hashes(control));
    assert.equal(new Set(hashes(raw)).size,options.count);
    const {exportTiming}=await import('../../runtime/src/export-rate.mjs');
    const scene={...options.job.scene,duration:options.count};
    const timing=exportTiming(scene,60),twice=path.join(base,'twice');
    const doubled=await renderStream({...options,job:{scene,mode:'export'},timing,count:timing.count,raw:twice,mode:'opaque-canvas'});
    assert.deepEqual(hashes(twice),hashes(raw).flatMap(key=>[key,key]));
    assert.equal(doubled.fps,60);
    assert.equal(doubled.reusedFrames,options.count);
    assert.deepEqual(doubled.routesByFrame,auto.routesByFrame.flatMap(route=>[route,route]));
    assert.equal(doubled.audioSha256,auto.audioSha256);
    await assert.rejects(renderStream({...options,raw}),/empty render directory/);
    const failed=path.join(base,'failed');
    await assert.rejects(renderStream({...options,raw:failed,workers:2}),/verified RGBA/);
    await assert.rejects(renderStream({...options,raw:failed,
      verifySource(){throw Error('source changed')}}),/source changed/);
    assert(!fs.existsSync(path.join(failed,'partial.mp4')));
    assert(!fs.existsSync(path.join(failed,'output.mp4')));
    const canceled=path.join(base,'cancel'),controller=new AbortController();
    await assert.rejects(renderStream({...options,raw:canceled,signal:controller.signal,
      onProgress(stage,n){if(stage==='frames'&&n===2)controller.abort();}}),{name:'AbortError'});
    for(const file of ['output.mp4','partial.mp4'])assert(!fs.existsSync(path.join(canceled,file)));
    const retry=path.join(base,'retry');
    const done=await renderStream({...options,raw:retry,channels:1,makeAudio:()=>
      Int16Array.from({length:6*1600},(_,i)=>Math.sin(i*.1)*8000)});
    assert.equal(done.channels,1);
    assert.equal(done.encoder,process.platform==='win32'?'FFmpeg 9.1':'AVFoundation');
    assert.deepEqual(hashes(retry),hashes(control));
  });

test('stacked opaque frame surfaces composite in DOM order while unsafe DOM, layout and transparency fall back',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'render-canvas-stack-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
    const scene={width:320,height:180,fps:30,duration:7};
    const options={job:{scene},count:scene.duration,makeAudio:()=>new Int16Array(scene.duration*1600*2),
      script:`const stage=document.querySelector('#stage');stage.style.cssText='width:320px;height:180px';
        const make=(color,alpha=1)=>{const c=document.createElement('canvas');c.width=320;c.height=180;
          c.dataset.frameSurface='';c.style.cssText='position:absolute;inset:0;display:block';const x=c.getContext('2d');
          x.globalAlpha=alpha;x.fillStyle=color;x.fillRect(0,0,320,180);return c;};
        window.seekFrame=async f=>{
          stage.replaceChildren();
          if(f===2){const p=document.createElement('div');p.append(make('red'));stage.append(p,make('blue'));}
          else {
            stage.append(make(f===4?'green':'red'));
            if(f!==3)stage.append(make(f===5?'yellow':'blue',f===5?1:.5));
          }
          if(f===1){const overlay=document.createElement('span');overlay.style.cssText='position:absolute;inset:2px;background:white';stage.append(overlay);}
          if(f===3)stage.firstElementChild.getContext('2d').clearRect(0,0,1,1);
          if(f===6)stage.lastElementChild.style.transform='scale(.9)';
          document.body.dataset.frame=String(f);
        };`};
    const control=path.join(base,'screen');
    await renderStream({...options,raw:control});
    const fast=path.join(base,'optimized');
    const record=await renderStream({...options,job:{...options.job,mode:'export'},raw:fast});
    assert.deepEqual(record.routesByFrame,['canvas','screen','screen','screen','canvas','canvas','screen']);
    const hashes=folder=>JSON.parse(fs.readFileSync(path.join(folder,'rgba-hashes.json')));
    assert.deepEqual(hashes(fast),hashes(control));
  });

test('HD export overlaps lossless decode without reusing a stale screen across canvas or buffered frames',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'render-overlap-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
    const scene={width:1280,height:720,fps:30,duration:8};
    const options={job:{scene},count:scene.duration,makeAudio:()=>new Int16Array(scene.duration*1600*2),
      script:`const stage=document.querySelector('#stage');
        window.seekFrame=async f=>{
          stage.style.cssText='width:1280px;height:720px;background:'+(f===4||f>=6?'green':'red');
          stage.innerHTML=f>=6?'<div hidden data-vb-ahead="1"></div>':'';
          if(f===2){
            const c=document.createElement('canvas');
            c.width=1280;c.height=720;c.style.display='block';c.dataset.frameSurface='';
            const ctx=c.getContext('2d');ctx.fillStyle='blue';ctx.fillRect(0,0,c.width,c.height);
            stage.append(c);
          }
          document.body.dataset.frame=String(f);
        };`};
    const reference=path.join(base,'screen');
    await renderStream({...options,raw:reference});
    const expected=JSON.parse(fs.readFileSync(path.join(reference,'rgba-hashes.json')));
    const job={scene,mode:'export'};
    const record=await renderStream({...options,job,reuseScreen:true,expected,raw:path.join(base,'fast')});
    assert.equal(record.checkedFrames,scene.duration);
    assert.equal(record.reusedFrames,2);
    assert.equal(record.recheckedFrames,1);
    assert.equal(record.routes.canvas,1);
    if(process.env.VIDBRICKS_RENDER_PACING!=='display')assert.equal(record.offloadedFrames,4);
    const {withPage}=await import('./browser.mjs');
    const {seekAndCapture}=await import('./surface.mjs');
    await withPage(options,async({page})=>{
      assert.equal(await page.evaluate(seekAndCapture,{f:2,width:scene.width,height:scene.height}),'screen');
    });
    const failed=path.join(base,'mismatch');
    await assert.rejects(renderStream({...options,job,raw:failed,expected:expected.toReversed()}),/Sequential render mismatch/);
    for(const file of ['output.mp4','partial.mp4'])assert(!fs.existsSync(path.join(failed,file)));
  });

test('截图快速解码和通用解码逐字节一致，校验失败时拒绝损坏数据',async()=>{
  const {screenshotPixels}=await import('./screenshot.mjs');
  const {PNG}=await import('pngjs');
  const width=107,height=71;
  const data=Buffer.from(Array.from({length:width*height*4},(_,i)=>(i*173+(i>>3))%256));
  for(const colorType of [2,6])for(const filterType of [0,1,2,3,4]){
    const buffer=PNG.sync.write({width,height,data},{colorType,filterType});
    const view=Buffer.concat([Buffer.alloc(3),buffer]).subarray(3);
    assert.deepEqual(screenshotPixels(view,width,height),PNG.sync.read(buffer).data);
    assert.throws(()=>screenshotPixels(view,width+1,height));
    view[view.indexOf('IDAT')+5]^=1;
    assert.throws(()=>screenshotPixels(view,width,height));
  }
});

test('RGB screenshot decoding handles single pixels, odd tails and independent channel overflow',async()=>{
  const {screenshotPixels}=await import('./screenshot.mjs');
  const {PNG}=await import('pngjs');
  for(const width of [1,2,3,32,513]){
    const height=5;
    const data=Buffer.alloc(width*height*4);
    for(let i=0;i<data.length;i+=4){
      data[i]=i*31;data[i+1]=255-(i%256);data[i+2]=i*113;data[i+3]=255;
    }
    for(const filterType of [0,2]){
      const bytes=PNG.sync.write({width,height,data},{colorType:2,filterType});
      assert.deepEqual(screenshotPixels(bytes,width,height),data);
      const spare=Buffer.alloc(data.length,127);
      assert.equal(screenshotPixels(bytes,width,height,spare),spare);
      assert.deepEqual(spare,data);
    }
  }
});

test('screen reuse preserves frame count and invalidates on markup changes and video',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'render-repeat-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
    const options={job:{scene:{width:320,height:180,fps:30}},count:6,
      makeAudio:()=>new Int16Array(6*1600*2),
      script:`const stage=document.querySelector('#stage');
        window.seekFrame=async f=>{
          stage.style.cssText='width:320px;height:180px';
          stage.innerHTML=f<4?'<div style="height:100%;background:'+(f<2?'red':'blue')+'"></div>':'<video></video>';
          document.body.dataset.frame=String(f);
        };`};
    const raw=path.join(base,'auto'),control=path.join(base,'control');
    const record=await renderStream({...options,raw,reuseScreen:true});
    assert.equal(record.reusedFrames,2);
    await renderStream({...options,raw:control});
    const hashes=dir=>JSON.parse(fs.readFileSync(path.join(dir,'rgba-hashes.json')));
    assert.deepEqual(hashes(raw),hashes(control));
    assert.notEqual(hashes(raw)[1],hashes(raw)[2]);
  });

test('rechecking a buffered A-B-A sequence preserves intentional repeated frames',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const raw=fs.mkdtempSync(path.join(os.tmpdir(),'render-buffered-'));
    t.after(()=>fs.rmSync(raw,{recursive:true,force:true}));
    const record=await renderStream({raw,reuseScreen:true,job:{scene:{width:320,height:180,fps:30}},count:4,
      makeAudio:()=>new Int16Array(4*1600*2),
      script:`const stage=document.querySelector('#stage');
        stage.innerHTML='<div hidden data-vb-ahead="1"></div>';
        window.seekFrame=async f=>{
          stage.style.cssText='width:320px;height:180px;background:'+(f===1?'blue':'red');
          document.body.dataset.frame=String(f);
        };`});
    const hashes=JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json')));
    assert.equal(record.recheckedFrames,1);
    assert.equal(record.reusedFrames,1);
    assert.notEqual(hashes[0],hashes[1]);
    assert.equal(hashes[0],hashes[2]);
    assert.equal(hashes[2],hashes[3]);
  });
