// Serialized by Puppeteer. Recheck the whole surface on every frame.
// The private handle holds only the last successful dense canvas transport.
export async function seekAndCapture({f,index=f,width,height,mode,reuseScreen,autoCanvas=false,profile=false,dependencies=false,resume=false,hasVideo=false,upcoming,trial},transport){
  const previousVideos=window.seekFrame.lastVideos;
  if(previousVideos)window.seekFrame.lastVideos=undefined;
  if(resume){
    window.seekFrame.lastMarkup=null;
    window.seekFrame.visibleSources=undefined;
  }
  const base=transport?.words;
  if(transport)transport.words=undefined;
  const start=performance.now();
  const result=await (trial||upcoming?
    window.seekFrame(f,trial?.subject,trial?.move,trial?.operation,trial?.pass,upcoming):window.seekFrame(f));
  const sought=performance.now();
  await document.fonts.ready;
  await Promise.all([...document.images].map(image=>image.decode()));
  if(document.body.dataset.frame!==String(f))throw Error('wrong frame '+f);
  const ready=performance.now();
  const metrics={seekMs:sought-start,resourcesMs:ready-sought};
  if(profile)for(const key of ['sampleMs','mediaInputMs','layerPlanMs','commitMs','readyMs']){
    const value=result?.timings?.[key];
    if(Number.isFinite(value))metrics[key]=value;
  }
  if(dependencies){
    const stage=document.getElementById('stage');
    if(stage.querySelector('canvas,video,iframe,object')||document.getAnimations().length)
      throw Error('非独立画面不能使用并行采集');
    const markup=stage.outerHTML;
    return {markup:markup.length<=256*1024?markup:undefined,
      images:[...stage.querySelectorAll('img')].map(n=>n.getAttribute('src')),
      families:result.families,metrics};
  }
  const done=route=>profile?{route,metrics}:route;
  async function screen(){
    metrics.routeMs=performance.now()-ready;
    const stage=document.getElementById('stage');
    if(!reuseScreen&&!hasVideo&&!stage?.querySelector('video'))return done('screen');
    // Stretch and hold can map adjacent output frames to the same media
    // sample. Markup alone cannot distinguish changing video pixels.
    const videos=[...stage.querySelectorAll('video')].filter(v=>!v.parentElement.matches('[data-vb-ahead],[data-vb-held]'));
    const stable=videos.every(v=>v.paused&&!v.seeking&&v.readyState>=2&&v.currentSrc&&
      Number.isFinite(v.currentTime)&&!v.srcObject&&!v.error);
    const key=reuseScreen&&stable&&!stage.querySelector('canvas')&&!document.getAnimations().length
      ?JSON.stringify([stage.outerHTML,videos.map(v=>[v.currentSrc,v.currentTime])]):null;
    // A preloaded element with the same URL has its own first texture.
    // Track actual decoder nodes, including those behind custom overlays.
    const seen=window.seekFrame.visibleSources??=new WeakMap();
    const first=videos.some(v=>v.currentSrc&&seen.get(v)!==v.currentSrc);
    for(const v of videos)seen.set(v,v.currentSrc);
    // A warm decoder can return from a hidden preload slot with the same
    // URL as the outgoing one. Its visible layer still needs a full paint.
    const promoted=videos.some((v,i)=>v!==previousVideos?.[i]);
    const repeat=!first&&!promoted&&key!==null&&key===window.seekFrame.lastMarkup;
    window.seekFrame.lastMarkup=key;
    // A paused decoder can be ready before the compositor has submitted
    // its first texture. The first visible frame after a cut or cache hit
    // must cross a paint boundary, even without a spare decoder.
    if(first||promoted){
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    }else if(!repeat&&videos.length){
      // A seek on the same element can finish before its new frame is
      // submitted, including a direct observation without a preload slot.
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    if(videos.length)window.seekFrame.lastVideos=videos;
    if(hasVideo&&first)return {route:'screen',prime:true,...(profile?{metrics}:{})};
    return done(repeat?'repeat':'screen');
  }
  if(mode!=='opaque-canvas'&&!autoCanvas)return screen();
  const stage=document.getElementById('stage');
  const canvases=[...stage.querySelectorAll('canvas[data-frame-surface]')];
  if(devicePixelRatio!==1||!canvases.length||canvases.length!==stage.querySelectorAll('canvas').length||
      new Set(canvases.map(canvas=>canvas.parentElement)).size!==1)return screen();
  const allowed=new Set(canvases),rects=[];
  // Sibling planes may cover integer-aligned subregions, but only at native
  // size, in the same stacking order, with no scaling or partial clipping.
  for(const canvas of canvases){
    const r=canvas.getBoundingClientRect();
    if(!Number.isInteger(r.x)||!Number.isInteger(r.y)||r.x<0||r.y<0||r.right>width||r.bottom>height||
       !r.width||!r.height||r.width!==canvas.width||r.height!==canvas.height)return screen();
    const source=canvas.getContext('2d');
    if(!source||source.getContextAttributes?.().colorSpace!=='srgb'||source.isContextLost?.())return screen();
    rects.push(r);
  }
  if(canvases.length===1&&(rects[0].width!==width||rects[0].height!==height))return screen();
  const ancestors=[];
  for(let node=canvases[0].parentElement;node;node=node.parentElement){
    const bounds=node.getBoundingClientRect();
    if(bounds.x!==0||bounds.y!==0||bounds.width!==width||bounds.height!==height)return screen();
    for(const child of node.childNodes){
      if(child===ancestors.at(-1)||allowed.has(child)||['SCRIPT','STYLE','HEAD'].includes(child.nodeName)||child.nodeType===8)continue;
      if(child.nodeType===3&&!child.textContent.trim())continue;
      return screen();
    }
    ancestors.push(node);
  }
  let background;
  for(const node of [...canvases,...ancestors]){
    const s=getComputedStyle(node);
    // Only the immediate, full-frame solid backing can fill binary cutouts.
    // No blending approximation for partly transparent edge pixels.
    if(node===ancestors[0]&&s.backgroundImage==='none'&&s.backgroundClip==='border-box'&&
       s.backgroundBlendMode==='normal'&&s.display==='block'&&s.position==='relative'){
      const color=/^rgb\((\d+), (\d+), (\d+)\)$/.exec(s.backgroundColor);
      if(color)background=color.slice(1).map(Number);
    }
    if(s.display==='none'||s.visibility!=='visible'||s.opacity!=='1'||s.transform!=='none'||
       s.translate!=='none'||s.rotate!=='none'||s.scale!=='none'||s.filter!=='none'||
       s.mixBlendMode!=='normal'||s.zIndex!=='auto'||s.isolation!=='auto'||s.perspective!=='none'||
       s.backdropFilter!=='none'||s.clipPath!=='none'||s.maskImage!=='none'||s.clip!=='auto'||
       s.boxShadow!=='none'||s.borderRadius!=='0px'||s.outlineStyle!=='none'||node.shadowRoot||
       s.padding!=='0px'||s.borderWidth!=='0px'||s.contentVisibility!=='visible'||s.willChange!=='auto'||
       allowed.has(node)&&(s.backgroundImage!=='none'||s.backgroundColor!=='rgba(0, 0, 0, 0)'||
         s.objectFit!=='fill'||canvases.length>1&&(s.position!=='absolute'||s.order!=='0'))||
       ['::before','::after'].some(p=>getComputedStyle(node,p).content!=='none'))return screen();
  }
  const checked=performance.now();
  metrics.routeMs=checked-ready;
  let surface=canvases[0];
  if(canvases.length>1){
    surface=window.seekFrame.composite;
    if(!(surface instanceof HTMLCanvasElement)||surface.width!==width||surface.height!==height){
      surface=document.createElement('canvas');
      surface.width=width;surface.height=height;
      window.seekFrame.composite=surface;
    }
    const context=surface.getContext('2d',{willReadFrequently:true});
    if(!context)return screen();
    context.reset();
    for(const [i,canvas] of canvases.entries()){
      try{context.drawImage(canvas,rects[i].x,rects[i].y);}
      catch(e){if(e.name==='SecurityError'||e.name==='InvalidStateError')return screen();throw e;}
    }
  }
  const ctx=surface.getContext('2d');
  if(!ctx||ctx.getContextAttributes?.().colorSpace!=='srgb'||ctx.isContextLost?.())return screen();
  let pixels;
  try{pixels=ctx.getImageData(0,0,width,height).data}
  catch(e){
    if(e.name!=='SecurityError')throw e;
    delete window.seekFrame.composite;
    return screen();
  }
  // Both desktop targets are little-endian. Encode long flat spans as
  // [exclusive end, RGBA] pairs while checking opacity. Bound the scratch
  // space and fall back to raw pixels as soon as the budget is exhausted.
  const words=new Uint32Array(pixels.buffer,pixels.byteOffset,pixels.length/4);
  const backing=background&&(0xff000000|(background[2]<<16)|(background[1]<<8)|background[0])>>>0;
  const limit=Math.min(65536,Math.floor(words.length/32))*2;
  const runs=new Uint32Array(limit);
  // On a previously dense surface only changed blocks need a new alpha
  // check. Equal words are already opaque (including resolved cutouts).
  // 64 words per block, with an implicit short tail at the frame boundary.
  if(base?.length===words.length){
    let size=0,start=0;
    while(start<words.length){
      const end=Math.min(start+64,words.length);
      let j=start;
      while(j<end&&words[j]===base[j])j++;
      if(j!==end){
        if(size+1+end-start>runs.length)break;
        for(;j<end;j++){
          if(words[j]>>>24===255)continue;
          if(backing===undefined||words[j]>>>24)return screen();
          words[j]=backing;
        }
        runs[size++]=start;
        runs.set(words.subarray(start,end),size);
        size+=end-start;
      }
      start=end;
    }
    if(start===words.length){
      transport.words=words;
      metrics.readbackMs=performance.now()-checked;
      if(!size)return done('same-canvas');
      // Return compact deltas on the existing capture request. Full frames
      // still travel as binary payloads over loopback.
      const bytes=new Uint8Array(runs.buffer,0,size*4);
      if(typeof bytes.toBase64==='function'){
        const payload=bytes.toBase64();
        metrics.uploadMs=performance.now()-checked-metrics.readbackMs;
        return {route:'blocks',payload,...(profile?{metrics}:{})};
      }
      transport.words=undefined;
    }
  }
  let used=0,i=0;
  while(i<words.length&&used<limit){
    const color=words[i];
    if((color>>>24)!==255)break;
    do{i++;}while(i<words.length&&words[i]===color);
    runs[used++]=i;
    runs[used++]=color;
  }
  const packed=i===words.length;
  for(;i<words.length;i++){
    if((words[i]>>>24)===255)continue;
    if(backing===undefined||words[i]>>>24)return screen();
    words[i]=backing;
  }
  const body=packed?runs.subarray(0,used):pixels;
  if(transport&&!packed)transport.words=words;
  if(reuseScreen)window.seekFrame.lastMarkup=null;
  const upload=performance.now();
  metrics.readbackMs=upload-checked;
  const headers=packed?{'X-VB-Runs':'1'}:{};
  let payload=body;
  if(window.__vidbricksMemoryPipe){
    let binary='';
    const bytes=new Uint8Array(body.buffer,body.byteOffset,body.byteLength);
    for(let at=0;at<bytes.length;at+=0x8000)
      binary+=String.fromCharCode(...bytes.subarray(at,Math.min(at+0x8000,bytes.length)));
    payload=btoa(binary);
    headers['X-VB-Memory-Base64']='1';
  }
  const response=await fetch('/'+index,{method:'POST',body:payload,signal:AbortSignal.timeout(20000),headers});
  if(!response.ok)throw Error(await response.text());
  metrics.uploadMs=performance.now()-upload;
  return done('canvas');
}

// Flush the first texture of a newly visible decoder without re-running
// the project's seek. Never cache or encode this initial readback.
export async function primeVideo(page,capture){
  const bytes=(await capture()).byteLength;
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  return bytes;
}

export async function captureStill(page,f,{trial,signal,inspect,...options}={}){
  signal?.throwIfAborted();
  const result=await page.evaluate(seekAndCapture,{f,trial,hasVideo:true});
  if(inspect)await inspect();
  signal?.throwIfAborted();
  const capture=()=>page.screenshot({type:'png',optimizeForSpeed:true,...options});
  if(result?.prime){
    await primeVideo(page,capture);
    signal?.throwIfAborted();
  }
  return capture();
}
