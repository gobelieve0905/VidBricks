import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {Worker,isMarkedAsUntransferable} from 'node:worker_threads';
import {screenshotPixels} from './screenshot.mjs';
import {checkedRenderer,openPage,withPage,sampleTree} from './browser.mjs';
import {waveBlocks,rate} from './pcm.mjs';
import {streamEncoder} from './encoder.mjs';
import {independentPlan} from '../../runtime/render-cache.mjs';
import {plannedFrames} from './planned-frames.mjs';
import {seekAndCapture} from './surface.mjs';
import {defaultCodeVideoPipeline,codeVideoAudio} from '../../src/code-video-pipeline.mjs';

const save=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const hash=buf=>createHash('sha256').update(buf).digest('hex');

// Validate the complete coverage before any pixels are sent to the encoder.
export function expandRuns(data,bytes){
  assert(data.length>0&&data.length%8===0&&data.length<=Math.min(524288,bytes/16),'Invalid RGBA run size');
  const pixels=Buffer.allocUnsafe(bytes);
  const words=new Uint32Array(pixels.buffer,pixels.byteOffset,bytes/4);
  let start=0;
  for(let i=0;i<data.length;i+=8){
    const end=data.readUInt32LE(i);
    assert(end>start&&end<=words.length,'Invalid RGBA run end');
    words.fill(data.readUInt32LE(i+4),start,end);
    start=end;
  }
  assert.equal(start,words.length,'Incomplete RGBA frame');
  return pixels;
}

// The adjacent Buffer can still be in the encoder pipe. Never patch it
// in place. Reject truncated, overlapping, unaligned or out-of-frame blocks.
export function restoreBlocks(data,previous){
  const bytes=previous.length;
  assert(bytes%4===0&&data.length&&data.length%4===0&&data.length<=Math.min(524288,bytes/16),'Invalid block size');
  const frame=Buffer.from(previous);
  let pos=0,next=0;
  while(pos<data.length){
    const start=data.readUInt32LE(pos)*4;
    pos+=4;
    const end=Math.min(start+256,bytes);
    assert(start%256===0&&start>=next&&start<bytes&&pos+end-start<=data.length,'Invalid frame block');
    data.copy(frame,start,pos,pos+end-start);
    next=end;
    pos+=end-start;
  }
  return frame;
}

// The caller owns an isolated job directory and provides only finalized scene inputs.
// No previous output, fixture path or project-specific layers are consulted here.
export async function renderStream({raw,job,assets,script,inputs,count,timing,makeAudio,mode='screen',reuseScreen=false,
  session,plan,accelerate=true,forceScreen=false,profile=false,signal,onProgress=()=>{},channels=2,workers=1,expected=null,record={},verifySource,start=performance.now()}){
  signal?.throwIfAborted();
  const pipeline=job.pipeline??defaultCodeVideoPipeline({mode:job.mode??'export'});
  assert.equal(pipeline.audio.sampleRate,codeVideoAudio.sampleRate);
  if(job.pipeline)assert.equal(channels,pipeline.audio.channels,'代码视频音频声道与运行时契约不一致');
  if(pipeline.runtimeInputs){
    assert(Array.isArray(inputs),'缺少代码视频运行时输入清单');
    assert.deepEqual([...inputs].sort(),[...pipeline.runtimeInputs.inputs].sort(),'代码视频运行时输入清单已变化');
  }
  const {width,height}=job.scene;
  const fps=timing?.fps??job.scene.fps;
  assert(Number.isFinite(fps)&&fps>0);
  assert([width,height,count].every(n=>Number.isSafeInteger(n)&&n>0));
  assert(width%2===0&&height%2===0&&[1,2].includes(channels));
  assert(['screen','opaque-canvas'].includes(mode));
  assert(Number.isInteger(workers)&&workers>=1&&workers<=Math.min(count,5));
  if(workers>1)assert(expected,'Parallel capture requires verified RGBA hashes');
  if(plan){
    assert(independentPlan(plan,job,assets,script)&&workers===1&&!expected&&mode==='screen'&&reuseScreen&&timing);
  }
  if(expected)assert(Array.isArray(expected)&&expected.length>=count&&expected.slice(0,count).every(v=>/^[0-9a-f]{64}$/.test(v)));
  // raw is a new per-job workspace, never the user's delivery directory.
  fs.mkdirSync(raw,{recursive:true});
  assert.equal(fs.readdirSync(raw).length,0,'Expected an empty render directory');
  const bytes=width*height*4,routes=[];
  const temp=path.join(raw,'partial.mp4'),out=path.join(raw,'output.mp4');
  const compare=reuseScreen&&mode==='screen'&&workers===1;
  const autoCanvas=!forceScreen&&job.mode==='export'&&!job.componentExport;
  const resample=workers===1&&job.mode==='export'&&fps>job.scene.fps;
  const pipelined=workers===1&&process.env.VIDBRICKS_RENDER_PACING!=='display'&&
    (mode==='opaque-canvas'||job.mode==='export');
  const hasVideo=job.mode==='export'&&assets instanceof Map&&
    [...assets.values()].some(([type])=>type.startsWith('video/'));
  const lookahead=accelerate&&hasVideo&&!!timing&&!job.componentExport;
  function upcoming(i,f){
    const frames=[];
    const stride=videoPlan?workers:1;
    // Each video page preloads just its next distinct position. The two
    // pages together need at most four decoders instead of six.
    const limit=stride===2?1:6;
    for(let j=i+stride;j<count&&j<=i+12*stride;j+=stride){
      const next=timing.frame(j);
      if(next!==(frames.at(-1)??f))frames.push(next);
      if(frames.length===limit)break;
    }
    return frames;
  }
  const deltaCanvas=accelerate&&!forceScreen&&!plan&&pipelined&&count>1&&bytes>=640*360*4&&bytes<=4096*2160*4;
  const tagged=(compare||resample||!!plan||deltaCanvas)&&process.platform==='darwin';
  const freshTag=Buffer.of(0),repeatTag=Buffer.of(1);
  const encoder=streamEncoder({raw,temp,width,height,count,fps,channels,tagged,
    expectedIdentity:pipeline.renderer?.identity?.encoder});
  record.encoder=encoder.name;
  record.renderer={...(record.renderer??{}),
    ...(pipeline.renderer?.identity?.shell?{shell:pipeline.renderer.identity.shell}:{}),
    encoder:encoder.identity};
  record.pipeline={contract:pipeline.contract,fingerprint:pipeline.fingerprint,
    ...(pipeline.runtimeInputs?{runtimeInputs:pipeline.runtimeInputs}: {})};
  const mixedAt=performance.now();
  await onProgress('mix',0,count);
  let audioBytes=0;
  async function prepareAudio(){
    const samples=await makeAudio();
    signal?.throwIfAborted();
    const audio=path.join(raw,'audio.wav'),digest=createHash('sha256');
    const blocks=samples[Symbol.asyncIterator]?samples:[samples];
    const length=Math.round(rate*count/fps)*channels;
    async function* soundtrack(){
      yield* blocks;
      if(timing&&fps!==job.scene.fps){
        const extra=length-Math.round(rate*job.scene.duration/job.scene.fps)*channels;
        if(extra>0)yield new Float32Array(extra);
      }
    }
    for await(const chunk of waveBlocks(soundtrack(),length,channels)){
      signal?.throwIfAborted();
      fs.appendFileSync(audio,chunk);
      digest.update(chunk);
      audioBytes+=chunk.length;
    }
    record.audioSha256=digest.digest('hex');
    record.mixMs=performance.now()-mixedAt;
  }
  // The audio decoder and isolated renderer read the same immutable bytes.
  // Join both before spawning the encoder, also on cancellation or failure.
  const audioReady=prepareAudio();
  if(accelerate&&hasVideo)void audioReady.catch(()=>{});
  else await audioReady;
  const launch=performance.now();
  const timings={duration:[],rss:[],writeMs:0,rawBytes:bytes*count,pngBytes:0};
  // Overlapping spans are not additive. Only collect detailed samples on request.
  if(profile)timings.frames=[];
  record.shots??={};
  record.actualSamples=(record.actualSamples??[]).filter(f=>f<count);
  if(plan)workers=resample&&plan.video?1:plan.workers;
  Object.assign(record,{workers,width,height,fps,mode,excerptFrames:count,channels,
    checkedFrames:expected?count:0,prepareMs:mixedAt-start,timings});
  const waiting=new Map(),hashes=[];
  async function receive(req,res){
    const i=Number(req.url.slice(1));
    assert.equal(req.url,'/'+i);
    const pending=waiting.get(i);
    assert(pending&&!pending.receiving);
    pending.receiving=true;
    const packed=req.headers['x-vb-runs']==='1';
    const length=Number(req.headers['content-length']);
    if(packed)assert(length>0&&length<=Math.min(524288,bytes/16));
    else assert.equal(length,bytes);
    // The browser has already copied this frame with getImageData. Its
    // upload no longer reads the canvas, so the next seek can safely start.
    pending.captured?.();
    const buf=Buffer.allocUnsafe(length);
    let offset=0;
    for await(const chunk of req){
      assert(offset+chunk.length<=length);
      offset+=chunk.copy(buf,offset);
    }
    assert.equal(offset,length);
    pending.bytes=packed?expandRuns(buf,bytes):buf;
    timings.canvasUploadBytes=(timings.canvasUploadBytes??0)+length;
    if(packed)record.packedFrames=(record.packedFrames??0)+1;
    res.writeHead(204);res.end();
  }
  let previous;
  // Only recycle the older of two frames. The adjacent frame may still be
  // in the encoder pipe, or be needed for a run of identical samples.
  let spare;
  // A mismatch in a few pixels rules out equality. A match still requires
  // the full SHA-256 comparison before deciding to repaint.
  const probes=new Array(8);
  function probe(pixels){
    let value=0;
    for(let i=1;i<=32;i++){
      const offset=4*Math.floor((pixels.length/4)*i/33);
      value=Math.imul(value^pixels.readUInt32LE(offset),16777619);
    }
    return value;
  }
  // The browser stays sequential. Offload large PNGs only after capture and
  // frame validation; the next seek can then overlap decoding and hashing.
  let decoder,pendingDecode;
  async function decode(encoded,retain=false){
    if(!decoder){
      decoder=new Worker(new URL('./screenshot-worker.mjs',import.meta.url),{workerData:{width,height},execArgv:[]});
      decoder.on('error',error=>pendingDecode?.reject(error));
      decoder.on('exit',()=>{
        pendingDecode?.reject(Error('截图解码线程已退出'));
        decoder=undefined;
      });
      decoder.on('message',data=>pendingDecode.resolve(data));
    }
    assert(!pendingDecode);
    pendingDecode=Promise.withResolvers();
    try{
      const transfers=[retain?null:encoded,spare].filter(b=>b&&b.byteLength===b.buffer.byteLength&&!isMarkedAsUntransferable(b.buffer));
      decoder.postMessage({encoded,spare},transfers.map(b=>b.buffer));
      spare=undefined;
      const {pixels,checksum}=await pendingDecode.promise;
      return {bytes:Buffer.from(pixels.buffer,pixels.byteOffset,pixels.byteLength),checksum};
    }finally{pendingDecode=undefined;}
  }
  let transport,renderer,lastPNG,replay;
  const resume=new WeakSet(),history=new WeakMap();
  // Arbitrary scripts must run on every source frame. Only an exact PNG
  // match after the validated screenshot can authorize reuse of its decode.
  const comparePNG=accelerate&&!compare&&pipelined&&!plan&&bytes<=4096*2160*4;
  let lastScreen;
  const videoPlan=plan?.video?plan:undefined;
  if(videoPlan)record.cachedFrames=record.capturedFrames=0;
  async function render(page,i,captured,prior){
    const t=performance.now(),slot={captured};
    waiting.set(i,slot);
    try{
      const paired=videoPlan&&workers===2;
      const f=(timing?timing.frame(i):i)+(job.componentExport?.offset??0);
      const key=!replay&&videoPlan?.videoKey?.(f,renderer);
      const cached=replay?replay.frames[i]:key&&videoPlan.cache.read(key);
      if(replay)assert(cached);
      const measured=cached?undefined:await page.evaluate(seekAndCapture,{f,index:i,width,height,
        mode:forceScreen?'screen':mode,reuseScreen:compare&&!paired,autoCanvas,profile,resume:resume.has(page),hasVideo,upcoming:lookahead?upcoming(i,f):undefined},transport);
      // A skipped seek leaves the browser on a different source frame.
      // Its previous markup must never authorize a repeat on the next miss.
      if(page){if(cached)resume.add(page);else resume.delete(page);}
      const route=cached?'screen':typeof measured==='string'?measured:measured.route;
      if(profile)timings.frames[i]={...measured?.metrics,evaluateMs:performance.now()-t};
      if(route==='blocks'||route==='same-canvas'){
        const last=await prior;
        assert(transport&&last&&!last.error&&last.i===i-1&&routes[i-1]==='canvas');
        routes[i]='canvas';
        if(route==='same-canvas'){
          record.reusedFrames=(record.reusedFrames??0)+1;
          return {i,repeat:true,bytes:last.bytes,ms:performance.now()-t};
        }
        assert(typeof measured.payload==='string'&&measured.payload.length<=699052);
        captured?.();
        const patch=Buffer.from(measured.payload,'base64');
        slot.bytes=restoreBlocks(patch,last.bytes);
        record.blockFrames=(record.blockFrames??0)+1;
        timings.canvasUploadBytes=(timings.canvasUploadBytes??0)+measured.payload.length;
      }
      if(route==='repeat'){
        if(prior)await prior;
        assert(compare&&previous);
        slot.bytes=previous;
        probes[i%8]=probes[(i-1)%8];
        record.reusedFrames=(record.reusedFrames??0)+1;
      }else if(route==='screen'){
        const capture=async()=>{
          const start=performance.now();
          const bytes=await page.screenshot({type:'png',optimizeForSpeed:true});
          if(profile){const m=timings.frames[i];m.screenshotMs=(m.screenshotMs??0)+performance.now()-start;}
          return bytes;
        };
        // The first readback flushes the compositor for each newly visible
        // decoder. Never cache or encode that potentially empty surface.
        if(measured?.prime){
          timings.pngBytes+=(await capture()).byteLength;
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          signal?.throwIfAborted();
          record.primedFrames=(record.primedFrames??0)+1;
        }
        let encoded=cached||await capture();
        if(cached)record.cachedFrames++;
        else{
          timings.pngBytes+=encoded.byteLength;
          if(videoPlan)record.capturedFrames++;
        }
        const buffered=!cached&&await page.evaluate(frame=>{
          if(document.body.dataset.frame!==String(frame))throw Error('wrong frame '+frame);
          return !!document.querySelector('#stage [data-vb-ahead],#stage [data-vb-held]');
        },f);
        // The preceding frame owns the decoder and repeat buffers until done.
        // Buffered video may need a second screenshot before the page moves.
        if(prior){
          const last=await prior;
          if(last.error)throw last.error;
        }
        signal?.throwIfAborted();
        const checkVideo=buffered&&(compare||hasVideo);
        if(comparePNG&&!checkVideo&&lastScreen?.i===i-1&&lastScreen.png.equals(encoded)){
          routes[i]='screen';
          record.identicalScreens=(record.identicalScreens??0)+1;
          lastScreen.i=i;
          return {i,repeat:true,bytes:lastScreen.bytes,ms:performance.now()-t};
        }
        const decoding=performance.now();
        if(captured&&width*height>=1280*720&&!checkVideo&&count>1){
          captured();
          Object.assign(slot,await decode(encoded,!!videoPlan||comparePNG));
          record.offloadedFrames=(record.offloadedFrames??0)+1;
        }else slot.bytes=screenshotPixels(encoded,width,height,spare);
        if(profile)timings.frames[i].decodeAndWorkerHashMs=performance.now()-decoding;
        if(compare||checkVideo){
          // Each parallel page can retain its own old texture. Its last
          // screenshot may not have reached the ordered encoder yet.
          const recent=paired?history.get(page)??[]:hashes;
          let sample=paired?undefined:probe(slot.bytes);
          if(paired)slot.checksum=hash(slot.bytes);
          if(buffered&&(paired||probes.includes(sample))){
            slot.checksum??=hash(slot.bytes);
            if((hasVideo||slot.checksum!==hashes[i-1])&&recent.includes(slot.checksum,Math.max(0,recent.length-8))){
              await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
              encoded=await capture();
              timings.pngBytes+=encoded.byteLength;
              slot.bytes=screenshotPixels(encoded,width,height);
              assert.equal(await page.evaluate(()=>document.body.dataset.frame),String(f));
              slot.checksum=hash(slot.bytes);
              if(!paired)sample=probe(slot.bytes);
              record.recheckedFrames=(record.recheckedFrames??0)+1;
            }
          }
          if(paired){
            recent.push(slot.checksum);
            if(recent.length>8)recent.shift();
            history.set(page,recent);
            if(key&&!cached)slot.png=encoded;
          }else probes[i%8]=sample;
        }
        if(comparePNG)lastScreen={i,bytes:slot.bytes,png:Buffer.from(encoded.buffer,encoded.byteOffset,encoded.byteLength)};
        if(compare&&!paired){
          if(videoPlan)lastPNG=encoded;
          spare=previous;
          previous=slot.bytes;
        }
      }
      if(!paired&&key&&!cached&&lastPNG)videoPlan.cache.put(key,lastPNG,renderer);
      if(routes[i]===undefined)routes[i]=route==='repeat'?'screen':route;
      assert(slot.bytes);
      return {i,checksum:slot.checksum,repeat:route==='repeat',bytes:slot.bytes,ms:performance.now()-t,
        ...(slot.png?{key,png:slot.png}:{})};
    }catch(error){captured?.({error});return {error}}
    finally{waiting.delete(i);captured?.();}
  }
  let independent;
  function schedule(page,i,prior){
    if(i>=count)return null;
    if(independent)return independent.schedule(page,i);
    // A higher output rate can map consecutive samples to the very same
    // project frame. Keep the presentation timestamps, not another seek.
    if(resample&&i>0&&timing.frame(i)===timing.frame(i-1)){
      const done=prior.then(frame=>{
        if(frame.error)return frame;
        routes[i]=routes[i-1];
        probes[i%8]=probes[(i-1)%8];
        record.reusedFrames=(record.reusedFrames??0)+1;
        return {i,repeat:true,bytes:frame.bytes,ms:0};
      });
      return {captured:done,done};
    }
    if(!pipelined||videoPlan&&workers===2){
      const done=render(page,i);
      return {captured:done,done};
    }
    const {promise:captured,resolve}=Promise.withResolvers();
    return {captured,done:render(page,i,resolve,prior)};
  }
  let child,closed,deadline,stderr='';
  const stop=()=>{child?.stdin.destroy();child?.kill();};
  // Count stalled capture/encoding time, excluding user-initiated pauses.
  const arm=()=>{
    clearTimeout(deadline);
    deadline=setTimeout(()=>{stderr+='Encoder timed out';stop();},360000);
    deadline.unref();
  };
  signal?.addEventListener('abort',stop,{once:true});
  try{
    const offlineFrames=mode==='screen'&&job.mode==='export'&&process.env.VIDBRICKS_RENDER_PACING!=='display';
    const input=profile||lookahead?{...job,profile,lookahead}:job;
    const secondPage=plan&&workers===2?(videoPlan?'video':'independent'):false;
    async function encode({page,info,peer}){
      signal?.throwIfAborted();
      const newPage=()=>openPage(page.browserContext(),page.url(),job.scene);
      const pages=[page];
      renderer=info.renderer.shell;
      if(plan){
        if(peer)pages.push(peer);
        record.workers=workers=pages.length;
        if(!videoPlan)independent=plannedFrames({plan,info,width,height,timing,record,profile,signal,
          async decode(encoded,recycle){
            if(width*height<1280*720||count<8)return {bytes:screenshotPixels(encoded,width,height,recycle)};
            spare=recycle;
            const frame=await decode(encoded,true);
            record.offloadedFrames=(record.offloadedFrames??0)+1;
            return frame;
          }});
      }else pages.push(...await Promise.all(Array.from({length:workers-1},newPage)));
      if(deltaCanvas)transport=await page.evaluateHandle(()=>({}));
      record.retried=[];
      // A paired page returns one fully validated frame and never advances
      // before the ordered consumer asks. Bound the warm-up to those two
      // frames while the host finishes mixing and starts the encoder.
      const first=videoPlan&&workers===2?pages.map((page,i)=>schedule(page,i)):undefined;
      await audioReady;
      signal?.throwIfAborted();
      child=spawn(encoder.command,encoder.args,{windowsHide:true,stdio:['pipe','ignore','pipe']});
      arm();
      child.stderr.on('data',b=>{stderr+=b});
      let failed;
      child.stdin.on('error',err=>{failed=err});
      child.on('error',err=>{failed=err});
      closed=new Promise(resolve=>child.once('close',resolve));
      record.browser=info;
      const t=performance.now();
      timings.startupMs=t-launch;
      // One outstanding slot per page plus the frame being written. No unbounded reordering queue.
      const slots=first??pages.map((page,i)=>schedule(page,i));
      for(let i=0;i<count;i++){
        const k=i%workers;
        const current=slots[k];
        const ready=await current.captured;
        signal?.throwIfAborted();
        if(ready?.error)throw ready.error;
        slots[k]=schedule(pages[k],i+workers,current.done);
        let frame=await current.done;
        signal?.throwIfAborted();
        if(frame.error)throw frame.error;
        if(independent){
          independent.consume(frame);
          routes[i]='screen';
          signal?.throwIfAborted();
        }
        assert.equal(frame.i,i);
        if(frame.png)videoPlan.cache.put(frame.key,frame.png,renderer);
        timings.duration.push(frame.ms);
        const target=expected?.[i];
        const hashing=performance.now();
        let checksum=frame.repeat?hashes[i-1]:frame.checksum??hash(frame.bytes);
        if(profile)(timings.frames[i]??={}).mainHashMs=performance.now()-hashing;
        if(workers===1&&target)assert.equal(checksum,target,'Sequential render mismatch at '+i);
        if(target&&checksum!==target){
          // Confirm a history-sensitive render on an independent page. Never substitute old pixels.
          const retry=await newPage();
          try{
            const fresh=await render(retry,i);
            if(fresh.error)throw fresh.error;
            assert.equal(hash(fresh.bytes),target,'Fresh page also differs at '+i);
            let n=0,max=0,x0=width,x1=0,y0=height,y1=0;
            for(let j=0;j<bytes;j+=4){
              if(frame.bytes.readUInt32LE(j)===fresh.bytes.readUInt32LE(j))continue;
              const x=j/4%width,y=Math.floor(j/4/width);
              n++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
              for(let c=0;c<4;c++)max=Math.max(max,Math.abs(frame.bytes[j+c]-fresh.bytes[j+c]));
            }
            const delta={i,n,max,x0,x1,y0,y1,checksum};
            record.retried.push(delta);
            console.log('Redrawn',delta);
            frame=fresh;checksum=hash(frame.bytes);
          }finally{await retry.close()}
        }
        hashes.push(checksum);
        if(record.actualSamples.includes(i))record.shots[i]=checksum;
        if(failed)throw failed;
        const writing=performance.now();
        // The macOS encoder retains the prior RGBA input. Only reuse an
        // explicit repeat, never a probe match. FFmpeg requires full frames.
        if(tagged&&!frame.repeat)child.stdin.write(freshTag);
        const payload=tagged&&frame.repeat?repeatTag:frame.bytes;
        await new Promise((ok,bad)=>child.stdin.write(payload,e=>e?bad(e):ok()));
        const writeMs=performance.now()-writing;
        timings.writeMs+=writeMs;
        if(profile)timings.frames[i].writeMs=writeMs;
        clearTimeout(deadline);
        await onProgress('frames',i+1,count);
        arm();
        if(i%Math.max(1,Math.round(fps))===0||i===count-1)timings.rss.push(sampleTree());
      }
      signal?.throwIfAborted();
      clearTimeout(deadline);
      await onProgress('encode',count,count);
      arm();
      child.stdin.end();
      timings.loopMs=performance.now()-t;
      const exitCode=await closed;
      signal?.throwIfAborted();
      assert.equal(exitCode,0,stderr||'Encoder failed');
      const end=performance.now();
      timings.drainMs=end-t-timings.loopMs;
      timings.peakSampledTreeMiB=timings.rss.every(Number.isFinite)?Math.max(...timings.rss):null;
      record.renderMs=end-mixedAt;
      record.elapsedMs=end-start;
    }
    if(videoPlan?.replay&&workers===1){
      replay=await videoPlan.replay(checkedRenderer(job).shellInfo,timing,signal);
    }
    if(replay){
      const {renderer:shell}=replay;
      await encode({info:{browser:shell.browserVersion,renderer:{shell},cached:true,reused:false,
        readyMs:Math.round(performance.now()-launch)}});
    }else await withPage({job:input,assets,script,receive,offlineFrames,session,secondPage},encode);
    const verifying=performance.now();
    const streams=await encoder.verify(signal);
    timings.verifyMs=performance.now()-verifying;
    await verifySource?.();
    signal?.throwIfAborted();
    record.routes={canvas:routes.filter(x=>x==='canvas').length,screen:routes.filter(x=>x==='screen').length};
    assert.equal(routes.length,count);
    record.tempBytes=audioBytes;
    record.routesByFrame=routes;
    record.peakScratchBytes=audioBytes+fs.statSync(temp).size;
    record.outputBytes=fs.statSync(temp).size;
    record.beforePublishMs=performance.now()-start;
    save(path.join(raw,'rgba-hashes.json'),hashes);
    save(path.join(raw,'decoded.json'),{streams});
    save(path.join(raw,'render.json'),record);
    fs.renameSync(temp,out);
    return record;
  }finally{
    clearTimeout(deadline);
    signal?.removeEventListener('abort',stop);
    child?.stdin.destroy();
    independent?.close();
    await audioReady.catch(()=>{});
    await decoder?.terminate();
    if(closed)await closed;
    fs.rmSync(temp,{force:true});
    if(stderr)console.error(stderr);
  }
}
