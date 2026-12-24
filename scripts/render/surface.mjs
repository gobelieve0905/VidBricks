// Runs in the isolated renderer page. A safe, full-frame opaque surface can bypass browser screenshots.
export async function seekAndCapture({f,index=f,width,height,mode,reuseScreen,autoCanvas=false}){
  await window.seekFrame(f);
  await document.fonts.ready;
  await Promise.all([...document.images].map(image=>image.decode()));
  if(document.body.dataset.frame!==String(f))throw Error('wrong frame '+f);
  async function screen(){
    if(!reuseScreen)return 'screen';
    const stage=document.getElementById('stage');
    // Stretch and hold can map adjacent output frames to the same media
    // sample. Markup alone cannot distinguish changing video pixels.
    const videos=[...stage.querySelectorAll('video')].filter(v=>!v.parentElement.hasAttribute('data-vb-ahead'));
    const stable=videos.every(v=>v.paused&&!v.seeking&&v.readyState>=2&&v.currentSrc&&
      Number.isFinite(v.currentTime)&&!v.srcObject&&!v.error);
    const key=stable&&!stage.querySelector('canvas')&&!document.getAnimations().length
      ?JSON.stringify([stage.outerHTML,videos.map(v=>[v.currentSrc,v.currentTime])]):null;
    const repeat=key!==null&&key===window.seekFrame.lastMarkup;
    window.seekFrame.lastMarkup=key;
    // A seeked event can precede the compositor picking up a promoted
    // video texture. Allow a rendering opportunity even under moving overlays,
    // where comparing entire screenshots cannot detect a stale video layer.
    const active=videos[0];
    if(!repeat&&active&&active!==window.seekFrame.lastVideo&&stage.querySelector('[data-vb-ahead]')){
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    window.seekFrame.lastVideo=active;
    return repeat?'repeat':'screen';
  }
  // Review and observation pages have no pixel upload endpoint.
  if(mode!=='opaque-canvas'&&!autoCanvas)return screen();
  const stage=document.getElementById('stage');
  const canvases=[...stage.querySelectorAll('canvas[data-frame-surface]')];
  if(devicePixelRatio!==1||!canvases.length||canvases.length!==stage.querySelectorAll('canvas').length||
      new Set(canvases.map(canvas=>canvas.parentElement)).size!==1)return screen();
  if(canvases.some(canvas=>canvas.width!==width||canvas.height!==height))return screen();
  const allowed=new Set(canvases);
  for(const canvas of canvases){
    const rect=canvas.getBoundingClientRect();
    if(rect.x!==0||rect.y!==0||rect.width!==width||rect.height!==height)return screen();
    // Recheck each layer and ancestor. Compositing is valid only when browser
    // layout cannot transform, clip, filter, blend or decorate the canvases.
    for(let node=canvas;node;node=node.parentElement){
      const s=getComputedStyle(node);
      const bounds=node.getBoundingClientRect();
      if(bounds.x!==0||bounds.y!==0||bounds.width!==width||bounds.height!==height)return screen();
      if(s.display==='none'||s.visibility!=='visible'||s.opacity!=='1'||s.transform!=='none'||
         s.translate!=='none'||s.rotate!=='none'||s.scale!=='none'||s.filter!=='none'||
         s.mixBlendMode!=='normal'||s.zIndex!=='auto'||s.isolation!=='auto'||s.perspective!=='none'||
         s.backdropFilter!=='none'||s.clipPath!=='none'||s.maskImage!=='none'||s.clip!=='auto'||
         s.boxShadow!=='none'||s.borderRadius!=='0px'||s.outlineStyle!=='none'||node.shadowRoot||
         s.padding!=='0px'||s.borderWidth!=='0px'||s.contentVisibility!=='visible'||
         node===canvas&&(s.backgroundImage!=='none'||s.backgroundColor!=='rgba(0, 0, 0, 0)')||
         ['::before','::after'].some(p=>getComputedStyle(node,p).content!=='none'))return screen();
      if(node===document.documentElement)break;
      for(const other of node.parentElement.childNodes){
        if(other===node||allowed.has(other)||['SCRIPT','STYLE','HEAD'].includes(other.nodeName)||other.nodeType===8)continue;
        if(other.nodeType===3&&!other.textContent.trim())continue;
        return screen();
      }
    }
  }
  let surface=canvases[0];
  if(canvases.length>1){
    surface=document.createElement('canvas');
    surface.width=width;surface.height=height;
    const context=surface.getContext('2d');
    if(!context)return screen();
    try{for(const canvas of canvases)context.drawImage(canvas,0,0)}
    catch(error){if(error.name==='SecurityError')return screen();throw error}
  }
  const ctx=surface.getContext('2d');
  if(!ctx)return screen();
  let pixels;
  try{pixels=ctx.getImageData(0,0,width,height).data}
  catch(e){if(e.name==='SecurityError')return screen();throw e}
  for(let j=3;j<pixels.length;j+=4)if(pixels[j]!==255)return screen();
  // A later screen frame must not match markup from before this canvas.
  if(reuseScreen)window.seekFrame.lastMarkup=null;
  const response=await fetch('/'+index,{method:'POST',body:pixels,signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error(await response.text());
  return 'canvas';
}
