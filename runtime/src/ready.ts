import {assetUrl} from './scene.mjs';

function waitForMedia(media:HTMLMediaElement,signal:AbortSignal,metadataOnly=false) {
  return new Promise<void>((resolve,reject)=>{
    const events = metadataOnly ? ['loadedmetadata'] : ['loadeddata','seeked','canplay','timeupdate'];
    const cleanup = ()=>{
      for (const name of events) media.removeEventListener(name,check);
      media.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);
    };
    // A queued seeked event can belong to a canceled request on this element.
    const check = ()=>{
      if (metadataOnly ? media.readyState<1 : media.seeking || media.readyState<2) return;
      cleanup();
      resolve();
    };
    const fail = ()=>{ cleanup(); reject(signal.reason??Error(media.error?.message||'媒体读取失败')); };
    for (const name of events) media.addEventListener(name,check);
    media.addEventListener('error',fail);
    signal.addEventListener('abort',fail);
    if (media.error || signal.aborted) fail();
    else check();
  });
}

export async function mediaReady(media:HTMLMediaElement,seconds:number,signal:AbortSignal,loop?:boolean) {
  media.pause();
  if (media.readyState<1) await waitForMedia(media,signal,true);
  signal.throwIfAborted();
  // A one-shot music bed can finish before its layer. Video and anchored
  // effects still treat out-of-range seeks as a project error.
  if (loop===false && seconds>=media.duration) return;
  if (loop) seconds%=media.duration;
  if (!Number.isFinite(seconds) || seconds<0 || seconds>=media.duration) throw Error('媒体时间越界 '+seconds);
  if (Math.abs(media.currentTime-seconds)>1e-6) {
    media.currentTime = seconds;
  }
  if (media.seeking || media.readyState<2) await waitForMedia(media,signal);
  signal.throwIfAborted();
  if (media.readyState<2 || Math.abs(media.currentTime-seconds)>0.001) throw Error('媒体定位未完成 '+media.currentTime+' / '+seconds+' readyState='+media.readyState);
}

const audio = new Map<string,HTMLAudioElement>();
export function soundReady(id:string,url:string,seconds:number,signal:AbortSignal,loop?:boolean) {
  const key = id+'|'+url;
  let clip = audio.get(key);
  if (!clip) {
    clip = new Audio(url);
    clip.preload = 'auto';
    audio.set(key,clip);
  }
  return mediaReady(clip,seconds,signal,loop);
}

const fonts = new Map<string,FontFace>();
const checked = new Set<string>();
// Compare rendered glyph masks with the browser's missing-glyph box. Checking
// FontFaceSet alone can't detect silent fallback to that box.
export function checkText(font:string,text:string) {
  if (!text || checked.has(font+'\0'+text)) return;
  const canvas = document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx = canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.font = font;
  function mask(char:string) {
    ctx.clearRect(0,0,64,64);
    ctx.fillText(char,2,48);
    return ctx.getImageData(0,0,64,64).data;
  }
  const missing = mask('\u{10ffff}');
  for (const char of new Set(text)) {
    if (/\s/u.test(char)) continue;
    const data = mask(char);
    if (data.every((v,i)=>v===missing[i])) throw Error('缺少字形 U+'+char.codePointAt(0)!.toString(16).toUpperCase());
  }
  checked.add(font+'\0'+text);
}

export async function textReady(element:HTMLElement,file?:string,family?:string) {
  if (file && family) {
    let face = fonts.get(file);
    if (!face) {
      const source=assetUrl(file);
      const local=(globalThis as any).__vidbricksAssetBlob;
      const resolved=local?await local(source):source;
      face = new FontFace(family,'url("'+resolved+'")');
      fonts.set(file,face);
      document.fonts.add(face);
    }
    await face.load();
  }
  const css = getComputedStyle(element);
  const font = css.fontWeight+' 32px '+css.fontFamily;
  const text = element.textContent??'';
  await document.fonts.load(font,text);
  if (element.hasAttribute('data-rich')) {
    for(const span of element.querySelectorAll('span')) {
      const css=getComputedStyle(span);
      const face=css.fontWeight+' 32px '+css.fontFamily;
      await document.fonts.load(face,span.textContent??'');
      checkText(face,span.textContent??'');
    }
  } else checkText(font,text);
}

// Desktop file channels materialize /assets/ URLs asynchronously. Keep the
// normal browser path unchanged while allowing the host bridge to delay a
// decoder until the actual Blob URL has been installed on the element.
function afterAssetReady<T>(element:Element,task:()=>T|PromiseLike<T>):Promise<T> {
  const ready=(globalThis as any).__vidbricksAssetReady;
  if(typeof ready!=='function')return Promise.resolve(task());
  try { return Promise.resolve(ready(element)).then(task); }
  catch(error) { return Promise.reject(error); }
}

// The host awaits all tasks from the synchronous commit before publishing a
// frame number. Canceled seeks can neither publish nor unblock a later frame.
export function barriers(signal:AbortSignal,ms:number) {
  const tasks:Promise<void>[] = [];
  function wait(id:string,resource:string,task:Promise<unknown>) {
    tasks.push(new Promise<void>((resolve,reject)=>{
      const timer = setTimeout(()=>fail(Error('就绪超时 '+ms+'ms')),ms);
      const cleanup = ()=>{ clearTimeout(timer); signal.removeEventListener('abort',abort); };
      const abort = ()=>{ cleanup(); reject(signal.reason); };
      function fail(error:unknown) {
        cleanup();
        reject(Error(id+' / '+resource+' / '+String(error)));
      }
      signal.addEventListener('abort',abort,{once:true});
      task.then(()=>{cleanup();resolve();},fail);
      if(signal.aborted)abort();
    }));
  }
  return {wait,async finish(){ await Promise.all(tasks); }};
}

// Canvas preparations, component waitUntil and DOM decoders share one seek lifetime.
export function frameReady(signal:AbortSignal,ms:number){
  const {wait,finish}=barriers(signal,ms);
  const layer=(id:string)=>(name:string,task:Promise<unknown>)=>wait(id,name,task);
  async function publish(){
    await finish();
    signal.throwIfAborted();
    wait('Stage','字体',document.fonts.ready);
    await finish();
    signal.throwIfAborted();
  }
  return {layer,wait,publish,finish};
}

export function inspect(element:HTMLElement,time:number,fps:number,signal:AbortSignal,
    wait:(name:string,task:Promise<unknown>)=>void,probes?:Map<string,HTMLImageElement>) {
  for (const img of element.querySelectorAll('img')) {
    wait(img.getAttribute('src')??'图片',afterAssetReady(img,()=>img.decode()));
  }
  const images=element.querySelectorAll<SVGImageElement>('svg image');
  const filters=element.querySelectorAll<SVGFEImageElement>('svg feImage');
  for(const image of [...images,...filters]){
    const href=image.href.baseVal;
    if(!href||href.startsWith('#'))continue;
    // The export server serves immutable bytes. Retain a bounded set of
    // local SVG references, but still await decoding on every frame.
    const cache=href.startsWith('/assets/')&&!href.includes('?')?probes:undefined;
    let probe=cache?.get(href);
    if(!probe){
      probe=new Image();probe.src=href;
      if(cache){
        if(cache.size>=16)cache.delete(cache.keys().next().value!);
        cache.set(href,probe);
      }
    }
    wait(href.slice(0,160),afterAssetReady(probe,()=>probe.decode()));
  }
  for (const clip of element.querySelectorAll<HTMLMediaElement>('video,audio')) {
    if(clip.parentElement?.hasAttribute('data-vb-held'))continue;
    // Speculative seeks never unblock the visible element. On promotion
    // the normal barrier checks the requested timestamp and decoder state.
    if(clip.parentElement?.hasAttribute('data-vb-ahead')){
      void afterAssetReady(clip,()=>mediaReady(clip,(time+Number(clip.parentElement.dataset.vbAhead)+0.25)/fps,signal)).catch(()=>{});
      continue;
    }
    // Sample just inside the frame to avoid rounding to the preceding timestamp.
    wait(clip.getAttribute('src')??'媒体',afterAssetReady(clip,()=>mediaReady(clip,(time+0.25)/fps,signal)));
  }
}
