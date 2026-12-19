// Sample only the paused preview. Unknown painters retain their declared bounds.
const images=new WeakMap();
export function maskFor(layer){
  if(!layer||layer.dataset.singlePlane==='false')return;
  const r=layer.getBoundingClientRect();
  if(!r.width||!r.height)return;
  const img=layer.querySelector('img:only-child');
  const signature=img&&[img.currentSrc,r.width,r.height,img.style.cssText].join('|');
  if(img?.parentElement===layer&&images.get(img)?.signature===signature)return images.get(img).mask;
  const scale=Math.min(1,320/Math.max(r.width,r.height));
  const w=Math.ceil(r.width*scale),h=Math.ceil(r.height*scale);
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.setTransform(w/r.width,0,0,h/r.height,-r.left*w/r.width,-r.top*h/r.height);
  let painted=false;
  function draw(el){
    const style=getComputedStyle(el);
    if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0){painted=true;return;}
    const b=el.getBoundingClientRect(),{left:x,top:y,width:a,height:d}=b;
    if(el instanceof HTMLImageElement||el instanceof HTMLCanvasElement){
      if(el instanceof HTMLImageElement&&!el.naturalWidth)return;
      let width=a,height=d;
      if(el.naturalWidth&&['cover','contain'].includes(style.objectFit)){
        const ratio=Math[style.objectFit==='cover'?'max':'min'](a/el.naturalWidth,d/el.naturalHeight);
        width=ratio*el.naturalWidth;height=ratio*el.naturalHeight;
      }
      ctx.save();ctx.beginPath();ctx.rect(x,y,a,d);ctx.clip();
      const [px,py]=style.objectPosition.split(' ').map(v=>parseFloat(v)/100);
      ctx.drawImage(el,x+(a-width)*px,y+(d-height)*py,width,height);ctx.restore();painted=true;return;
    }
    if(el instanceof SVGPathElement){
      ctx.save();const m=el.getScreenCTM();
      ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f);
      const path=new Path2D(el.getAttribute('d'));
      if(style.fill!=='none')ctx.fill(path,style.fillRule);
      if(style.stroke!=='none'){ctx.lineWidth=parseFloat(style.strokeWidth);ctx.stroke(path);}
      ctx.restore();painted=true;return;
    }
    if(style.backgroundColor!=='rgba(0, 0, 0, 0)'||style.backgroundImage!=='none'||el instanceof SVGGeometryElement||el.tagName==='VIDEO'){
      ctx.beginPath();
      if(style.borderRadius==='50%'||el.matches('circle,ellipse'))ctx.ellipse(x+a/2,y+d/2,a/2,d/2,0,0,2*Math.PI);
      else ctx.roundRect(x,y,a,d,parseFloat(style.borderRadius)||0);
      ctx.fill();painted=true;
    }
    for(const child of el.childNodes){
      if(child.nodeType===1)draw(child);
      else if(child.nodeType===3&&child.textContent.trim()){
        const range=document.createRange();range.selectNodeContents(child);
        for(const t of range.getClientRects())ctx.fillRect(t.x,t.y,t.width,t.height);
        painted=true;
      }
    }
  }
  try{
    draw(layer);
    if(!painted)return;
    const data=ctx.getImageData(0,0,w,h).data,bits=new Uint8Array(Math.ceil(w*h/8));
    for(let i=0;i<w*h;i++)if(data[i*4+3]>8)bits[i>>3]|=1<<(i&7);
    const mask={w,h,bits,full:layer.hasAttribute('data-frame-surface')||!!layer.querySelector('[data-frame-surface]')};
    if(img?.parentElement===layer)images.set(img,{signature,mask});
    return mask;
  }catch{return undefined;}
}
