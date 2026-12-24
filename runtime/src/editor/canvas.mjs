import {assetUrl,mediaStyle} from '../scene.mjs';
import {maskFor} from '../hit-mask.mjs';
import {layerFrame} from '../../../src/layers.mjs';
import {rotateVector} from '../../../src/transform.mjs';
import {snapGeometry} from './snapping.mjs';
import {ui} from '../../../src/language.mjs';

// The hit plane uses composition units. CSS applies the same viewport scale
// to it and to the artwork. Parent transforms are already resolved per row.
export function canvas({surface,scene,playing,pause,panel,read,preview,commit,error,snapping}) {
  const hits=surface.querySelector('#hits');
  let related=new Set();
  let drag,art=[],selected=[],graph;
  const guides=document.createElement('div');
  guides.id='alignment';
  guides.innerHTML='<i hidden></i><i hidden></i><output></output>';
  guides.hidden=true;
  surface.append(guides);
  const [vertical,horizontal,feedback]=guides.children;
  const geometry=()=>snapGeometry(graph,new Map(art.map(({row})=>[row.id,box(row)])),selected,scene);
  function translate(dx,dy){
    if(drag||read().busy||!selected.length||!geometry())return;
    pause();
    try{commit(panel().move(read().draft,selected.at(-1),dx,dy));}
    catch(err){error(err);}
  }
  function align(axis,index){
    const bounds=geometry()?.bounds;
    if(!bounds)return;
    const delta=(axis==='x'?scene.width:scene.height)*index/2-bounds[axis][index];
    if(delta)translate(axis==='x'?delta:0,axis==='y'?delta:0);
  }
  const angle=row=>(row.tr.angle??0)+(row.fx?.keyAngle??0);
  function localBox(row) {
    if(row.hitBox)return row.hitBox;
    const [w,h]=row.size??[scene.width,scene.height];
    const [x,y]=row.tr.pivot;
    const sx=row.tr.scaleX??row.tr.scale,sy=row.tr.scaleY??row.tr.scale;
    if(Array.isArray(row.tr.matrix)&&Math.abs(sx-sy)>1e-8){
      const width=Math.abs(row.tr.matrix[0])*w+Math.abs(row.tr.matrix[2])*h;
      const height=Math.abs(row.tr.matrix[1])*w+Math.abs(row.tr.matrix[3])*h;
      return {left:x-width/2,top:y-height/2,width,height};
    }
    const width=w*sx,height=h*sy;
    return {left:x-width/2,top:y-height/2,width,height};
  }
  function box(row){
    const rect=localBox(row),turn=Array.isArray(row.tr.matrix)&&Math.abs((row.tr.scaleX??row.tr.scale)-(row.tr.scaleY??row.tr.scale))>1e-8?0:angle(row);
    if(!turn)return rect;
    const [x,y]=row.tr.pivot;
    const [dx,dy]=rotateVector(rect.left+rect.width/2-x,rect.top+rect.height/2-y,turn);
    const [c,s]=rotateVector(1,0,turn);
    const width=Math.abs(c)*rect.width+Math.abs(s)*rect.height;
    const height=Math.abs(s)*rect.width+Math.abs(c)*rect.height;
    return {left:x+dx-width/2,top:y+dy-height/2,width,height};
  }
  // A sandboxed generated scene cannot read pixels of local images. Sample
  // declared image assets in the editor without exposing DOM access to it.
  const samples=new Map();
  function sampleImage(id,input){
    const url=assetUrl(input.asset);
    const signature=JSON.stringify([url,input.width,input.height,input.crop]);
    if(samples.get(id)?.signature===signature)return;
    const img=new Image(),node=document.createElement('div');
    node.style.cssText='position:fixed;visibility:visible;pointer-events:none;left:-100000px;top:0;overflow:hidden;width:'+input.width+'px;height:'+input.height+'px';
    Object.assign(img.style,mediaStyle(input.crop));
    node.append(img);
    const sample={signature};
    samples.set(id,sample);
    img.onload=()=>{
      if(samples.get(id)!==sample)return;
      document.body.append(node);
      try{sample.mask=maskFor(node);}finally{node.remove();}
    };
    img.src=url;
  }
  const pass=new Set(),targets=new Map(),masks=new Map();
  const storage='vb.pass.'+location.port+'.'+scene.id;
  try{for(const id of JSON.parse(sessionStorage.getItem(storage)||'[]'))pass.add(id);}catch{}
  let hovered,cycle,point,raf,lastClick;
  function highlight(id){
    hovered?.classList.remove('hovered');
    hovered=targets.get(id);
    hovered?.classList.add('hovered');
  }
  function hitMode(id){
    return [pass.has(id)?ui('取消点击穿透','Disable click-through'):ui('点击穿透','Click through'),()=>{
      if(pass.has(id))pass.delete(id);else pass.add(id);
      sessionStorage.setItem(storage,JSON.stringify([...pass]));
      highlight();
    }];
  }
  function candidates(x,y){
    return document.elementsFromPoint(x,y).filter(el=>el.parentNode===hits&&!el.classList.contains('outline'));
  }
  function solid(el,x,y){
    const id=el.dataset.hit,n=graph.nodes.get(id);
    if(n.disabled||pass.has(id)||graph.ancestors(n).some(p=>pass.has(p.id)))return false;
    if(!masks.has(id)&&!surface.querySelector('#art').hidden)
      masks.set(id,maskFor(surface.querySelector('#art [data-layer="'+CSS.escape(id)+'"]')));
    const mask=masks.get(id)??samples.get(id)?.mask;
    if(!mask)return true;
    if(mask.areas){
      const r=surface.getBoundingClientRect(),row=art.find(v=>v.row.id===id).row;
      const [cx,cy]=row.tr.pivot;
      const [dx,dy]=rotateVector((x-r.left)*scene.width/r.width-cx,(y-r.top)*scene.height/r.height-cy,-angle(row));
      const px=cx+dx,py=cy+dy;
      return mask.areas.some(a=>px>=a.left&&px<=a.left+a.width&&py>=a.top&&py<=a.top+a.height);
    }
    const {w,h,bits}=mask,r=(mask.full?surface:el).getBoundingClientRect();
    const i=Math.floor((x-r.left)*w/r.width),j=Math.floor((y-r.top)*h/r.height);
    for(let v=Math.max(0,j-1);v<=Math.min(h-1,j+1);v++)
      for(let u=Math.max(0,i-1);u<=Math.min(w-1,i+1);u++){
        const k=v*w+u;
        if(bits[k>>3]&(1<<(k&7)))return true;
      }
    return false;
  }
  function pickAt(e){
    const {clientX:x,clientY:y}=e;
    return candidates(x,y).find(el=>solid(el,x,y));
  }
  function leave(){cancelAnimationFrame(raf);highlight();}
  surface.addEventListener('pointerdown',leave,true);
  surface.addEventListener('pointerleave',leave);
  surface.addEventListener('pointermove',e=>{
    leave();
    if(!drag&&!playing()&&!e.buttons&&e.target.parentNode===hits&&!surface.closest('.pan'))
      raf=requestAnimationFrame(()=>{if(!drag&&!playing())highlight(pickAt(e)?.dataset.hit);});
  });
  function draw() {
    leave();
    // While playing, patch existing hit rectangles in composition order. Keep
    // real targets for selection/drop, including on the very next pointerdown.
    const reuse=playing();
    let index=0;
    targets.clear();
    const fragment=reuse?null:document.createDocumentFragment();
    const rects=new Map();
    function add(id,rect,outline=false,row) {
      const old=reuse?hits.children[index++]:null;
      const same=old?.dataset.hit===id&&old.classList.contains('outline')===outline;
      const layer=same?old:document.createElement('div');
      if(!same)layer.dataset.hit=id;
      if(!outline)layer.classList.toggle('related',related.has(id));
      for(const [key,v] of Object.entries(rect)){
        const value=v+'px';
        if(layer.style[key]!==value)layer.style[key]=value;
      }
      if(row&&angle(row)&&!(Array.isArray(row.tr.matrix)&&Math.abs((row.tr.scaleX??row.tr.scale)-(row.tr.scaleY??row.tr.scale))>1e-8)){
        const [x,y]=row.tr.pivot;
        layer.style.transformOrigin=(x-rect.left)+'px '+(y-rect.top)+'px';
        layer.style.transform='rotate('+angle(row)+'deg)';
      }else if(same&&layer.style.transform){
        layer.style.transform=layer.style.transformOrigin='';
      }
      if (outline&&!same) {
        layer.className='outline';
        const node=graph.nodes.get(id);
        for (const action of node.scalable?['move','scale','scaleX','scaleY']:['move']) {
          const handle=document.createElement('button');
          handle.className=action;
          handle.title=action==='move'?ui('移动','Move'):action==='scaleX'?ui('调整宽度','Resize width'):action==='scaleY'?ui('调整高度','Resize height'):ui('等比缩放','Scale');
          handle.setAttribute('aria-label',handle.title);
          if (action==='move') handle.textContent=node.name;
          layer.append(handle);
        }
      }
      if(!outline)targets.set(id,layer);
      if(fragment)fragment.append(layer);
      else if(!same){if(old)old.replaceWith(layer);else hits.append(layer);}
    }
    for (const {row} of art) {
      const rect=box(row);
      rects.set(row.id,rect);
      add(row.id,localBox(row),false,row);
    }
    for (const id of selected) {
      const n=graph?.nodes.get(id);
      if (!n || n.disabled) continue;
      let rect=rects.get(id);
      if (!rect && n.group) {
        const parts=art.filter(({row})=>graph.ancestors(row).some(p=>p.id===id)).map(({row})=>box(row));
        if (!parts.length) continue;
        const left=Math.min(...parts.map(r=>r.left)),top=Math.min(...parts.map(r=>r.top));
        rect={left,top,width:Math.max(...parts.map(r=>r.left+r.width))-left,
          height:Math.max(...parts.map(r=>r.top+r.height))-top};
      }
      if (rect) add(id,rect,true);
    }
    if(fragment)hits.replaceChildren(fragment);
    else while(hits.children.length>index)hits.lastElementChild.remove();
  }
  surface.onpointerdown=e=>{
    if (e.button!==0 || drag || point || read().busy) return;
    pause();
    const handle=e.target.closest('.outline');
    const target=handle||pickAt(e);
    const x=e.clientX,y=e.clientY;
    const stack=e.altKey&&!handle?[...new Set(candidates(x,y).map(el=>panel().componentTarget(el.dataset.hit)))]
      .filter(id=>!graph.nodes.get(id)?.disabled):[];
    if(stack.length){
      const same=cycle&&cycle.frame===read().frame&&Math.hypot(x-cycle.x,y-cycle.y)<4;
      const next=stack[(stack.indexOf(same?cycle.id:selected.at(-1))+1)%stack.length];
      point={x,y,id:next,frame:read().frame,pointer:e.pointerId};
      surface.setPointerCapture(e.pointerId);
      point.start=()=>{if(target)begin(e,target,handle,stack);};
      return;
    }else cycle=null;
    begin(e,target,handle,stack);
  };
  function begin(e,target,handle,stack){
    const x=e.clientX,y=e.clientY;
    if (!target) { panel().restore([],panel().context().solo);return; }
    const id=target.dataset.hit,axis=handle&&(e.target.classList.contains('scaleX')?'x':e.target.classList.contains('scaleY')?'y':e.target.classList.contains('scale')?'both':null),scale=axis==='both';
    if(!handle&&!stack.length&&!e.shiftKey){
      const chain=graph.ancestors(graph.nodes.get(id)).reverse();
      const scope=panel().scope();
      const group=chain[chain.findIndex(n=>n.id===scope)+1];
      if(group&&!e.ctrlKey&&!e.metaKey&&lastClick?.id===id&&performance.now()-lastClick.at<400&&Math.hypot(x-lastClick.x,y-lastClick.y)<4){
        panel().enterGroup(group.id);lastClick=null;
      }else lastClick={id,x,y,at:performance.now()};
    }
    const rect=target.getBoundingClientRect();
    const extend=e.shiftKey&&selected.includes(id)&&!axis;
    if(!handle&&(e.ctrlKey||e.metaKey)&&!e.shiftKey&&!stack.length)panel().reveal([id]);
    const targetId=panel().pick(extend?{shiftKey:false}:e,id,scale);
    if (!targetId || !selected.includes(targetId)) return;
    e.preventDefault();
    const zoom=surface.getBoundingClientRect().width/scene.width;
    drag={id:targetId,axis,scale,zoom,extend,geometry:geometry(),x:e.clientX,y:e.clientY,base:read().draft,pointer:e.pointerId,
      cx:rect.left+rect.width/2,cy:rect.top+rect.height/2,width:rect.width,height:rect.height};
    surface.setPointerCapture(e.pointerId);
  };
  function sample(e) {
    const {id,axis,scale,zoom,x,y,base,cx,cy,width,height}=drag;
    guides.hidden=true;
    if(Math.hypot(e.clientX-x,e.clientY-y)<3)return base;
    drag.moved=true;point=lastClick=null;
    const ratio=Math.hypot(e.clientX-cx,e.clientY-cy)/Math.max(1,Math.hypot(x-cx,y-cy));
    const ratioX=Math.max(.01,1+(e.clientX-x)/Math.max(1,width/2)),ratioY=Math.max(.01,1+(e.clientY-y)/Math.max(1,height/2));
    let dx=(e.clientX-x)/zoom,dy=(e.clientY-y)/zoom;
    const lock=e.shiftKey?(Math.abs(dx)>=Math.abs(dy)?'y':'x'):null;
    if(lock==='x')dx=0;
    if(lock==='y')dy=0;
    const snap=!axis&&snapping()&&!e.altKey&&drag.geometry;
    const sx=snap&&lock!=='x'&&snap.axis('x',dx,5/zoom);
    const sy=snap&&lock!=='y'&&snap.axis('y',dy,5/zoom);
    vertical.hidden=!sx;horizontal.hidden=!sy;
    if(sx){dx=sx.delta;vertical.style.left=sx.target+'px';}
    if(sy){dy=sy.delta;horizontal.style.top=sy.target+'px';}
    feedback.textContent=scale?'× '+ratio.toFixed(2):axis==='x'?'宽 × '+ratioX.toFixed(2):axis==='y'?'高 × '+ratioY.toFixed(2):'ΔX '+Math.round(dx)+'   ΔY '+Math.round(dy);
    const outer=surface.getBoundingClientRect();
    feedback.style.left=Math.max(0,Math.min(scene.width-136/zoom,(e.clientX-outer.left+14)/zoom))+'px';
    feedback.style.top=Math.max(0,Math.min(scene.height-28/zoom,(e.clientY-outer.top+16)/zoom))+'px';
    guides.hidden=false;
    if(!axis&&!dx&&!dy)return base;
    if(scale||axis==='x'&&e.shiftKey||axis==='y'&&e.shiftKey)return panel().move(base,id,0,0,scale?ratio:axis==='x'?ratioX:ratioY);
    if(axis==='x')return panel().resize(base,id,'x',ratioX);
    if(axis==='y')return panel().resize(base,id,'y',ratioY);
    return panel().move(base,id,dx,dy);
  }
  // While dragging one unkeyed built-in video, only its transform changes.
  // Keep the decoded frame attached. Restore React's committed styles before
  // every commit/cancellation, including a drag back to the starting point.
  function previewTransform(next){
    const {id,base}=drag;
    const n=graph.nodes.get(id);
    const state=read();
    if(selected.length!==1||n?.component!=='Video'||n.keys?.length||n.group||
       graph.children.get(id)?.length||state.current.manifest.art||scene.regions?.length||
       state.bound.graph!==graph||state.draft!==base||document.body.dataset.frame!==String(state.frame))return false;
    const layer=drag.layer??=Array.from(surface.querySelectorAll('#art [data-layer]')).find(el=>el.dataset.layer===id);
    if(!layer?.isConnected||!layer.querySelector('video'))return false;
    const tr=layerFrame(graph,next,state.frame).nodes.get(id).tr;
    const [w,h]=n.size??[scene.width,scene.height];
    const sx=tr.scaleX??tr.scale,sy=tr.scaleY??tr.scale,affine=Array.isArray(tr.matrix)&&Math.abs(sx-sy)>1e-8;
    const style={left:tr.pivot[0]-w/2+'px',top:tr.pivot[1]-h/2+'px',transform:affine?'matrix('+tr.matrix.join(',')+',0,0)':'scale('+sx+','+sy+')'};
    if(!drag.restore){
      const old={left:layer.style.left,top:layer.style.top,transform:layer.style.transform};
      drag.restore=()=>Object.assign(layer.style,old);
      drag.targets=Array.from(hits.children).filter(hit=>hit.dataset.hit===id);
    }
    Object.assign(layer.style,style);
    const rect=box({tr,size:n.size});
    for(const hit of drag.targets)for(const [field,value] of Object.entries(rect))hit.style[field]=value+'px';
    return true;
  }
  function cancel() {
    point=null;
    if (!drag) return;
    const {base}=drag;
    drag.restore?.();
    drag=null;guides.hidden=true;
    preview(base);
  }
  surface.onpointermove=e=>{
    if(point?.pointer===e.pointerId&&Math.hypot(e.clientX-point.x,e.clientY-point.y)>=3){
      const start=point.start;point=null;start();
    }
    if (drag?.pointer!==e.pointerId) return;
    try {
      const next=sample(e);
      if(!previewTransform(next)){
        drag.restore?.();drag.restore=undefined;
        preview(next);
      }
    } catch (err) { cancel();error(err); }
  };
  surface.onpointerup=e=>{
    if(point?.pointer===e.pointerId&&Math.hypot(e.clientX-point.x,e.clientY-point.y)<3){
      delete point.start;cycle=point;point=drag=null;guides.hidden=true;
      panel().reveal([cycle.id]);return;
    }
    point=null;
    if (drag?.pointer!==e.pointerId) return;
    try {
      const next=sample(e);
      const {extend,id,moved,base}=drag;
      if(!moved&&lastClick?.id===id)lastClick.at=performance.now();
      drag.restore?.();
      drag=null;guides.hidden=true;
      if(extend&&!moved)panel().pick({shiftKey:true},id,false);
      if(next!==base)commit(next);
      else if(moved)preview(base);
    } catch (err) { cancel();preview(read().draft);error(err); }
  };
  surface.onlostpointercapture=surface.onpointercancel=cancel;
  window.addEventListener('blur',cancel);
  window.addEventListener('keydown',e=>{
    if ((drag||point) && e.key==='Escape') {
      e.preventDefault();e.stopImmediatePropagation();cancel();
    }
  },true);
  return {hitMode,highlight,candidates,box,align,translate,cancel,dragging:()=>!!drag,
    related(ids){
      related=ids;
      for(const node of hits.children)node.classList.toggle('related',!node.classList.contains('outline')&&ids.has(node.dataset.hit));
    },
    selection(ids){selected=ids;draw();},
    update(visuals,next){art=visuals;graph=next;masks.clear();
      const isolated=surface.querySelector('#art').hidden;
      for(const id of samples.keys())if(!isolated||!graph.nodes.has(id))samples.delete(id);
      for(const {row,input} of art){
        if(row.alpha===0)masks.set(row.id,{w:1,h:1,bits:[0]});
        else if(row.hitAreas)masks.set(row.id,{areas:row.hitAreas});
        else if(row.pickMask)masks.set(row.id,row.pickMask);
        else if(isolated&&!playing()&&input.asset&&row.content?.asset?.kind==='image'&&!input.mediaFrame)
          sampleImage(row.id,input);
      }
      draw();}};
}
