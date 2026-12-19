import {layerFrame} from '../../../src/layers.mjs';
import {snapGeometry} from './snapping.mjs';
import {ui} from '../../../src/language.mjs';

// The hit plane uses composition units. CSS applies the same viewport scale
// to it and to the artwork. Parent transforms are already resolved per row.
export function canvas({surface,scene,pause,panel,read,preview,commit,error,snapping}) {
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
  function box(row) {
    if(row.hitBox)return row.hitBox;
    const [w,h]=row.size??[scene.width,scene.height];
    const [x,y]=row.tr.pivot;
    const width=w*row.tr.scale,height=h*row.tr.scale;
    return {left:x-width/2,top:y-height/2,width,height};
  }
  function draw() {
    const fragment=document.createDocumentFragment();
    const rects=new Map();
    function add(id,rect,outline=false) {
      const layer=document.createElement('div');
      layer.dataset.hit=id;
      if(!outline&&related.has(id))layer.classList.add('related');
      for (const [key,v] of Object.entries(rect)) layer.style[key]=v+'px';
      if (outline) {
        layer.className='outline';
        const node=graph.nodes.get(id);
        for (const action of node.scalable?['move','scale']:['move']) {
          const handle=document.createElement('button');
          handle.className=action;
          handle.title=action==='move'?ui('移动','Move'):ui('等比缩放','Scale');
          handle.setAttribute('aria-label',handle.title);
          if (action==='move') handle.textContent=node.name;
          layer.append(handle);
        }
      }
      fragment.append(layer);
    }
    for (const {row} of art) {
      const rect=box(row);
      rects.set(row.id,rect);
      if (!row.disabled) add(row.id,rect);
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
    hits.replaceChildren(fragment);
  }
  surface.onpointerdown=e=>{
    const target=e.target.closest('[data-hit]');
    if (e.button!==0 || drag || read().busy) return;
    pause();
    if (!target) { panel().restore([],panel().context().solo);return; }
    const id=target.dataset.hit,scale=e.target.classList.contains('scale');
    const rect=target.getBoundingClientRect();
    const extend=e.shiftKey&&selected.includes(id)&&!scale;
    if (!panel().pick(extend?{shiftKey:false}:e,id,scale) || !selected.includes(id)) return;
    e.preventDefault();
    const zoom=surface.getBoundingClientRect().width/scene.width;
    drag={id,scale,zoom,extend,geometry:geometry(),x:e.clientX,y:e.clientY,base:read().draft,pointer:e.pointerId,
      cx:rect.left+rect.width/2,cy:rect.top+rect.height/2};
    surface.setPointerCapture(e.pointerId);
  };
  function sample(e) {
    const {id,scale,zoom,x,y,base,cx,cy}=drag;
    guides.hidden=true;
    if(Math.hypot(e.clientX-x,e.clientY-y)<3)return base;
    drag.moved=true;
    const ratio=Math.hypot(e.clientX-cx,e.clientY-cy)/Math.max(1,Math.hypot(x-cx,y-cy));
    let dx=(e.clientX-x)/zoom,dy=(e.clientY-y)/zoom;
    const lock=e.shiftKey?(Math.abs(dx)>=Math.abs(dy)?'y':'x'):null;
    if(lock==='x')dx=0;
    if(lock==='y')dy=0;
    const snap=!scale&&snapping()&&!e.altKey&&drag.geometry;
    const sx=snap&&lock!=='x'&&snap.axis('x',dx,5/zoom);
    const sy=snap&&lock!=='y'&&snap.axis('y',dy,5/zoom);
    vertical.hidden=!sx;horizontal.hidden=!sy;
    if(sx){dx=sx.delta;vertical.style.left=sx.target+'px';}
    if(sy){dy=sy.delta;horizontal.style.top=sy.target+'px';}
    feedback.textContent=scale?'× '+ratio.toFixed(2):'ΔX '+Math.round(dx)+'   ΔY '+Math.round(dy);
    const outer=surface.getBoundingClientRect();
    feedback.style.left=Math.max(0,Math.min(scene.width-136/zoom,(e.clientX-outer.left+14)/zoom))+'px';
    feedback.style.top=Math.max(0,Math.min(scene.height-28/zoom,(e.clientY-outer.top+16)/zoom))+'px';
    guides.hidden=false;
    if(!scale&&!dx&&!dy)return base;
    return scale?panel().move(base,id,0,0,ratio):panel().move(base,id,dx,dy);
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
    const style={left:tr.pivot[0]-w/2+'px',top:tr.pivot[1]-h/2+'px',transform:'scale('+tr.scale+')'};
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
    if (!drag) return;
    const {base}=drag;
    drag.restore?.();
    drag=null;guides.hidden=true;
    preview(base);
  }
  surface.onpointermove=e=>{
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
    if (drag?.pointer!==e.pointerId) return;
    try {
      const next=sample(e);
      const {extend,id,moved,base}=drag;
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
    if (drag && e.key==='Escape') {
      e.preventDefault();e.stopImmediatePropagation();cancel();
    }
  },true);
  return {box,align,translate,cancel,dragging:()=>!!drag,
    related(ids){
      related=ids;
      for(const node of hits.children)node.classList.toggle('related',!node.classList.contains('outline')&&ids.has(node.dataset.hit));
    },
    selection(ids){selected=ids;draw();},
    update(visuals,next){art=visuals;graph=next;draw();}};
}
