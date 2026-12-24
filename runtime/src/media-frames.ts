import {assetUrl,frameUrl} from './scene.mjs';
import {mediaReady} from './ready';

type Visual={render?:unknown,row:{id:string,mediaOverride?:boolean},input:{asset?:string,mediaFrame?:number,
  width:number,height:number,crop?:{fit?:string,x?:number,y?:number,zoom:number,zoomY?:number}}};

// One decoder per active instance. Never seek a shared element to two different
// source times, even when two cards use the same movie.
export function frameDecoder(preview=false){
  // Only transient editor blobs, never audit/export inputs. Bound the total
  // across all layers, not per decoder. Keys name the exact source sample.
  const recent=new Map<string,Blob>();
  let bytes=0;
  const budget=12*1024*1024;
  function remember(key:string,blob:Blob){
    if(!preview||blob.size>budget)return;
    bytes-=recent.get(key)?.size??0;
    recent.delete(key);recent.set(key,blob);bytes+=blob.size;
    while(recent.size>8||bytes>budget){
      const oldest=recent.keys().next().value!;
      bytes-=recent.get(oldest)!.size;recent.delete(oldest);
    }
  }
  const pool=new Map<string,HTMLVideoElement>();
  function discard(id:string){
    const clip=pool.get(id);
    if(clip){clip.removeAttribute('src');clip.load();pool.delete(id);recent.clear();bytes=0;}
  }
  let queued:{key:string,controller:AbortController,task:Promise<Awaited<ReturnType<typeof sample>>|undefined>}|undefined;
  function close(){
    queued?.controller.abort();queued=undefined;
    for(const id of pool.keys())discard(id);
  }
  async function sample(visuals:Visual[],fps:number,request:AbortSignal,timeoutMs:number,scale=1){
    const active=visuals.filter(v=>v.row.mediaOverride&&v.input.mediaFrame!==undefined);
    const ids=new Set(active.map(v=>v.row.id));
    for(const id of pool.keys())if(!ids.has(id))discard(id);
    if(!active.length)return [];
    const signal=AbortSignal.any([request,AbortSignal.timeout(timeoutMs)]);
    return Promise.all(active.map(async({row,input,render})=>{
      const src=assetUrl(input.asset!);
      let clip=pool.get(row.id);
      if(!clip||clip.getAttribute('src')!==src){
        discard(row.id);
        clip=document.createElement('video');
        clip.muted=true;clip.preload='auto';clip.src=src;
        pool.set(row.id,clip);
      }
      const {crop}=input;
      const w=Math.max(1,Math.round(input.width));
      const h=Math.max(1,Math.round(input.height));
      if(w*h>33554432)throw Error('视频画框尺寸过大');
      // An arbitrary image component can rely on the asset's natural size.
      // Only shrink inputs explicitly drawn into logical destination bounds.
      const scalable=typeof render==='function'&&'scalableMedia' in render&&render.scalableMedia===true;
      const ratio=preview&&scalable&&[.25,.5,.75].includes(scale)?scale:1;
      const key=preview?JSON.stringify([src,fps,input.mediaFrame,w,h,crop,ratio]):'';
      const hit=recent.get(key);
      signal.throwIfAborted();
      if(hit){remember(key,hit);return [row.id,hit] as const;}
      await mediaReady(clip,(input.mediaFrame!+.25)/fps,signal);
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw Error('无法创建视频画框');
      if(ratio!==1)ctx.scale(canvas.width/w,canvas.height/h);
      const fit=(crop?.fit==='contain'?Math.min:Math.max)(w/clip.videoWidth,h/clip.videoHeight);
      const dw=(crop?.fit==='fill'?w:fit*clip.videoWidth)*(crop?.zoom??100)/100;
      const dh=(crop?.fit==='fill'?h:fit*clip.videoHeight)*(crop?.zoomY??crop?.zoom??100)/100;
      ctx.drawImage(clip,(w-dw)*(crop?.x??50)/100,(h-dh)*(crop?.y??50)/100,dw,dh);
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('视频取帧失败'))));
      signal.throwIfAborted();
      remember(key,blob);
      return [row.id,blob] as const;
    }));
  }
  // Only the private source decoder runs ahead, never the project painter.
  // Keep one exact PNG. On a cut, crop change or speculative failure, use
  // the foreground seek and its normal error reporting.
  async function exportSample(visuals:Visual[],fps:number,request:AbortSignal,timeoutMs:number,
      next:(id:string)=>{asset?:string,mediaFrame:number}|undefined){
    const active=visuals.filter(v=>v.row.mediaOverride&&v.input.mediaFrame!==undefined);
    if(preview||active.length!==1||active[0].input.width*active[0].input.height>4096*2160){
      if(queued)close();
      return sample(visuals,fps,request,timeoutMs);
    }
    const {row,input}=active[0];
    const key=(at:number)=>JSON.stringify([row.id,input.asset,fps,at,input.width,input.height,input.crop]);
    const current=key(input.mediaFrame!);
    if(queued&&queued.key!==current)close();
    const waiting=queued;
    queued=undefined;
    const abort=()=>waiting?.controller.abort();
    request.throwIfAborted();
    request.addEventListener('abort',abort,{once:true});
    let frames;
    try{frames=await waiting?.task;}
    finally{request.removeEventListener('abort',abort);}
    request.throwIfAborted();
    frames??=await sample(visuals,fps,request,timeoutMs);
    request.throwIfAborted();
    const target=next(row.id);
    if(target&&target.asset===input.asset&&Number.isFinite(target.mediaFrame)){
      const id=key(target.mediaFrame);
      const controller=new AbortController();
      const future={row,input:{...input,mediaFrame:target.mediaFrame}};
      const task=current===id?Promise.resolve(frames):sample([future],fps,controller.signal,timeoutMs).catch(()=>undefined);
      queued={key:id,controller,task};
    }
    return frames;
  }
  return {sample,exportSample,close};
}

// Only the painter gets transient URLs. Keep the original asset and clock for
// audio, source inspection and saving. Each instance owns its own source time.
export function paintInputs<T extends Visual>(raw:T[],frames:ReadonlyArray<readonly [string,Blob]>,
    urls:Map<string,ReturnType<typeof frameUrl>>):T[]{
  for(const [id,blob] of frames)urls.set(id,frameUrl(blob));
  return raw.map(v=>{
    const url=urls.get(v.row.id)?.url;
    if(!url){
      if(v.row.mediaOverride&&v.input.mediaFrame!==undefined)throw Error(v.row.id+' · 未取得动态图片');
      return v;
    }
    const input={...v.input,asset:url,assetUrl:url,crop:undefined,mediaFrame:undefined};
    return {...v,input};
  });
}
