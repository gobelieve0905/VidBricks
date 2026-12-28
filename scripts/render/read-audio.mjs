import {withPage} from './browser.mjs';
import {rate} from './pcm.mjs';

const limit=256*1024*1024;
// Direct PCM for generated cues and 48 kHz PCM16 WAV imports. Use the same
// equal-power mono pan law as the reference mixer.
export function readPcm(data) {
  if(data.length<44||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,16)!=='WAVEfmt '||
    data.readUInt16LE(20)!==1||data.readUInt32LE(24)!==rate||data.readUInt16LE(34)!==16)return;
  const n=data.readUInt16LE(22);
  if(n!==1&&n!==2)return;
  for(let p=12;p+8<=data.length;) {
    const size=data.readUInt32LE(p+4);
    if(p+8+size>data.length)return;
    if(data.toString('ascii',p,p+4)==='data') {
      const count=size/(2*n);
      if(!Number.isInteger(count)||!count)return;
      if(count*8>limit)throw Error('音频解码超过 256 MiB');
      const pcm=new Float32Array(count*2);
      for(let i=0;i<count;i++) {
        const a=p+8+i*2*n;
        const left=data.readInt16LE(a)/32768;
        pcm[i*2]=n===1?left*Math.SQRT1_2:left;
        pcm[i*2+1]=n===1?pcm[i*2]:data.readInt16LE(a+2)/32768;
      }
      return pcm;
    }
    p+=8+size+(size%2);
  }
}

// The isolated page receives only one immutable media resource. Binary PCM
// travels through the render transport instead of expanding a long soundtrack into JSON.
async function readTrack({video,rate,limit}) {
  const context=new OfflineAudioContext(2,1,rate);
  let decoded;
  try {
    const response=await fetch('/media');
    decoded=await context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    if(video) {
      const element=document.createElement('video');
      element.muted=true;element.preload='metadata';
      try {
        await new Promise((ok,bad)=>{
          const timer=setTimeout(()=>bad(error),10000);
          element.onloadedmetadata=()=>{clearTimeout(timer);ok();};
          element.onerror=()=>{clearTimeout(timer);bad(error);};
          element.src='/media';
        });
        const tracks=element.captureStream();
        const sound=tracks.getAudioTracks().length;
        for(const track of tracks.getTracks())track.stop();
        if(!sound)return 'silent';
      } finally { element.removeAttribute('src');element.load(); }
    }
    throw error;
  }
  const count=decoded.length;
  if(!count||count*8>limit)throw Error('无音频采样或音频解码超过 256 MiB');
  if(decoded.numberOfChannels>2) {
    const downmix=new OfflineAudioContext(2,count,rate);
    const source=downmix.createBufferSource();
    source.buffer=decoded;source.connect(downmix.destination);source.start();
    decoded=await downmix.startRendering();
  }
  const a=decoded.getChannelData(0),b=decoded.numberOfChannels>1?decoded.getChannelData(1):null;
  const output=new Float32Array(count*2);
  for(let i=0;i<count;i++) {
    output[i*2]=b?a[i]:a[i]*Math.SQRT1_2;
    output[i*2+1]=b?b[i]:output[i*2];
  }
  const headers={};
  let payload=output;
  if(window.__vidbricksMemoryPipe){
    const bytes=new Uint8Array(output.buffer,output.byteOffset,output.byteLength);
    let binary='';
    for(let at=0;at<bytes.length;at+=0x8000)
      binary+=String.fromCharCode(...bytes.subarray(at,Math.min(at+0x8000,bytes.length)));
    payload=btoa(binary);
    headers['X-VB-Memory-Base64']='1';
  }
  const result=await fetch('/pcm',{method:'POST',body:payload,headers});
  if(!result.ok)throw Error('音频解码传输失败');
  return {frames:count};
}

export async function browserAudio(data,signal,type) {
  let pcm;
  async function receive(req,res) {
    const bytes=Number(req.headers['content-length']);
    if(req.url!=='/pcm'||pcm||!Number.isSafeInteger(bytes)||bytes%8||bytes<=0||bytes>limit)throw Error('解码结果无效');
    pcm=new Float32Array(bytes/4);
    const target=Buffer.from(pcm.buffer);
    let offset=0;
    for await(const chunk of req) {
      if(offset+chunk.length>bytes)throw Error('音频过长');
      offset+=chunk.copy(target,offset);
    }
    if(offset!==bytes)throw Error('音频传输未完成');
    res.writeHead(204);res.end();
  }
  signal?.throwIfAborted();
  const assets=new Map([['/media',[type,data]]]);
  await withPage({assets,script:'window.seekFrame=()=>{}',job:{scene:{width:16,height:16}},receive},async({page})=>{
    signal?.throwIfAborted();
    const stop=()=>{void page.close().catch(()=>{});};
    const timeout=setTimeout(stop,90000);
    signal?.addEventListener('abort',stop,{once:true});
    try {
      const result=await page.evaluate(readTrack,{video:type.startsWith('video/'),rate,limit});
      if(result==='silent')pcm=null;
      else {
        if(!Number.isSafeInteger(result?.frames)||pcm?.length!==result.frames*2)
          throw Error('音频采样数不匹配');
      }
    } finally {clearTimeout(timeout);signal?.removeEventListener('abort',stop);signal?.throwIfAborted();}
  });
  return pcm;
}
