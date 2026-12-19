import {assetUrl,frameUrl} from './scene.mjs';
import {mediaReady} from './ready';

type Visual={row:{id:string,mediaOverride?:boolean},input:{asset?:string,mediaFrame?:number,
  width:number,height:number,crop?:{fit?:string,x?:number,y?:number,zoom:number,zoomY?:number}}};

// One decoder per active instance. Never seek a shared element to two different
// source times, even when two cards use the same movie.
export function frameDecoder(){
  const pool=new Map<string,HTMLVideoElement>();
  function discard(id:string){
    const clip=pool.get(id);
    if(clip){clip.removeAttribute('src');clip.load();pool.delete(id);}
  }
  function close(){for(const id of pool.keys())discard(id);}
  async function sample(visuals:Visual[],fps:number,request:AbortSignal,timeoutMs:number){
    const active=visuals.filter(v=>v.row.mediaOverride&&v.input.mediaFrame!==undefined);
    const ids=new Set(active.map(v=>v.row.id));
    for(const id of pool.keys())if(!ids.has(id))discard(id);
    if(!active.length)return [];
    const signal=AbortSignal.any([request,AbortSignal.timeout(timeoutMs)]);
    return Promise.all(active.map(async({row,input})=>{
      const src=assetUrl(input.asset!);
      let clip=pool.get(row.id);
      if(!clip||clip.getAttribute('src')!==src){
        discard(row.id);
        clip=document.createElement('video');
        clip.muted=true;clip.preload='auto';clip.src=src;
        pool.set(row.id,clip);
      }
      await mediaReady(clip,(input.mediaFrame!+.25)/fps,signal);
      const canvas=document.createElement('canvas');
      const {crop}=input;
      const w=Math.max(1,Math.round(input.width));
      const h=Math.max(1,Math.round(input.height));
      if(w*h>33554432)throw Error('视频画框尺寸过大');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');
      if(!ctx)throw Error('无法创建视频画框');
      const scale=(crop?.fit==='contain'?Math.min:Math.max)(w/clip.videoWidth,h/clip.videoHeight);
      const dw=(crop?.fit==='fill'?w:scale*clip.videoWidth)*(crop?.zoom??100)/100;
      const dh=(crop?.fit==='fill'?h:scale*clip.videoHeight)*(crop?.zoomY??crop?.zoom??100)/100;
      ctx.drawImage(clip,(w-dw)*(crop?.x??50)/100,(h-dh)*(crop?.y??50)/100,dw,dh);
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('视频取帧失败'))));
      signal.throwIfAborted();
      return [row.id,blob] as const;
    }));
  }
  return {sample,close};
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
