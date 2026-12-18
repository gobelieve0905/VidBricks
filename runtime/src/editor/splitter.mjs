import {ui} from '../../../src/language.mjs';

// Panel sizes are preferences. Only clamp the rendered size when space is tight.
export function splitter(handle,{key,label,vertical=false,bounds,apply,direction=()=>1}){
  const storage='vidbricks:editor:'+key;
  let preferred,drag,size;
  try{
    const saved=Number(localStorage.getItem(storage));
    if(Number.isFinite(saved)&&saved>0)preferred=saved;
  }catch{}
  handle.tabIndex=0;
  handle.role='separator';
  handle.title=label+ui(' · 拖动或用方向键调整，双击恢复默认',' · Drag or use arrows to resize, double-click to reset');
  handle.setAttribute('aria-label',label);
  handle.setAttribute('aria-orientation',vertical?'vertical':'horizontal');
  function layout(value=preferred){
    const [min,initial,max]=bounds();
    size=Math.round(Math.min(max,Math.max(min,value??initial)));
    handle.setAttribute('aria-valuemin',Math.round(min));
    handle.setAttribute('aria-valuemax',Math.round(max));
    handle.setAttribute('aria-valuenow',size);
    apply(size);
  }
  function save(value){
    preferred=value;
    layout();
    try{
      if(preferred===undefined)localStorage.removeItem(storage);
      else localStorage.setItem(storage,String(preferred));
    }catch{}
  }
  const position=e=>vertical?direction()*e.clientX:-e.clientY;
  function cancel(){
    if(!drag)return;
    const {id}=drag;
    drag=null;
    if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
    layout();
  }
  handle.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||drag)return;
    handle.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,offset:position(e)-size,initial:size};
  };
  handle.onpointermove=e=>{
    if(drag?.id===e.pointerId)layout(position(e)-drag.offset);
  };
  handle.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    if(size!==drag.initial)save(size);
    drag=null;
  };
  handle.onlostpointercapture=handle.onpointercancel=cancel;
  handle.ondblclick=()=>save();
  handle.onkeydown=e=>{
    const delta=vertical?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:1,ArrowDown:-1};
    if(!delta[e.key]||drag)return;
    e.preventDefault();
    layout(size+direction()*delta[e.key]*10);
    save(size);
  };
  window.addEventListener('keydown',e=>{
    if(drag&&e.key==='Escape'){
      e.preventDefault();e.stopImmediatePropagation();cancel();
    }
  },true);
  window.addEventListener('blur',cancel);
  layout();
  return Object.assign(()=>{if(!drag)layout();},{reset:()=>save()});
}
