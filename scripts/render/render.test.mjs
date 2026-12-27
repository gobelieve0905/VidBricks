import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {encoderInput} from './encoder.mjs';
import {expandRuns,renderStream} from './frame-pipeline.mjs';
import {wave} from './pcm.mjs';

function inputFixture(t,source,signal=t.signal){
  const child=spawn(process.execPath,['-e',source],{windowsHide:true,stdio:['pipe','ignore','pipe']});
  const input=encoderInput(child,'fixture',signal);
  t.after(()=>input.close());
  return input;
}

test('encoder pipe reports an early rejection and a late mux error with their original diagnostics',{timeout:15000},async t=>{
  const early=inputFixture(t,`process.stderr.write('video track unavailable',()=>process.exit(3))`);
  await assert.rejects(early.write(8,Buffer.alloc(8*1024*1024),Buffer.of(0)),/第 8 帧.*3.*video track unavailable/);
  const late=inputFixture(t,`
    process.stdin.resume();
    process.stdin.on('end',()=>{process.stderr.write('audio trailer failed');process.exitCode=4});
  `);
  await late.write(0,Buffer.alloc(4096));
  await assert.rejects(late.finish(),/封装.*4.*audio trailer failed/);
});

test('encoder input preserves tagged bytes, caller cancellation and progress failures',{timeout:15000},async t=>{
  const input=inputFixture(t,`
    const chunks=[];
    process.stdin.on('data',data=>chunks.push(data));
    process.stdin.on('end',()=>{if(Buffer.concat(chunks).toString('hex')!=='00ff0080ff01')process.exitCode=2;});
  `);
  await input.write(0,Buffer.from([255,0,128,255]),Buffer.of(0));
  await input.write(1,Buffer.of(1));
  await input.finish();
  const controller=new AbortController();
  const blocked=inputFixture(t,'setInterval(()=>{},5000)',controller.signal);
  const pending=blocked.write(0,Buffer.alloc(8*1024*1024));
  const reason=Error('停止本次导出');
  controller.abort(reason);
  await assert.rejects(pending,e=>e===reason);
  const interrupted=inputFixture(t,'setInterval(()=>{},5000)');
  await assert.rejects(interrupted.progress(()=>{throw Error('interrupted');}),/interrupted/);
  await interrupted.close();
});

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

test('RGBA runs cover all pixels exactly once, including a one-pixel tail',()=>{
  const pack=(...ends)=>Buffer.from(new Uint32Array(ends.flatMap((end,i)=>[end,0xff123456+i])).buffer);
  const rgba=expandRuns(pack(63,64),256);
  assert.equal(rgba.toString('hex'),'563412ff'.repeat(63)+'573412ff');
  for(const data of [Buffer.alloc(0),Buffer.alloc(7),pack(0),pack(65),pack(63),pack(64,64),pack(55,32),pack(1,2,64)])
    assert.throws(()=>expandRuns(data,256));
});

test('flat and detailed canvas frames switch transport without changing screenshot pixels',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'vb-transport-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:3}));
    const scene={width:320,height:180,fps:30,duration:4};
    const options={job:{scene,mode:'export'},count:4,makeAudio:()=>new Int16Array(4*3200),
      script:`const canvas=document.createElement('canvas');
        canvas.width=320;canvas.height=180;canvas.dataset.frameSurface='';canvas.style.display='block';
        document.querySelector('#stage').append(canvas);
        const ctx=canvas.getContext('2d');
        window.seekFrame=async f=>{
          const image=ctx.createImageData(320,180),w=new Uint32Array(image.data.buffer);
          for(let i=0;i<w.length;i++)w[i]=0xff000000|(f===1?i:0x123456+f);
          if(f===2)w[w.length-1]=0xffc4bc23;
          if(f===3)w[w.length-1]=0x80123456;
          ctx.putImageData(image,0,0);document.body.dataset.frame=String(f);
        };`};
    const reference=path.join(base,'screen');
    await renderStream({...options,raw:reference,forceScreen:true});
    const expected=JSON.parse(fs.readFileSync(path.join(reference,'rgba-hashes.json')));
    const result=await renderStream({...options,raw:path.join(base,'optimized'),expected});
    assert.deepEqual(result.routesByFrame,['canvas','canvas','canvas','screen']);
    assert.equal(result.packedFrames,2);
    assert.equal(result.timings.canvasUploadBytes,320*180*4+24);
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

test('native subregions and binary cutouts preserve screenshot pixels, without retaining previous layers',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'vb-planes-'));
    t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:3}));
    const scene={width:320,height:180,fps:30,duration:9};
    const options={job:{scene,mode:'export'},count:scene.duration,makeAudio:()=>new Int16Array(scene.duration*3200),
      script:`const stage=document.querySelector('#stage');
        const plane=document.createElement('div');stage.append(plane);
        plane.style.cssText='position:relative;width:320px;height:180px';
        function block(x,y,w,h,color){
          const c=document.createElement('canvas');c.width=w;c.height=h;c.dataset.frameSurface='';
          c.style.cssText='position:absolute;display:block;left:'+x+'px;top:'+y+'px';
          const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,w,h);plane.append(c);return ctx;
        }
        window.seekFrame=async f=>{
          plane.replaceChildren();plane.style.background=f===5?'linear-gradient(red,blue)':f===6?'transparent':'rgb(22, 111, 240)';
          const ctx=block(0,0,320,180,'#cc4422');
          if(f!==0)ctx.clearRect(18,34,90,54);
          if(f===3){ctx.fillStyle='#ff008877';ctx.fillRect(23,40,13,6);}
          if(f!==2&&f!==3)block(f===4?15.5:f===7?300:22+f*10,34,42,12,'#66ff55');
          if(f===8)plane.lastChild.style.width='65px';
          document.body.dataset.frame=String(f);
        };`};
    const dir=path.join(base,'reference');
    await renderStream({...options,raw:dir,forceScreen:true});
    const expected=JSON.parse(fs.readFileSync(path.join(dir,'rgba-hashes.json')));
    const record=await renderStream({...options,raw:path.join(base,'auto'),expected,profile:true});
    assert.deepEqual(record.routesByFrame,['canvas','canvas','canvas','screen','screen','screen','screen','screen','screen']);
    assert.equal(record.checkedFrames,scene.duration);
    assert(record.timings.frames[0].uploadMs>=0&&record.timings.frames[3].screenshotMs>=0);
  });

test('local render navigation recovers before startup and never replays project execution',async()=>{
  const {openPage}=await import('./browser.mjs');
  const base='http://127.0.0.1:53104';
  async function tryPage(url,failures,{init=false,reason='ERR_NO_BUFFER_SPACE'}={}){
    let attempts=0,starts=0,closed=0;
    const error=Error('net::'+reason+' at '+url);
    const page={
      async goto(target){assert.equal(target,url);if(++attempts<=failures)throw error;},
      async waitForFunction(){starts++;if(init)throw error;},
      async close(){closed++;}
    };
    const result=await openPage({newPage:async()=>page},url).catch(e=>e);
    if(result!==page)assert.equal(result,error);
    return [attempts,starts,closed];
  }
  assert.deepEqual(await tryPage(base,1),[2,1,0]);
  assert.deepEqual(await tryPage(base+'/',2),[3,1,0]);
  assert.deepEqual(await tryPage(base,4),[3,0,1]);
  assert.deepEqual(await tryPage(base,0,{init:true}),[1,1,1]);
  assert.deepEqual(await tryPage(base,1,{reason:'ERR_CONNECTION_REFUSED'}),[1,0,1]);
  assert.deepEqual(await tryPage(base+'/other',1),[1,0,1]);
  assert.deepEqual(await tryPage('https://example.invalid',1),[1,0,1]);
});

test('batch owns one warm process, not its pages, storage, viewport or isolation profile',async t=>{
  const {renderSession,withPage}=await import('./browser.mjs');
  const session=renderSession({maxJobs:2});
  t.after(()=>session.close());
  const run=(width,check,extra={})=>withPage({job:{mode:'export',scene:{width,height:180},...extra},session,
    script:'window.seekFrame=()=>{}'},async({page,info})=>{
    assert(page.browser().process().spawnargs.includes('--remote-debugging-pipe'));
    assert.equal(await page.evaluate(()=>innerWidth),width);
    await check(page,info.reused);
  });
  let first,context;
  await run(320,async(page,reused)=>{
    assert.equal(reused,false);
    first=page.browser();context=page.browserContext();
    await page.evaluate(()=>{document.cookie='previous=yes';});
  });
  assert(!first.browserContexts().includes(context));
  await run(480,(page,reused)=>{assert(!reused);assert.notEqual(page.browser(),first);},{isolated:true});
  await run(640,async(page,reused)=>{
    assert(reused);assert.equal(page.browser(),first);assert.notEqual(page.browserContext(),context);
    assert.equal(await page.evaluate(()=>document.cookie),'');
  });
  assert(!first.connected);
  await assert.rejects(run(640,(page,reused)=>{assert(!reused);throw Error('interrupted');}),/interrupted/);
  await run(640,(page,reused)=>{assert(!reused);first=page.browser();});
  await session.close();assert(!first.connected);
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

test('independent page budget respects CPU, memory, load and workload',async()=>{
  const {pageCount}=await import('../../runtime/render-cache.mjs');
  const work={moving:true,frames:60,pixels:1280*720};
  assert.equal(pageCount(work,8,2**31,2),2);
  assert.equal(pageCount({...work,video:true},3,2**31,2),2);
  assert.equal(pageCount({...work,video:true},3,2**30,2),1);
  assert.equal(pageCount({...work,video:true},2,2**31,2),1);
  for(const args of [[work,2,2**31,1],[work,8,2**29,1],[work,8,2**31,14],
    [{...work,moving:false},8,2**31,0],[{...work,frames:5},8,2**31,0]]){
    assert.equal(pageCount(...args),1);
  }
});

test('same-path image replacements invalidate only visible frames, audio remixes from new bytes',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  const {PNG}=await import('pngjs');
  const {project}=await import('../../runtime/test/media-demo.mjs');
  const {prepare}=await import('../../runtime/host.mjs');
  const {renderSnapshot,withDeliverySession}=await import('../../runtime/delivery.mjs');
  const {renderResources,renderPlan,independentPlan}=await import('../../runtime/render-cache.mjs');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'vb-reuse-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:3}));
  const directory=path.join(base,'catalog');
  const source=(kind,file)=>({asset:{kind,default:file,options:[{name:file,path:file}]}});
  project(directory,{id:'Catalog',width:320,height:180,fps:30,duration:8,layerVersion:1,animationVersion:1,objects:[
    {id:'photo',name:'图片',component:'Artwork',pivot:[160,90],size:[90,90],from:4,to:8,content:source('image','photo.png')},
    {id:'bed',name:'音乐',component:'Music',audio:true,pivot:[0,0],from:0,to:8,
      content:source('audio','music.wav'),props:{loop:true,trimBefore:0}}]});
  function photo(color){
    const png=new PNG({width:10,height:10});
    for(let i=0;i<png.data.length;i+=4)png.data.writeUInt32BE(color,i);
    fs.writeFileSync(path.join(directory,'public/photo.png'),PNG.sync.write(png));
  }
  const sound=n=>fs.writeFileSync(path.join(directory,'public/music.wav'),wave(new Float32Array(12800).fill(n)));
  const load=()=>prepare({directory,mode:'export'});
  const resources=renderResources();
  photo(0xff0000ff);sound(1200);
  const initial=await load();
  const plan=renderPlan(initial,resources,8);
  assert(independentPlan(plan,initial.job,initial.assets,initial.script));
  assert(!independentPlan(plan,initial.job,initial.assets,'changed'));
  assert(!renderPlan({...initial,script:'window.seekFrame=()=>{}'},resources,8));
  assert(!renderPlan({...initial,assets:new Map([['/assets/movie',['video/mp4',Buffer.alloc(1)]]])},resources,8));
  const run=async(snapshot,id,options={})=>{
    const raw=path.join(base,id);
    const r=await renderSnapshot(snapshot,{raw,resources,...options});
    return {r,hashes:JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json')))};
  };
  const first=await run(initial,'first');
  assert.equal(first.r.capturedFrames,2);
  await withDeliverySession(async session=>{
    photo(0x00ff00ff);
    const saved=await load();
    const changed=await run(saved,'changed',{session});
    assert.equal(changed.r.capturedFrames,1);
    assert.deepEqual(first.hashes.slice(0,4),changed.hashes.slice(0,4));
    assert.notEqual(first.hashes[4],changed.hashes[4]);
    assert.deepEqual(changed.hashes,(await run(saved,'control',{accelerate:false})).hashes);
    sound(-900);
    const audio=await load();
    const remixed=await run(audio,'audio',{session,fps:60});
    assert.equal(remixed.r.capturedFrames,0);
    assert.deepEqual(remixed.hashes,changed.hashes.flatMap(hash=>[hash,hash]));
    assert.notEqual(remixed.r.audioSha256,changed.r.audioSha256);
    const tiny=renderResources(1);
    await run(saved,'tiny',{resources:tiny,session});
    assert.equal(tiny.bytes,0);
    const abort=new AbortController();
    await assert.rejects(run(saved,'cancel',{session,signal:abort.signal,onProgress(stage,n){
      if(stage==='frames'&&n===2)abort.abort(Error('cancel capture'));
    }}),/cancel capture/);
    assert(!fs.existsSync(path.join(base,'cancel','output.mp4')));
  },resources);
});

test('interactive stage retains only resolved pure layers and resets on document switch',
  {skip:!['darwin','win32'].includes(process.platform)},async()=>{
  const {bundle,root}=await import('../../runtime/build.mjs');
  const {withPage}=await import('./browser.mjs');
  const {script}=await bundle('interactive-test',{plugins:[{name:'stage-test',setup(build){
    build.onResolve({filter:/^interactive-test$/},()=>({path:'interactive-test',namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:root,loader:'tsx',contents:`
      import {createStage} from './src/Stage';
      import builtins from './src/art';
      const stage=createStage(document.querySelector('#stage'),{width:320,height:180,fps:30,mode:'preview',timeoutMs:5000,live:()=>true});
      const custom=({frame})=><span>{frame}</span>;
      window.seekFrame=async at=>{
        if(at===4)stage.resetMedia();
        const visuals=['Backdrop','Tile','Title'].map((component,i)=>({
          row:{id:'item'+i,component,tr:{pivot:[160,90],scale:1},alpha:at>=3&&i===0?.5:1,time:at},
          input:{width:320,height:180,props:{tint:'#FF0000'},event:i===1?{frame:2}:undefined,time:at},
          render:i===2?custom:builtins.get(component).render
        }));
        const result=await stage(at,()=>({visuals,cues:[]}));
        return [result.reusedLayers??0,document.querySelector('span').textContent,
          document.querySelector('[data-layer=item1] div').style.background];
      };`}));
  }}]});
  await withPage({script,job:{scene:{width:320,height:180}}},async({page})=>{
    const samples=await page.evaluate(async()=>{
      const entries=[];
      for(let i=0;i<5;i++)entries.push(await window.seekFrame(i));
      return entries;
    });
    assert.deepEqual(samples.map(s=>s[0]),[0,2,1,1,0]);
    assert.deepEqual(samples.map(s=>s[1]),['0','1','2','3','4']);
    assert.notEqual(samples[1][2],samples[2][2]);
  });
});

test('dense canvas patches preserve the last partial block and reject invalid boundaries',async()=>{
  const {restoreBlocks}=await import('./frame-pipeline.mjs');
  const prev=Buffer.alloc(8196,55);
  const end=Buffer.alloc(8);end.writeUInt32LE(2048);end.writeUInt32LE(0xfff8f1fb,4);
  const result=restoreBlocks(end,prev);
  assert(result.subarray(0,-4).equals(prev.subarray(0,-4)));
  assert.equal(result.readUInt32LE(8192),0xfff8f1fb);
  assert(prev.equals(Buffer.alloc(8196,55)));
  for(const input of [Buffer.alloc(0),Buffer.alloc(7),Buffer.alloc(8),Buffer.from([1,0,0,0,0,0,0,0]),
    Buffer.concat([end,end]),Buffer.alloc(8,255),Buffer.concat([end,Buffer.alloc(260)])]){
    assert.throws(()=>restoreBlocks(input,prev));
  }
});

test('stateful painters keep executing across partial updates, repeats and transitions to screenshots',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-delta-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const scene={width:642,height:360,fps:30,duration:10};
  const options={job:{scene,mode:'export'},count:10,makeAudio:()=>new Int16Array(32000),
    script:`const stage=document.querySelector('#stage');
      const c=document.createElement('canvas');c.width=642;c.height=360;c.style.display='block';c.dataset.frameSurface='';
      const ctx=c.getContext('2d'),image=ctx.createImageData(642,360);
      const w=new Uint32Array(image.data.buffer);
      let sequence=0;
      window.seekFrame=async f=>{
        if(sequence++!==f)throw Error('lost state');
        stage.replaceChildren(c);
        if(f===0||f===8)for(let i=0;i<w.length;i++)w[i]=0xff000000|(i+f*19);
        if(f===1||f===6||f===9){w[0]=0xffcc0066+f;w[w.length-1]=0xffe5ffcc+f;}
        if(f===3||f===4)stage.innerHTML='<div style="background:#eef;height:360px">Overlay</div>';
        if(f===7)w[58]=0x80220033;
        ctx.putImageData(image,0,0);
        document.body.dataset.frame=String(f);
      };`};
  const ref=path.join(home,'screen');
  await renderStream({...options,raw:ref,forceScreen:true});
  const expected=JSON.parse(fs.readFileSync(path.join(ref,'rgba-hashes.json')));
  const r=await renderStream({...options,expected,raw:path.join(home,'delta')});
  assert.equal(r.blockFrames,3);
  assert.equal(r.identicalScreens,1);
  assert.equal(r.reusedFrames,1);
  assert.equal(r.routes.screen,3);
  assert.notEqual(expected[5],expected[6]);
});

// A seek may reuse the visible decoder or promote a preloaded one. Sample
// the paint marker in the same browser task, before another CDP round trip.
async function checkVideoPaint(snapshot){
  const {withPage}=await import('./browser.mjs');
  const {seekAndCapture}=await import('./surface.mjs');
  await withPage({...snapshot,offlineFrames:true},async({page})=>{
    await page.evaluate('window.capture = '+seekAndCapture.toString());
    const frames=[0,1,2,3,4,5,6,9,7,4];
    const {painted,returns}=await page.evaluate(async frames=>{
      const seek=window.seekFrame,seen=[];
      const clips=new Set();
      let previous,painted,returns=0;
      window.seekFrame=async f=>{
        const result=await seek(f);
        const clip=[...document.querySelectorAll('#stage video')].find(v=>!v.parentElement.matches('[data-vb-ahead],[data-vb-held]'));
        // A preloaded decoder can be ready while its visible layer has
        // not painted yet. Track a complete paint on every promotion.
        const promoted=previous!==clip;
        if(promoted&&clips.has(clip))returns++;
        const ready=()=>{painted=f;};
        requestAnimationFrame(promoted?()=>requestAnimationFrame(ready):ready);
        clips.add(clip);previous=clip;
        return result;
      };
      for(const [index,f] of frames.entries()){
        const options=index<7?{mode:'screen',hasVideo:true,reuseScreen:true}:{};
        await window.capture({f,...options});
        seen.push(painted);
      }
      return {painted:seen,returns};
    },frames);
    assert(returns>0,'The same decoder must return from preload');
    assert.deepEqual(painted,frames);
  });
}

test('video cache skips unchanged source frames, resumes after hits and invalidates on same-name replacement',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  const {createHash}=await import('node:crypto');
  const {screenshotPixels}=await import('./screenshot.mjs');
  const {project}=await import('../../runtime/test/media-demo.mjs');
  const {prepare}=await import('../../runtime/host.mjs');
  const {renderSnapshot,still,withDeliverySession}=await import('../../runtime/delivery.mjs');
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-movie-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const scene={id:'Product',width:320,height:180,fps:30,duration:12,layerVersion:1,animationVersion:1,objects:[
    {id:'video',name:'Film',component:'Video',pivot:[160,90],props:{volume:80,trimBefore:0},
      content:{asset:{kind:'video',default:'film.mp4',options:[{name:'Film',path:'film.mp4'}]}}},
    {id:'badge',name:'Badge',component:'Shape',pivot:[155,80],size:[70,40],from:3,to:7,props:{tint:'#ffee44'}}]};
  const directory=path.join(home,'product');
  const load=async()=>{project(directory,scene);return prepare({directory,mode:'export'});};
  async function source(version){
    const raw=path.join(home,'input'+version);
    await renderStream({raw,job:{scene},count:12,makeAudio:()=>Int16Array.from({length:38400},(_,i)=>Math.sin(i*.1)*1000),
      script:`window.seekFrame=async f=>{
        document.body.style.background='rgb('+(f*18)+',${version*100},90)';
        document.body.dataset.frame=String(f);
      }`});
    fs.copyFileSync(path.join(raw,'output.mp4'),path.join(directory,'public/film.mp4'));
  }
  project(directory,scene);await source(1);
  await withDeliverySession(async session=>{
    const run=async(name,snapshot,accelerate=true,options={})=>{
      const raw=path.join(home,name);
      const record=await renderSnapshot(snapshot,{session,raw,accelerate,...options});
      return {record,hashes:JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json')))};
    };
    const original=await load();
    await checkVideoPaint(original);
    const a=await run('first',original);
    assert(!a.record.browser.cached);
    assert.equal(new Set(a.hashes).size,12);
    assert.equal(a.record.primedFrames,3);
    const overlay=scene.objects[1];
    for(const index of [overlay.from,overlay.to,0,scene.duration-1]){
      const pixels=screenshotPixels(await still(original,index),scene.width,scene.height);
      const digest=createHash('sha256').update(pixels).digest('hex');
      assert.equal(digest,a.hashes[index],
        'Still differs from export at '+index+', matched frame '+a.hashes.indexOf(digest)+', corner '+pixels.subarray(0,4).join(','));
    }
    const replay=await run('replay',original);
    assert.equal(replay.record.browser.cached,true);
    assert.deepEqual(replay.record.browser.renderer,a.record.browser.renderer);
    assert.equal(replay.record.cachedFrames,12);
    assert.equal(replay.record.primedFrames,undefined);
    assert.deepEqual(replay.hashes,a.hashes);
    const doubled=await run('60fps',original,true,{fps:60});
    assert.equal(doubled.record.browser.cached,true);
    assert.equal(doubled.record.reusedFrames,12);
    assert.deepEqual(doubled.hashes,a.hashes.flatMap(h=>[h,h]));
    const abort=new AbortController();
    await assert.rejects(run('cancel',original,true,{signal:abort.signal,onProgress(stage,n){
      if(stage==='frames'&&n===3)abort.abort();
    }}),{name:'AbortError'});
    assert(!fs.existsSync(path.join(home,'cancel','output.mp4')));
    const shell=process.env.VIDBRICKS_SHELL;
    try{
      process.env.VIDBRICKS_SHELL=path.join(home,'missing-shell');
      await assert.rejects(run('missing',original),/离线渲染/);
    }finally{
      if(shell===undefined)delete process.env.VIDBRICKS_SHELL;else process.env.VIDBRICKS_SHELL=shell;
    }
    scene.objects.push({...scene.objects[1],id:'end',from:11,to:12});
    const tail=await run('tail',await load());
    assert(!tail.record.browser.cached);
    assert.equal(tail.record.cachedFrames,11);
    assert.equal(tail.record.capturedFrames,1);
    assert.deepEqual(tail.hashes.slice(0,11),a.hashes.slice(0,11));
    assert.notEqual(tail.hashes.at(-1),a.hashes.at(-1));
    scene.objects.pop();
    scene.objects[1].props.tint='#cc4400';
    const edited=await load();
    const b=await run('edited',edited);
    assert(!b.record.browser.cached);
    assert.equal(b.record.cachedFrames,8);
    const sequential=await run('sequential',edited,false);
    assert.deepEqual(b.hashes,sequential.hashes);
    assert.equal(b.record.audioSha256,sequential.record.audioSha256);
    assert.notEqual(a.hashes[3],b.hashes[3]);
    assert.equal(a.record.audioSha256,b.record.audioSha256);
    await source(2);
    const c=await run('replaced',await load());
    assert(!c.record.browser.cached);
    assert.equal(c.record.cachedFrames,0);
    assert(c.hashes.every((hash,i)=>hash!==b.hashes[i]));
    scene.objects[0].props.volume=25;
    const quieter=await run('volume',await load());
    assert.equal(quieter.record.browser.cached,true);
    assert.equal(quieter.record.cachedFrames,12);
    assert.deepEqual(quieter.hashes,c.hashes);
    assert.notEqual(quieter.record.audioSha256,c.record.audioSha256);
  });
});

test('cold video pages preserve order, trim, stretch, overlays and audio, then replay without a browser',
  {skip:!['darwin','win32'].includes(process.platform)},async t=>{
  const {project}=await import('../../runtime/test/media-demo.mjs');
  const {prepare}=await import('../../runtime/host.mjs');
  const {renderSnapshot}=await import('../../runtime/delivery.mjs');
  const {renderResources,renderPlan}=await import('../../runtime/render-cache.mjs');
  const {editLayers}=await import('../../src/layers.mjs');
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-video-pages-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const scene={id:'Report',width:640,height:360,fps:30,duration:72,layerVersion:1,animationVersion:1,objects:[
    {id:'film',name:'Film',component:'Video',pivot:[320,180],from:0,to:54,timeMode:'stretch',
      props:{volume:60,trimBefore:3},content:{asset:{kind:'video',default:'clip.mp4',options:[{name:'Film',path:'clip.mp4'}]}}},
    {id:'meter',name:'Meter',component:'Disc',pivot:[160,120],size:[60,60],from:13,to:42,props:{tint:'#ff6622'}}]};
  const directory=path.join(home,'project');
  project(directory,scene,editLayers(scene,{positions:{},scales:{},timing:{},landings:{}},{film:{out:72}}));
  const raw=path.join(home,'source');
  await renderStream({raw,job:{scene},count:60,makeAudio:()=>Int16Array.from({length:60*3200},(_,i)=>Math.sin(i*.04)*3000),
    script:`window.seekFrame=async f=>{
      document.body.style.background='linear-gradient(135deg, #364272, rgb('+(40+3*f)+',180,90))';
      document.body.dataset.frame=String(f);
    }`});
  fs.copyFileSync(path.join(raw,'output.mp4'),path.join(directory,'public/clip.mp4'));
  const snapshot=await prepare({directory,mode:'export'});
  t.mock.method(os,'availableParallelism',()=>8);
  t.mock.method(os,'loadavg',()=>[0,0,0]);
  t.mock.method(process,'availableMemory',()=>2**32);
  t.mock.method(os,'cpus',()=>[{times:{idle:500,user:0,sys:0,nice:0,irq:0}}]);
  const run=async(name,options)=>{
    const raw=path.join(home,name);
    const result=await renderSnapshot(snapshot,{raw,...options});
    return {workers:result.workers,hits:result.cachedFrames,primed:result.primedFrames,cached:result.browser.cached,
      content:[JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json'))),result.audioSha256]};
  };
  const serial=await run('serial',{parallelVideo:false,resources:renderResources()});
  assert.equal(serial.workers,1);
  const resources=renderResources();
  const cold=await run('cold',{resources});
  assert.equal(cold.workers,2);
  assert.equal(cold.primed,4);
  assert.equal(cold.hits,0);
  assert.deepEqual(cold.content,serial.content);
  const replay=await run('replay',{resources});
  assert.equal(replay.workers,1);
  assert.equal(replay.cached,true);
  assert.equal(replay.hits,scene.duration);
  assert.deepEqual(replay.content,serial.content);
  const uncached=await run('uncached',{});
  assert.equal(uncached.workers,2);
  assert.equal(uncached.primed,4);
  assert.deepEqual(uncached.content,serial.content);
  assert.equal(renderPlan(snapshot,renderResources(),scene.duration,false).workers,1);
  assert.equal(renderPlan({...snapshot,script:'other'},resources,scene.duration),undefined);
});
