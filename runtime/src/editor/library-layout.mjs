import {ui} from '../../../src/language.mjs';
import {splitter} from './splitter.mjs';
import {el,button} from './forms.mjs';

const key='vidbricks:editor:library-v1';
export function libraryLayout(get,activate){
  const prefs={tab:'assets',types:'all',sort:'default',columns:2,hidden:[],order:[]};
  try{Object.assign(prefs,JSON.parse(localStorage.getItem(key)));}catch{}
  function save(){try{localStorage.setItem(key,JSON.stringify(prefs));}catch{}}
  const bench=get('bench'),bar=get('filters'),defaults=[...bar.children];
  const panels=[];
  const names=[['left',ui('停靠左侧','Left')],['right',ui('停靠右侧','Right')],['float',ui('自由浮动','Floating')]];
  function panel(id,prefix,side){
    const box=get(id),dock=get(prefix+'Dock'),head=box.querySelector('header');
    const pos=prefs[id]??={side};
    dock.setAttribute('aria-label',ui('面板位置','Panel position'));
    for(const [value,title] of names)dock.add(new Option(title,value));
    dock.value=pos.side;
    const resize=splitter(get(prefix+'Divider'),{
      key:prefix+'Size',vertical:true,label:ui('调整面板宽度','Resize panel'),
      direction:()=>box.dataset.side==='right'?-1:1,
      bounds:()=>[220,254,Math.max(220,Math.min(480,bench.clientWidth-100))],
      apply:size=>box.style.width=size+'px'
    });
    function place(narrow){
      const float=narrow||pos.side==='float';
      box.dataset.side=float?'float':pos.side;
      dock.parentElement.title=names.find(n=>n[0]===pos.side)?.[1];
      const maxX=bench.clientWidth-box.offsetWidth;
      box.style.left=float?Math.max(0,Math.min(maxX,Math.max(get('rail').parentElement===bench?get('rail').offsetWidth:0,pos.x??(pos.side==='right'?maxX:68))))+'px':'';
      box.style.top=float?Math.max(0,Math.min(bench.clientHeight-box.offsetHeight,pos.y??6))+'px':'';
    }
    dock.onchange=()=>{pos.side=dock.value;layout();save();};
    box.addEventListener('pointerdown',()=>{for(const p of panels)p.box.classList.toggle('front',p.box===box);});
    let drag;
    head.onpointerdown=e=>{
      if(e.button||e.target.closest('button,label,input,select'))return;
      head.setPointerCapture(e.pointerId);
      drag={x:e.clientX,y:e.clientY,left:box.offsetLeft,top:box.offsetTop};
    };
    head.onpointermove=e=>{
      if(!drag||Math.abs(e.clientX-drag.x)+Math.abs(e.clientY-drag.y)<4)return;
      pos.side=dock.value='float';
      pos.x=drag.left+e.clientX-drag.x;pos.y=drag.top+e.clientY-drag.y;layout();
    };
    head.onlostpointercapture=()=>{drag=null;save();};
    panels.push({box,pos,resize,place,reset(){resize.reset();Object.assign(pos,{side,x:undefined,y:undefined});dock.value=side;}});
  }
  panel('library','library','left');panel('componentPanel','parts','right');
  function layout(){
    // Keep categories available when the resource drawer is folded or floats.
    const rail=get('rail'),library=get('library');
    const dock=bench.clientWidth>820&&library.offsetWidth&&prefs.library.side!=='float';
    if(dock&&rail.parentElement!==library)library.prepend(rail);
    if(!dock&&rail.parentElement!==bench)bench.prepend(rail);
    let free=bench.clientWidth-(dock?0:rail.offsetWidth)-320;
    for(const p of panels){
      p.resize();
      if(p.pos.side!=='float')free-=p.box.offsetWidth;
      p.place(free<0);
    }
  }
  const observer=new ResizeObserver(layout);
  observer.observe(bench);
  for(const p of panels)observer.observe(p.box);
  const menu=el('div','resourceMenu');menu.popover='auto';document.body.append(menu);
  const id=b=>b.dataset.filter;
  function arrange(){
    const items=[...new Set([...prefs.order,...defaults.map(id)])].map(k=>defaults.find(b=>id(b)===k)).filter(Boolean);
    bar.replaceChildren(...items);menu.replaceChildren();
    for(const [i,b] of items.entries()){
      b.hidden=prefs.hidden.includes(id(b));
      const line=el('div'),toggle=button((b.hidden?'○ ':'✓ ')+b.textContent.trim(),()=>{
        prefs.hidden=b.hidden?prefs.hidden.filter(k=>k!==id(b)):[...prefs.hidden,id(b)];
        arrange();
        if(b.hidden&&prefs.tab===id(b))activate(id(items.find(t=>!t.hidden)));
        save();
      });
      toggle.disabled=!b.hidden&&items.filter(t=>!t.hidden).length===1;
      line.append(toggle);
      for(const d of [-1,1]){
        const move=button(d<0?'↑':'↓',()=>{
          items.splice(i,1);items.splice(i+d,0,b);prefs.order=items.map(id);arrange();save();
        });
        move.disabled=!items[i+d];line.append(move);
      }
      menu.append(line);
    }
    menu.append(button(ui('恢复默认布局','Reset layout'),()=>{
      Object.assign(prefs,{order:[],hidden:[],separate:false,closed:false,types:'all',sort:'default',
        columns:2,list:false,folder:'*',category:''});
      for(const p of panels)p.reset();
      arrange();menu.hidePopover();get('unfold').click();activate('assets');layout();
    }));
  }
  get('customRail').onclick=()=>{menu.style.left=Math.max(0,Math.min(innerWidth-245,get('rail').getBoundingClientRect().right))+'px';menu.togglePopover();};
  if(prefs.closed)bench.dataset.library='closed';
  for(const k of ['fold','unfold'])get(k).addEventListener('click',()=>{prefs.closed=k==='fold';save();});
  arrange();layout();
  return {prefs,save,layout};
}
