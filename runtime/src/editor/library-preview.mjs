import {frameDecoder,paintInputs} from '../media-frames.ts';
import {custom} from './custom-parts.mjs';
import {createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {paintLayers} from '../canvas-layers.ts';
import {assetUrl} from '../scene.mjs';
import {icon,kind} from './icons.mjs';
import {el} from './forms.mjs';

// Use one scratch surface for visible cards only. Never seek the editor stage.
export function previews(scene,options){
  const scratch=el('canvas');
  let queue=Promise.resolve(),signal,cleanups=[];
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting&&target.isConnected){
      observer.unobserve(target);
      queue=queue.then(()=>target.preview()).catch(()=>{}); // Keep glyph for unavailable frames.
    }
  });
  function reset(){
    observer.disconnect();signal?.abort();signal=new AbortController();
    for(const dispose of cleanups)dispose();
    cleanups=[];
  }
  async function draw(box,item,bound,token){
    if(token.aborted||!box.isConnected)return;
    const candidates=item.rows.filter(n=>n.cutOut>n.cutIn&&!n.hidden);
    const row=candidates.find(n=>n.pivot?.every((v,i)=>v>(n.size?.[i]??80)/2&&
      v<(i?scene.height:scene.width)-(n.size?.[i]??80)/2))??candidates[0];
    if(!row||row.audio)return;
    const frame=row.cutIn+Math.min(8,Math.floor((row.cutOut-row.cutIn-1)/2));
    let {visuals}=bound.frame(frame,options,[row.id]);
    const urls=new Map();
    if(visuals.some(v=>v.row.mediaOverride&&v.input.mediaFrame!==undefined)){
      const decoder=frameDecoder();
      try{
        const frames=await decoder.sample(visuals,scene.fps,token,10000);
        token.throwIfAborted();
        cleanups.push(()=>{for(const f of urls.values())f.release();});
        visuals=paintInputs(visuals,frames,urls);
      }finally{decoder.close();}
    }
    const group=custom(row)&&visuals.length&&visuals.every(v=>!v.canvas);
    const v=visuals.find(v=>v.row.id===row.id)??(custom(row)&&visuals[0]);
    if(!v)return;
    if(v.canvas){
      scratch.width=scene.width;scratch.height=scene.height;
      await paintLayers(scratch,v.render,[v],frame,scene.fps,token,false,urls);
      token.throwIfAborted();
      // Custom painters may report only an interaction handle. Crop to visible
      // pixels so a small handle never becomes a blurry full-size thumbnail.
      const probe=el('canvas'),ratio=240/Math.max(scene.width,scene.height);
      probe.width=Math.ceil(scene.width*ratio);probe.height=Math.ceil(scene.height*ratio);
      const ctx=probe.getContext('2d');
      ctx.drawImage(scratch,0,0,scene.width*ratio,scene.height*ratio);
      const pixels=ctx.getImageData(0,0,probe.width,probe.height).data;
      let x0=probe.width,y0=probe.height,x1=-1,y1=-1;
      for(let i=3;i<pixels.length;i+=4)if(pixels[i]>8){
        const x=(i>>2)%probe.width,y=Math.floor((i>>2)/probe.width);
        x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
      }
      if(x1<0)return;
      const left=(x0-1)/ratio,top=(y0-1)/ratio,width=(x1-x0+3)/ratio,height=(y1-y0+3)/ratio;
      const canvas=el('canvas'),scale=240/Math.max(width,height);
      canvas.width=Math.max(1,width*scale);canvas.height=Math.max(1,height*scale);
      canvas.getContext('2d').drawImage(scratch,left,top,width,height,0,0,canvas.width,canvas.height);
      box.replaceChildren(canvas);
    }else if(!group&&v.input.asset&&!urls.has(v.row.id)){
      display(box,v.input.asset,v.row.mediaKind??row.content?.asset?.kind);
    }else{
      const host=el('div'),mount=el('div');
      const rects=(group?visuals:[v]).map(part=>{
        const {tr}=part.row,[x,y]=tr.pivot,w=part.input.width*(tr.scaleX??tr.scale),h=part.input.height*(tr.scaleY??tr.scale);
        return {part,left:x-w/2,top:y-h/2,right:x+w/2,bottom:y+h/2};
      });
      const x=Math.min(...rects.map(r=>r.left)),y=Math.min(...rects.map(r=>r.top));
      const width=Math.max(1,Math.max(...rects.map(r=>r.right))-x),height=Math.max(1,Math.max(...rects.map(r=>r.bottom))-y);
      host.attachShadow({mode:'open'}).append(mount);
      mount.style.cssText='position:relative;overflow:hidden;transform-origin:top left;width:'+width+'px;height:'+height+'px';
      const root=createRoot(mount,{onUncaughtError:()=>{host.remove();}});
      const size=new ResizeObserver(()=>{
        const factor=Math.min(box.clientWidth/width,box.clientHeight/height);
        host.style.cssText='width:'+width*factor+'px;height:'+height*factor+'px';
        mount.style.transform='scale('+factor+')';
      });
      size.observe(box);
      cleanups.push(()=>{size.disconnect();root.unmount();});
      box.replaceChildren(host);
      root.render(rects.map(({part:{input,row,render},left,top})=>createElement('div',{key:row.id,style:{
        position:'absolute',left:left-x,top:top-y,width:input.width,height:input.height,transformOrigin:'top left',
        transform:'scale('+(row.tr.scaleX??row.tr.scale)+','+(row.tr.scaleY??row.tr.scale)+')',opacity:row.alpha}},
        createElement(render,{...input,assetUrl:input.asset?assetUrl(input.asset):undefined,
          frame,fps:scene.fps,mode:'preview',waitUntil:(_,task)=>Promise.resolve(task).catch(()=>{})}))));
    }
  }
  function display(box,path,type){
    if(type==='audio')return;
    const tag=el(type==='video'?'video':'img');
    tag.draggable=false;tag.alt='';tag.loading='lazy';tag.muted=true;tag.preload='metadata';
    tag.src=assetUrl(path);box.replaceChildren(tag);
  }
  function make(item,bound){
    const box=el('span','thumb');
    box.innerHTML=icon(item.type==='component'?kind(item.rows[0]):item.kind==='audio'?'music':'image',24);
    if(item.meta.preview)display(box,item.meta.preview,'image');
    else if(item.type==='asset')display(box,item.key,item.kind);
    else {
      const token=signal.signal;
      box.preview=()=>draw(box,item,bound,token);
      observer.observe(box);
    }
    return box;
  }
  return {reset,make};
}
