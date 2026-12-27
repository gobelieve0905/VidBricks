import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import {rate} from './pcm.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {toolCache,windowsEncoder,fileDigest} from './prepare.mjs';
import path from 'node:path';
import {rendererContract,assertRendererIdentity,assertUsableRendererIdentity} from './renderer-contract.mjs';

// The signed app carries a native helper. Development CLI builds go to a
// user-owned cache, even when the CLI lives in a read-only installation.
export function macEncoder() {
  const packaged=path.join(import.meta.dirname,'encode-stream');
  if(fs.statSync(packaged,{throwIfNoEntry:false})?.isFile())return packaged;
  const swift=path.join(import.meta.dirname,'encode.swift');
  const digest=createHash('sha256').update(fs.readFileSync(swift)).digest('hex').slice(0,20);
  const cache=toolCache();
  const encoder=path.join(cache,'encode-stream-'+process.arch+'-'+digest);
  if(!fs.existsSync(encoder)){
    fs.mkdirSync(cache,{recursive:true,mode:0o700});
    const tmp=fs.mkdtempSync(path.join(cache,'compile-'));
    try{
      const binary=path.join(tmp,'encode');
      execFileSync('/usr/bin/swiftc',['-O',swift,'-o',binary],{timeout:120000});
      fs.renameSync(binary,encoder);
    }finally{fs.rmSync(tmp,{recursive:true,force:true});}
  }
  return encoder;
}

export function encoderIdentity() {
  if(process.platform==='darwin') {
    const executable=macEncoder();
    return {id:rendererContract.encoder.darwin.id,version:rendererContract.encoder.darwin.version,
      sha256:fileDigest(executable),source:fs.statSync(path.join(import.meta.dirname,'encode-stream'),{throwIfNoEntry:false})?.isFile()?'packaged':'compiled',available:true};
  }
  if(process.platform==='win32') {
    const tools=windowsEncoder();
    const sha256=fileDigest(tools.executable),probeSha256=fileDigest(tools.probe);
    return {id:rendererContract.encoder.win32.id,version:tools.version,sha256,probeSha256,
      expectedSha256:tools.executableSha256,expectedProbeSha256:tools.probeSha256,
      source:'managed',available:true,verified:sha256===tools.executableSha256&&probeSha256===tools.probeSha256};
  }
  throw Error('视频编码支持 macOS 和 Windows x64');
}

const inspect=promisify(execFile);

// A pipe failure often arrives before the encoder's diagnostic and exit code.
// Always drain stderr before reporting it. Only the encoder spawned for this
// job is owned here. A cancel must keep its original reason.
export function encoderInput(child,name,signal){
  let stderr='',failed,deadline,exited=false;
  const stop=()=>{
    child.stdin?.destroy();
    if(!exited&&!child.killed)child.kill();
  };
  const watch=()=>{
    clearTimeout(deadline);
    deadline=setTimeout(()=>{failed=Error('编码器长时间无响应');stop();},360000);
    deadline.unref();
  };
  const fail=error=>{failed??=error;};
  child.stdin?.on('error',fail);
  child.on('error',fail);
  child.stderr?.on('error',fail).setEncoding('utf8').on('data',part=>{stderr=(stderr+part).slice(-16384);});
  const closed=new Promise(resolve=>child.once('close',(code,reason)=>{
    exited=true;
    clearTimeout(deadline);
    resolve({code,reason});
  }));
  signal?.addEventListener('abort',stop,{once:true});
  if(signal?.aborted)stop();
  else watch();
  async function check(stage,error){
    if(error)child.stdin?.destroy();
    const {code,reason}=await closed;
    signal?.throwIfAborted();
    if(!error&&!failed&&code===0)return;
    const cause=failed??error;
    const detail=stderr.trim()||cause?.message||reason||'进程提前退出';
    throw Error(name+' '+stage+'失败（'+(reason??code)+'） '+detail,{cause});
  }
  return {
    async write(index,bytes,tag){
      signal?.throwIfAborted();
      try{
        if(failed)throw failed;
        if(tag)child.stdin.write(tag);
        await new Promise((ok,bad)=>child.stdin.write(bytes,e=>e?bad(e):ok()));
      }catch(error){await check('写入第 '+index+' 帧',error);}
    },
    async progress(callback,...args){
      // Exclude user pauses from the encoder stall deadline.
      clearTimeout(deadline);
      await callback(...args);
      signal?.throwIfAborted();
      if(!exited)watch();
    },
    async finish(){
      signal?.throwIfAborted();
      child.stdin?.end();
      await check('封装视频');
    },
    async close(){
      signal?.removeEventListener('abort',stop);
      clearTimeout(deadline);
      stop();
      await closed;
    }
  };
}

// Both backends consume tightly packed RGBA frames and the exact same PCM mix.
// The Windows backend is an external process. Never search a project's PATH.
export function streamEncoder({raw,temp,width,height,count,fps,channels,tagged=false,expectedIdentity}) {
  let command,args,probe,probeArgs,name;
  const identity=assertUsableRendererIdentity(encoderIdentity(),'视频编码器');
  assertRendererIdentity(expectedIdentity,identity,'视频编码器');
  if(process.platform==='darwin') {
    name=rendererContract.encoder.darwin.id;
    command=probe=macEncoder();
    args=[raw,temp,width,height,count,fps,tagged?'--rgba-tagged':'--rgba'].map(String);
    probeArgs=['--inspect',temp];
  } else if(process.platform==='win32') {
    const tools=windowsEncoder();
    name='FFmpeg '+tools.version;
    command=tools.executable;
    probe=tools.probe;
    // EOF terminates the video input. -frames:v would cut off trailing audio.
    args=['-nostdin','-hide_banner','-loglevel','error','-xerror','-n',
      '-f','rawvideo','-pixel_format','rgba','-video_size',width+'x'+height,'-framerate',String(fps),'-i','pipe:0',
      '-i',path.join(raw,'audio.wav'),'-map','0:v:0','-map','1:a:0',
      '-filter_threads','2','-vf','scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
      '-c:v','libx264','-crf','16','-preset','veryfast','-threads','4','-bf','0',
      '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-pix_fmt','yuv420p',
      '-c:a','aac','-b:a','192k','-ar',String(rate),'-ac',String(channels),
      '-movie_timescale',String(rate),'-movflags','+faststart+write_colr',temp];
    probeArgs=['-v','error','-threads','4','-count_frames','-show_streams','-of','json',temp];
  } else throw Error('视频编码支持 macOS 和 Windows x64');
  return {name,command,args,identity,async verify(signal) {
    const {stdout,stderr}=await inspect(probe,probeArgs,{signal,windowsHide:true,timeout:360000,encoding:'utf8'});
    if(stderr.trim())throw Error('成片检查失败 '+stderr.trim());
    const {streams}=JSON.parse(stdout);
    const v=streams.find(x=>x.codec_type==='video'),a=streams.find(x=>x.codec_type==='audio');
    assert.equal(streams.length,2);
    assert.deepEqual([v.codec_name,v.width,v.height,+v.nb_frames,v.color_space],
      ['h264',width,height,count,'bt709']);
    const [num,den]=v.avg_frame_rate.split('/').map(Number);
    assert(Math.abs(num/den-fps)<.001,'成片帧率与工程不符 '+v.avg_frame_rate);
    assert.deepEqual([a.codec_name,+a.sample_rate,a.channels],['aac',rate,channels]);
    if(process.platform==='win32') {
      assert.equal(+v.nb_read_frames,count);
      assert(+a.nb_read_frames>0);
    }
    for(const s of [v,a])assert(Math.abs(+s.duration-count/fps)<.001,'音视频时长与工程不符 '+s.duration);
    return streams;
  }};
}
