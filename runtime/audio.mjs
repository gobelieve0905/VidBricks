import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setImmediate} from 'node:timers/promises';
import {rate} from '../scripts/render/pcm.mjs';
import {validateProject} from './src/contract.mjs';
import {assetUrl} from './src/scene.mjs';
import {codeVideoAudio} from '../src/code-video-pipeline.mjs';
import {privateTempDirectory} from '../src/state.mjs';

const run=promisify(execFile);
const formats='mov,matroska,webm,wav,flac,mp3,ogg,aac';
const limit=256*1024*1024;

// Use seekable snapshot bytes (including MP4 with a trailing moov atom).
// Only local demuxers are allowed. A missing stream is valid only on a video.
async function decode(data,signal,type) {
  if(process.env.VIDBRICKS_AUDIO!=='ffmpeg') {
    const {readPcm,browserAudio}=await import('../scripts/render/read-audio.mjs');
    return readPcm(data)??browserAudio(data,signal,type);
  }
  const dir=privateTempDirectory('vidbricks-audio-');
  try {
    const file=path.join(dir,'media');
    await fs.writeFile(file,data,{signal});
    const input=['-v','error','-protocol_whitelist','file','-format_whitelist',formats,'-i',file];
    const options={signal,timeout:90000};
    const probe=await run('ffprobe',[...input,'-select_streams','a:0','-show_entries','stream=index','-of','csv=p=0'],options);
    if (!probe.stdout.trim()) return null;
    const {stdout}=await run('ffmpeg',['-nostdin','-xerror','-copyts','-start_at_zero',...input,
      '-map','0:a:0','-af','aresample='+codeVideoAudio.sampleRate+':async=1:first_pts=0','-ac',String(codeVideoAudio.channels),'-f','f32le','pipe:1'],
      {...options,encoding:'buffer',maxBuffer:limit});
    if (!stdout.length || stdout.length%8) throw Error('无有效音频采样');
    return new Float32Array(stdout.buffer,stdout.byteOffset,stdout.length/4);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}

// One bounded cache per editor. Only source samples are shared: every mix
// still evaluates the current timing, solo, volume and mute state in order.
export function sessionDecoder(read=decode,budget=64*1024*1024){
  const entries=new Map();
  let bytes=0;
  return async (data,signal,type)=>{
    signal?.throwIfAborted();
    const key=[process.env.VIDBRICKS_AUDIO,type,createHash('sha256').update(data).digest('hex')].join(':');
    if(entries.has(key)){
      const pcm=entries.get(key);
      entries.delete(key);
      entries.set(key,pcm);
      return pcm;
    }
    const pcm=await read(data,signal,type);
    signal?.throwIfAborted();
    // Concurrent previews can finish decoding the same asset independently.
    if(!entries.has(key)&&(pcm?.byteLength??0)<=budget){
      while(entries.size>=128||bytes+(pcm?.byteLength??0)>budget){
        const oldest=entries.keys().next().value;
        bytes-=entries.get(oldest)?.byteLength??0;
        entries.delete(oldest);
      }
      entries.set(key,pcm);
      bytes+=pcm?.byteLength??0;
    }
    return pcm;
  };
}

// Advance continuously within the same phase as sourceTime(). A held video
// frame has no further samples. Never interpolate across a loop boundary.
export function videoInterval(row,at) {
  const c=row.clock;
  if (!c || c.mode==='source' || c.mode==='custom' || c.mode==='loop') return [0,1];
  let t=at-row.cutIn,span=c.span,length=c.length;
  if (c.mode==='hold') return [0,t<span?1:0];
  if (c.mode==='adaptive') {
    if (t<c.enter) { span=c.source.enter; length=c.enter; }
    else if (t>=c.length-c.exit) { t-=c.length-c.exit; span=c.source.exit; length=c.exit; }
    else { t-=c.enter; span=c.middle; length=c.mapped; if(t>=length)return [0,0]; }
  }
  return [(t*span%length)/length,span/length];
}

// Units are interleaved signed 16-bit scale until the common WAV writer clips once.
export function addFrame(out,pcm,at,fps,{position,speed=1,gain,loop=false},offset=0,measure=false) {
  let peak=0;
  const start=Math.round(at*rate/fps),end=Math.round((at+1)*rate/fps);
  const frames=pcm.length/2;
  const origin=position*rate/fps+(start-at*rate/fps)*speed;
  for (let i=start;i<end;i++) {
    let cursor=origin+(i-start)*speed;
    if (loop) cursor%=frames;
    if (cursor<0 || cursor>=frames) continue;
    const a=Math.floor(cursor),b=a+1<frames?a+1:loop?0:a;
    const t=cursor-a;
    for (let ch=0;ch<2;ch++){
      const value=(pcm[2*a+ch]*(1-t)+pcm[2*b+ch]*t)*gain*32768;
      out[(i-offset)*2+ch]+=value;
      if(measure)peak=Math.max(peak,Math.abs(value));
    }
  }
  return peak;
}

// Absolute frame and sample clocks survive block boundaries, including at
// frame rates that do not divide 48 kHz. Only the output index is rebased.
export async function* mixChunks({job,registry,assets},{signal,solo=[],decoder=decode,blockFrames,onTrack,from=0,to}={}) {
  const {duration,fps,id}=job.scene;
  const pipeline=job.pipeline;
  if(pipeline && (pipeline.audio.sampleRate!==codeVideoAudio.sampleRate || pipeline.audio.channels!==codeVideoAudio.channels))
    throw Error('代码视频音频管线与运行时契约不一致');
  const bound=validateProject(registry,job.manifest,job.values).get(id);
  const block=blockFrames??Math.round(fps*15);
  if(!Number.isSafeInteger(block)||block<1||Math.ceil(rate*Math.min(block,duration)/fps)*8>limit)
    throw Error('单个混音分段超过本机缓冲区上限（256 MiB）');
  const silent=!bound.graph.all.some(n=>n.audio||n.component==='Video'||n.content?.asset?.options.some(o=>o.kind==='video'));
  const decoded=new Map();
  let bytes=0;
  for(let start=from;start<(to??duration);start+=block){
    signal?.throwIfAborted();
    const end=Math.min(to??duration,start+block),offset=Math.round(start*rate/fps);
    const out=new Float32Array(2*(Math.round(end*rate/fps)-offset));
    if(!silent)for(let at=start;at<end;at++){
      if (at%60===0) await setImmediate(undefined,{signal});
      const sourceFrame=at+(job.componentExport?.offset??0);
      const {cues,visuals}=bound.audioFrame(sourceFrame,job.componentExport?.ids??solo);
      const tracks=cues.map(c=>({id:c.id,asset:c.asset,position:sourceFrame-c.start+c.trimBefore,gain:c.volume,loop:c.loop}));
      for (const {row,input} of visuals) {
        if (input.mediaFrame===undefined || !input.props.volume) continue;
        const [fraction,speed]=videoInterval(row,sourceFrame);
        if (speed) tracks.push({id:row.id,video:true,asset:input.asset,position:input.mediaFrame+fraction,
          speed,gain:input.props.volume/100});
      }
      for (const track of tracks) {
        try {
          const url=assetUrl(track.asset);
          if (!decoded.has(url)) {
            const pcm=await decoder(assets.get(url)[1],signal,assets.get(url)[0]);
            bytes+=pcm?.byteLength??0;
            if (bytes>limit) throw Error('解码素材合计超过 256 MiB');
            decoded.set(url,pcm);
          }
          const pcm=decoded.get(url);
          if (pcm) {
            const peak=addFrame(out,pcm,at,fps,track,offset,!!onTrack);
            onTrack?.(track.id,at,peak);
          }
          else if (!track.video) throw Error('素材缺少音轨');
        } catch (cause) {
          throw Error([id,'帧 '+at,track.id,track.asset,cause.message].join(' / '),{cause});
        }
      }
    }
    yield out;
  }
}

export async function mixAudio(snapshot,options={}){
  const blocks=mixChunks(snapshot,{...options,blockFrames:snapshot.job.scene.duration});
  return (await blocks.next()).value;
}
