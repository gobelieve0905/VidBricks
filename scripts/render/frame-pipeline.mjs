import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {openPage,withPage,sampleTree} from './browser.mjs';
import {wave,rate} from './pcm.mjs';
import {seekAndCapture} from './surface.mjs';

const save=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const hash=buf=>createHash('sha256').update(buf).digest('hex');

// The caller owns an isolated job directory and provides only finalized scene inputs.
// No previous output, fixture path or project-specific layers are consulted here.
export async function renderStream({raw,job,assets,script,count,makeAudio,mode='screen',
  signal,onProgress=()=>{},channels=2,workers=1,expected=null,record={},verifySource,start=performance.now()}){
  signal?.throwIfAborted();
  const {width,height,fps}=job.scene;
  assert.equal(process.platform,'darwin');
  assert([width,height,fps,count].every(n=>Number.isSafeInteger(n)&&n>0));
  assert(width%2===0&&height%2===0&&[1,2].includes(channels));
  assert(['screen','opaque-canvas'].includes(mode));
  assert(Number.isInteger(workers)&&workers>=1&&workers<=Math.min(count,5));
  if(workers>1)assert(expected,'Parallel capture requires verified RGBA hashes');
  if(expected)assert(Array.isArray(expected)&&expected.length>=count&&expected.slice(0,count).every(v=>/^[0-9a-f]{64}$/.test(v)));
  // raw is a new per-job workspace, never the user's delivery directory.
  fs.mkdirSync(raw,{recursive:true});
  assert.equal(fs.readdirSync(raw).length,0,'Expected an empty render directory');
  const bytes=width*height*4,routes=[];
  const here=import.meta.dirname;
  const cache=path.join(here,'.cache');
  fs.mkdirSync(cache,{recursive:true});
  const encoder=path.join(cache,'encode-stream'),swift=path.join(here,'encode.swift');
  if(!fs.existsSync(encoder)||fs.statSync(encoder).mtimeMs<fs.statSync(swift).mtimeMs){
    const tmp=fs.mkdtempSync(path.join(cache,'compile-'));
    try{
      const binary=path.join(tmp,'encode');
      execFileSync('swiftc',['-O',swift,'-o',binary]);
      fs.renameSync(binary,encoder);
    }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  const mixedAt=performance.now();
  await onProgress('mix',0,count);
  const samples=await makeAudio();
  signal?.throwIfAborted();
  assert.equal(samples.length,Math.round(rate*count/fps)*channels);
  const audio=wave(samples,channels);
  fs.writeFileSync(path.join(raw,'audio.wav'),audio);
  const launch=performance.now();
  const timings={duration:[],rss:[],writeMs:0,rawBytes:bytes*count,pngBytes:0};
  record.shots??={};
  record.actualSamples=(record.actualSamples??[]).filter(f=>f<count);
  Object.assign(record,{workers,width,height,fps,mode,excerptFrames:count,channels,
    checkedFrames:expected?count:0,audioSha256:hash(audio),mixMs:launch-mixedAt,prepareMs:mixedAt-start,timings});
  const temp=path.join(raw,'partial.mp4'),out=path.join(raw,'output.mp4');
  const waiting=new Map(),hashes=[];
  async function receive(req,res){
    const i=Number(req.url.slice(1));
    assert.equal(req.url,'/'+i);
    const pending=waiting.get(i);
    assert(pending&&!pending.receiving);
    pending.receiving=true;
    assert.equal(Number(req.headers['content-length']),bytes);
    const buf=Buffer.allocUnsafe(bytes);
    let offset=0;
    for await(const chunk of req){
      assert(offset+chunk.length<=bytes);
      offset+=chunk.copy(buf,offset);
    }
    assert.equal(offset,bytes);
    pending.bytes=buf;
    res.writeHead(204);res.end();
  }
  async function render(page,i){
    const t=performance.now(),slot={};
    waiting.set(i,slot);
    try{
      const route=await page.evaluate(seekAndCapture,{f:i,width,height,mode});
      if(route==='screen'){
        const encoded=await page.screenshot({type:'png',optimizeForSpeed:true});
        const image=PNG.sync.read(Buffer.from(encoded));
        assert.deepEqual([image.width,image.height],[width,height]);
        slot.bytes=image.data;
        assert.equal(await page.evaluate(()=>document.body.dataset.frame),String(i));
      }
      if(routes[i]===undefined)routes[i]=route;
      assert(slot.bytes);
      return {i,bytes:slot.bytes,ms:performance.now()-t};
    }catch(error){return {error}}
    finally{waiting.delete(i)}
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
    await withPage({job,assets,script,receive},async({page,info})=>{
      signal?.throwIfAborted();
      const newPage=()=>openPage(page.browser(),page.url());
      const pages=[page,...await Promise.all(Array.from({length:workers-1},newPage))];
      record.retried=[];
      child=spawn(encoder,[raw,temp,width,height,count,fps,'--rgba'].map(String),
        {stdio:['pipe','ignore','pipe']});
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
      const slots=pages.map((p,i)=>i<count?render(p,i):null);
      for(let i=0;i<count;i++){
        const k=i%workers;
        let frame=await slots[k];
        signal?.throwIfAborted();
        if(frame.error)throw frame.error;
        assert.equal(frame.i,i);
        slots[k]=i+workers<count?render(pages[k],i+workers):null;
        timings.duration.push(frame.ms);
        const target=expected?.[i];
        let checksum=hash(frame.bytes);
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
        await new Promise((ok,bad)=>child.stdin.write(frame.bytes,e=>e?bad(e):ok()));
        timings.writeMs+=performance.now()-writing;
        clearTimeout(deadline);
        await onProgress('frames',i+1,count);
        arm();
        if(i%fps===0||i===count-1)timings.rss.push(sampleTree());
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
      timings.peakSampledTreeMiB=Math.max(...timings.rss);
      record.renderMs=end-mixedAt;
      record.elapsedMs=end-start;
    });
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',temp]));
    const v=streams.find(x=>x.codec_type==='video'),a=streams.find(x=>x.codec_type==='audio');
    assert.deepEqual([v.codec_name,v.width,v.height,+v.nb_frames,v.avg_frame_rate,v.color_space],
      ['h264',width,height,count,fps+'/1','bt709']);
    assert.deepEqual([a.codec_name,+a.sample_rate,a.channels],['aac',rate,channels]);
    for(const s of [v,a])assert(Math.abs(+s.duration-count/fps)<.001);
    await verifySource?.();
    signal?.throwIfAborted();
    record.routes={canvas:routes.filter(x=>x==='canvas').length,screen:routes.filter(x=>x==='screen').length};
    assert.equal(routes.length,count);
    record.tempBytes=audio.length;
    record.routesByFrame=routes;
    record.peakScratchBytes=audio.length+fs.statSync(temp).size;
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
    if(closed)await closed;
    fs.rmSync(temp,{force:true});
    if(stderr)console.error(stderr);
  }
}
