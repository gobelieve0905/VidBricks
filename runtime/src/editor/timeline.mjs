import {icon,kind,decorate} from './icons.mjs';
import {ui} from '../../../src/language.mjs';
import {imeKey} from '../../../src/keyboard.mjs';
import {shortcutText} from './commands.mjs';
import {splitter} from './splitter.mjs';
import {trackEdit} from './track-edit.mjs';

export function timelineUI(scene,transport,{preview,preseek,snapping,toggleSnap,keyControl,wideCurves}){
  let magnet,keyTools;
  function updateSnap(){
    if(!magnet)return;
    const on=snapping();
    const title=on?ui('关闭智能吸附','Disable snapping'):ui('开启智能吸附','Enable snapping');
    magnet.setAttribute('aria-pressed',on);
    magnet.setAttribute('aria-label',title);
    magnet.dataset.command=title;
    magnet.title=title+ui('  N · 拖动时按 Alt 临时忽略','  N · Hold Alt while dragging to bypass');
  }
  function run(name){
    if(name==='snap')toggleSnap();
    else keyControl(name)?.click();
  }
  function syncKeys(value){
    if(!keyTools)return;
    for(const [name,button] of Object.entries(keyTools)){
      const control=keyControl(name);
      button.disabled=!control||control.disabled;
      if(name==='toggle'){
        const on=control?.getAttribute('aria-pressed')==='true';
        button.setAttribute('aria-pressed',on);
        const title=on?ui('删除关键帧','Remove keyframe'):ui('添加关键帧','Add keyframe');
        button.title=title+'  K';
        button.dataset.command=title;
        button.setAttribute('aria-label',title);
      }
    }
    const tree=rulerTrack?.closest('.tree');
    if(tree){
      for(const dot of tree.querySelectorAll('.tick.current'))dot.classList.remove('current');
      for(const dot of tree.querySelectorAll('.tick[data-frame="'+value+'"]'))dot.classList.add('current');
    }
  }
  function resize(handle,apply){
    const layout=splitter(handle,{
      key:'timelineHeight',label:ui('调整时间轴高度','Resize timeline'),apply,
      bounds:()=>[160,Math.min(285,innerHeight*.30),Math.max(160,Math.min(innerHeight*.65,innerHeight-240))]
    });
    window.addEventListener('resize',layout);
  }
  const duration=scene.duration??scene.timing.duration;
  const frame=document.createElement('input');
  frame.type='number';frame.min=0;frame.max=duration-1;
  frame.title=ui('当前帧','Current frame');
  frame.setAttribute('aria-label',frame.title);
  const counter=document.createElement('label');
  frame.id='currentFrame';
  let warmup;
  const cancelWarmup=()=>clearTimeout(warmup);
  function anticipate(at){
    cancelWarmup();
    if(!preseek||!Number.isSafeInteger(at))return;
    warmup=setTimeout(()=>{
      try{preseek(at);}catch{ /* Normal seek handles media errors. */ }
    },8);
  }
  frame.addEventListener('input',()=>anticipate(frame.valueAsNumber));
  frame.addEventListener('change',cancelWarmup);
  frame.addEventListener('blur',cancelWarmup);
  counter.htmlFor=frame.id;
  counter.className='counter';
  counter.title=ui('时间码（分、秒、帧）','Timecode (minutes, seconds, frames)');
  const elapsed=document.createElement('strong');
  const pad=n=>String(n).padStart(2,'0');
  const time=(f,fps=scene.fps)=>[Math.floor(f/fps/60),Math.floor(f/fps)%60,f-Math.ceil(Math.floor(f/fps)*fps)].map(pad).join(':');
  const length=document.createElement('span');
  length.textContent='/ '+time(duration);
  counter.append(elapsed,length);
  transport.append(counter);
  const entry=document.createElement('label');
  entry.className='frame';
  entry.append(frame,ui('帧','f'));
  transport.append(entry);
  let level=0,searching=false;
  function scale({tree,visible}){
    if(visible<=0)return;
    // Preserve the old 6× range for short clips and spread adjacent keys apart.
    const maxZoom=Math.max(6,24*(to-from)/visible);
    tree.style.setProperty('--zoom',maxZoom**(level/100));
  }
  // Scale just the track area. The labels remain pinned when the tree scrolls.
  let rulerTrack,from,to;
  function position(){
    if(!rulerTrack?.isConnected)return;
    const tree=rulerTrack.closest('.tree');
    const width=rulerTrack.getBoundingClientRect().width;
    const labels=rulerTrack.previousElementSibling.offsetWidth;
    const fraction=(frame.valueAsNumber-from)/(to-from);
    return {tree,width,visible:tree.clientWidth-labels,fraction};
  }
  function tick(value,transportOnly=false){
    const view=preview?.(),source=view?.source??scene;
    const frames=view?.sample.graph.duration??scene.duration??scene.timing.duration;
    if(frame.max!==String(frames-1))frame.max=frames-1;
    const formatted='/ '+time(frames,source.fps);
    if(length.textContent!==formatted)length.textContent=formatted;
    if(!transportOnly)syncKeys(view?.frame??value);
    frame.value=view?.frame??value;
    elapsed.textContent=time(view?.frame??value,source.fps);
    if(level===0)return;
    const box=position();
    if(!box||box.fraction<0||box.fraction>=1)return;
    const {tree,width,visible,fraction}=box;
    const x=fraction*width-tree.scrollLeft;
    if(x<0 || x>visible)tree.scrollLeft=width*fraction-visible*.25;
  }
  function toolbar({nav,head,tree,search,button,actions,graph,mode,ids,solo,clip,expanded,scope}){
    const total=graph.all.filter(n=>!n.removed).length;
    head.replaceChildren();
    const title=document.createElement('strong');
    title.innerHTML=icon('layers',17)+ui('图层','Layers')+'<small>'+total+'</small>';
    function item(name,glyph,fn,disabled=false,on=false){
      const b=button(name,fn,on?'on':'');decorate(b,glyph);b.disabled=disabled;
      if(glyph==='plus'||glyph==='minus')b.dataset.hint=glyph==='plus'?ui('放大时间轴','Zoom in on timeline'):ui('缩小时间轴','Zoom out on timeline');
      return b;
    }
    const command=(name,glyph,fn,disabled,key='')=>{
      const b=item(name,glyph,fn,disabled);
      b.dataset.command=name;
      if(key){
        b.dataset.key=shortcutText(key);
        b.title+='  '+b.dataset.key;
      }
      return b;
    };
    const find=command(ui('搜索图层','Search layers'),'search',()=>{
      searching=!searching;
      if(searching){title.hidden=true;search.hidden=false;search.focus();}
      else {search.value='';search.oninput();search.hidden=true;title.hidden=false;}
    });
    search.onkeydown=e=>{if(e.key==='Escape'&&!imeKey(e))find.click();};
    title.hidden=searching;search.hidden=!searching;
    head.append(title,search,find,item(ui('展开或收起所有组','Expand or collapse all groups'),'collapse',()=>{
      if(expanded.size)expanded.clear();
      else for(const n of graph.all)if(n.group)expanded.add(n.id);
      actions.render();
    }));
    const spacer=document.createElement('i');
    const fill=document.createElement('span');fill.className='fill';
    const current=graph.nodes.get(ids.at(-1));
    const more=item(ui('更多图层操作','More layer actions'),'more',()=>{});
    const extras=document.createElement('div');
    extras.className='extras';extras.popover='auto';more.classList.add('more');
    more.popoverTargetElement=extras;
    extras.onclick=()=>{if(extras.matches(':popover-open'))extras.hidePopover();};
    extras.append(
      command(ui('复制','Copy'),'copy',actions.copy,!ids.length,'⌘C'),
      command(ui('粘贴','Paste'),'paste',actions.paste,!clip,'⌘V'),
      command(current?.hidden?ui('显示','Show'):ui('隐藏','Hide'),current?.hidden?'hidden':'eye',actions.hide,!ids.length),
      command(current?.locked?ui('解锁','Unlock'):ui('锁定','Lock'),current?.locked?'unlock':'lock',actions.lock,!ids.length)
    );
    magnet=command(ui('智能吸附','Snapping'),'magnet',toggleSnap,false,'N');
    magnet.classList.add('magnet');
    updateSnap();
    const keys=document.createElement('div');
    keys.className='keyTools';
    keyTools={
      previous:command(ui('上一关键帧','Previous keyframe'),'left',()=>run('previous'),true,'['),
      toggle:command(ui('添加关键帧','Add keyframe'),'keyframe',()=>run('toggle'),true,'K'),
      next:command(ui('下一关键帧','Next keyframe'),'right',()=>run('next'),true,']')
    };
    keys.append(...Object.values(keyTools));
    const curve=command(ui('展开动效曲线','Expand motion curves'),'curve',wideCurves,!current||current.disabled);
    curve.classList.add('openCurves');
    keys.append(curve);
    nav.replaceChildren(
      command(ui('编组','Group'),'group',actions.group,!ids.length,'⌘G'),
      command(ui('创建副本','Duplicate'),'duplicate',actions.duplicate,!ids.length,'⌘D'),
      more,extras,spacer.cloneNode(),keys,fill);
    if(scope)nav.append(button(ui('返回上级','Back'),actions.back,'back'));
    if(solo.length)nav.append(button(ui('取消隔离','Clear solo'),actions.solo,'back'));
    const audio=item(ui('仅音频','Audio only'),'music',actions.audio,false,mode==='audio');
    audio.dataset.command=mode==='audio'?ui('显示全部图层','Show all layers'):audio.title;
    audio.dataset.hint=mode==='audio'?audio.dataset.command:ui('只显示音频图层','Show audio layers only');
    audio.setAttribute('aria-pressed',mode==='audio');
    nav.append(magnet,audio);
    if(preview?.())nav.replaceChildren(document.createTextNode(ui('AI 预览 · 只读','AI preview · Read only')),fill,audio);
    const slider=document.createElement('input');
    slider.type='range';slider.min=0;slider.max=100;slider.step=1;slider.value=level;
    slider.setAttribute('aria-label',ui('时间轴缩放','Timeline zoom'));
    function update(value,pointer){
      slider.value=value;
      const box=position();
      if(!box?.width)return;
      const {width,visible,fraction}=box;
      const x=fraction*width-tree.scrollLeft;
      const anchor=pointer??(x>=0&&x<=visible?x:visible/2);
      const at=(tree.scrollLeft+anchor)/width;
      level=+slider.value;
      scale(box);
      tree.scrollLeft=at*position().width-anchor;
    }
    let scrollLeft=tree.scrollLeft;
    tree.onscroll=()=>{
      if(scrollLeft===tree.scrollLeft)return;
      scrollLeft=tree.scrollLeft;
      drawDivisions();
    };
    tree.onwheel=e=>{
      if((!e.ctrlKey&&!e.metaKey)||!e.deltaY)return;
      e.preventDefault();
      if(tree.querySelector('.bar:active,.tick:active'))return;
      const left=tree.querySelector('.ruler .info').getBoundingClientRect().right;
      update(level-Math.sign(e.deltaY)*5,Math.max(0,e.clientX-left));
    };
    slider.oninput=()=>update(slider.value);
    slider.ondblclick=()=>update(0);
    nav.append(spacer,item(ui('缩小','Zoom out'),'minus',()=>update(level-5)),slider,
      item(ui('放大','Zoom in'),'plus',()=>update(level+5)),
      command(ui('适应时间轴','Fit timeline'),'fit',()=>update(0)));
  }
  function decorateRow(n,label,bar,opened,solo){
    const type=kind(n);
    label.dataset.kind=type;
    const [eye,lock,single,toggle,title]=label.children;
    eye.title=n.hidden?ui('显示图层','Show layer'):ui('隐藏图层','Hide layer');
    lock.title=n.locked?ui('解锁图层','Unlock layer'):ui('锁定图层','Lock layer');
    single.title=solo?ui('取消独显','Stop soloing layer'):ui('独显图层','Solo layer');
    if(n.group)toggle.title=opened?ui('折叠组','Collapse group'):ui('展开组','Expand group');
    for(const [b,glyph,on] of [[eye,n.invisible?'hidden':'eye',n.invisible],[lock,n.disabled?'lock':'unlock',n.disabled],[single,'solo',solo]]){
      decorate(b,glyph);b.classList.toggle('on',on);b.setAttribute('aria-pressed',!!on);
    }
    toggle.className='toggle';
    if(n.group){decorate(toggle,opened?'down':'right');toggle.setAttribute('aria-expanded',opened);}
    else toggle.disabled=true;
    const caption=document.createElement('span');
    caption.textContent=title.textContent;
    title.innerHTML=icon(type,15);
    title.append(caption);
    if(bar){
      bar.dataset.kind=type;
      const caption=document.createElement('span');
      caption.innerHTML=icon(type,13);
      caption.append(n.name);
      bar.append(caption);
    }
  }
  function columns(label,name){
    const text=document.createElement('div');text.textContent=text.title=name;
    label.append(text);
    for(const [glyph,title] of [['eye',ui('显示','Visibility')],['lock',ui('锁定','Lock')],['solo',ui('独显','Solo')]]){
      const column=document.createElement('span');
      column.title=title;column.dataset.hint=title;column.innerHTML=icon(glyph,13);label.append(column);
    }
  }
  // Choose frame-aligned divisions based on actual track width and zoom.
  const divisions=new ResizeObserver(()=>{
    const box=position();
    if(!box)return;
    scale(box);
    drawDivisions();
  });
  function drawDivisions(){
    const track=rulerTrack;
    const tree=track.closest('.tree');
    if(!tree)return;
    const width=track.getBoundingClientRect().width;
    if(!width)return;
    const span=to-from;
    const fps=preview?.()?.source.fps??scene.fps;
    const minStep=span*(to>=fps*60?96:70)/width;
    const seconds=[1,2,5,10,15,30,60,120,300,600,1200,1800,3600];
    const frames=[1,2,3,4,5,6,8,10,12,15,20,24,25,30].filter(n=>Math.round(fps)%n===0);
    const step=[...frames,...seconds.map(n=>Math.round(n*fps))].find(n=>n>=minStep)??Math.ceil(minStep);
    const unit=width/span;
    const minor=unit>=8?1:step/[5,4,3,2,1].find(n=>step%n===0);
    tree.style.setProperty('--minor',minor*unit+'px');
    tree.style.setProperty('--step',(unit>=8?1:step)*unit+'px');
    // Keep timecode labels bounded by the viewport even for long compositions.
    const stride=step*unit;
    const first=Math.max(0,Math.floor(tree.scrollLeft/stride)-1)*step;
    const limit=Math.min(span,(tree.scrollLeft+tree.clientWidth)/unit+step);
    const marks=track.querySelector('.marks');
    const range=[first,Math.ceil(limit/step),step].join('/');
    if(marks.dataset.range===range)return;
    marks.dataset.range=range;
    const ticks=document.createDocumentFragment();
    for(let i=first;i<limit;i+=step){
      const f=from+i-origin;
      if(width*(1-i/span)<(Math.abs(f)<fps*60?46:68))break;
      const mark=document.createElement('span');
      if(i===0)mark.dataset.start='';
      mark.textContent=time(Math.abs(f),fps).slice(Math.abs(f)<fps*60?3:0);
      if(f<0)mark.prepend('−');
      mark.style.left=100*i/span+'%';
      ticks.append(mark);
    }
    marks.replaceChildren(ticks);
  }
  let origin;
  const currentFps=()=>preview?.()?.source.fps??scene.fps;
  function ruler(track,start,end,offset){
    divisions.disconnect();
    track.dataset.start=start;track.dataset.end=end;
    rulerTrack=track;from=start;to=end;origin=offset;
    const marks=document.createElement('div');
    marks.className='marks';
    const fps=currentFps();
    const preview=document.createElement('output');
    preview.hidden=true;
    preview.setAttribute('aria-hidden','true');
    track.append(marks,document.createElement('b'),preview);
    cancelWarmup();
    track.addEventListener('pointerdown',cancelWarmup);
    track.addEventListener('pointermove',e=>{
      const box=track.getBoundingClientRect();
      const tree=track.closest('.tree');
      const count=end-start;
      const index=Math.max(0,Math.min(count-1,Math.round((e.clientX-box.left)*count/box.width)));
      const x=index*box.width/count;
      const frame=start+index-offset;
      if(!e.buttons&&e.pointerType!=='touch')anticipate(start+index);
      preview.value=(frame<0?'−':'')+time(Math.abs(frame),fps);
      preview.hidden=false;
      const right=tree.getBoundingClientRect().left+tree.clientWidth-box.left;
      preview.style.left=Math.max(tree.scrollLeft,Math.min(x-36,right-76))+'px';
      track.style.setProperty('--hover',x+'px');
    });
    track.onpointerleave=track.onpointercancel=()=>{cancelWarmup();preview.hidden=true;};
    divisions.observe(track);
  }
  function frameAt(clientX) {
    const box=rulerTrack.getBoundingClientRect();
    const f=from-origin+Math.round((clientX-box.left)*(to-from)/box.width);
    return Math.max(0,Math.min((scene.duration??scene.timing.duration)-1,f));
  }
  return {frameAt,frame,tick,run,trackEdit,updateSnap,resize,toolbar,decorateRow,columns,ruler,styles};
}

const styles=`
:host{--label:var(--rail,236px);color:#dadbe0;font:12px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
section{background:#19191d;box-shadow:none;border-color:var(--line)}
.handle{position:absolute;z-index:4;top:-3px;width:100%;height:6px;background:transparent;touch-action:none}
.handle:hover,.handle:focus-visible,.handle:active{background:var(--highlight)}
.handle:before{content:"";position:absolute;background:#56565f;border-radius:2px;width:36px;height:3px;top:2px;left:calc(50% - 18px)}
header,nav{height:45px;background:var(--bg);border-bottom:1px solid var(--line);gap:3px;padding:0 12px;scrollbar-width:none}
header{position:absolute;top:1px;left:0;width:var(--label);border-right:1px solid var(--line);z-index:2}
header strong{font-size:14px;color:#f2f2f4;display:flex;align-items:center;gap:9px;flex:1;padding-left:5px}
header small{font-weight:500;color:#aaaab4;background:#2a2a30;border-radius:5px;padding:1px 6px}
nav{margin-left:var(--label);padding-left:15px}
nav .more{anchor-name:--more}
.extras{margin:0;padding:0;border:0;gap:inherit;color:inherit;background:none}
.extras:not(:popover-open){display:flex;position:static;overflow:visible}
.extras:popover-open{position-anchor:--more;inset:auto auto anchor(top) anchor(left);margin-bottom:6px;background:#28282f;padding:5px;border:1px solid #43434b;border-radius:9px;box-shadow:0 8px 28px #0008}
.extras:popover-open button.icon{display:flex;align-items:center;justify-content:start;gap:9px;padding-inline:10px;font-size:12px;width:100%;height:32px;min-width:130px}
nav button.more{display:none}
nav i{height:16px;border-left:1px solid #38383e;margin:0 7px}
.fill{flex:1}
button, input{border:0;background:none;border-radius:6px}
button{cursor:pointer;color:#b5b5bf}
button:hover:not(:disabled),button.on{background:#303036;color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
button:focus-visible,input:focus-visible{outline:1px solid var(--accent)}
button.icon{font-size:0;display:inline-grid;place-content:center;flex:none;height:28px;width:28px;padding:0}
svg{pointer-events:none}
header input[type=search]{flex:1;width:0;min-width:0;padding:6px 8px;background:#121215}
nav input[type=range]{width:82px;height:3px;min-height:0;padding:0;accent-color:var(--accent);cursor:pointer}
nav .back{background:var(--wash);color:var(--accent)}
.tree{scrollbar-color:#414146 transparent;overscroll-behavior:contain}
.row{height:32px;min-width:100%;width:calc(var(--label) + (100% - var(--label)) * var(--zoom,1));background:#17171b;--label:var(--rail,236px)}
.row:not(.ruler){border-bottom-color:#242428}
.row:hover{background:#202026}
.row.selected,.row.selected:hover{background:#322620}
.row .info{position:sticky;left:0;z-index:2;background:#1c1c20;border-color:var(--line);height:100%;padding:0 9px;--label:var(--rail,236px)}
.row:hover .info{background:#26262c}
.row.selected .info{background:#412f25;box-shadow:inset 2px 0 var(--accent)}
.info button{flex:0 0 22px!important;min-width:0;color:#898992}
.info button svg{width:14px}
.info button:hover{background:#38383f;color:#fff}
.info button.on{color:var(--accent)}
.info .toggle{order:-2;flex-basis:16px!important;padding:0}
.toggle:disabled{opacity:0}
.info .name{display:flex;align-items:center;gap:8px;flex:1!important;order:-1;font-size:12.5px;letter-spacing:.1px;color:#e0e0e7;padding-left:3px}
.info .name span{overflow:hidden;text-overflow:ellipsis}
.info .name svg{flex:none;color:var(--ink)}
.info .name:hover{background:transparent;color:white}
.info .icon:nth-child(3):not(.on){opacity:.62}
.info:hover .icon:nth-child(3),.info .icon:nth-child(3):focus-visible{opacity:1}
.ruler{height:30px;background:#1c1c20;z-index:3}
.ruler .info{padding-left:18px;color:#898995;font-size:11px;font-weight:450}
.ruler .info div{font-weight:500;overflow:hidden;text-overflow:ellipsis;margin-right:auto}
.ruler .info span{display:grid;place-content:center;flex-basis:22px}
.ruler .track{font:11px ui-monospace,monospace;color:#b4b4c1;touch-action:none;overflow:clip;background:repeating-linear-gradient(to right,#44444b 0 1px,transparent 1px var(--minor)) left bottom/100% 5px no-repeat}
.ruler .track span{position:absolute;top:4px;padding-left:8px;pointer-events:none}
.track{background:repeating-linear-gradient(90deg,#ffffff0c 0 1px,transparent 1px var(--step))}
.ruler .track:after,.track>.playline{background:var(--accent);width:1.5px;top:0;bottom:-1px;height:auto;z-index:1}
.ruler .track span[data-start]{padding-left:13px}
.ruler .track output{position:absolute;z-index:2;top:2px;pointer-events:none;background:#44444e;color:#fff;border-radius:4px;padding:2px 6px;font-size:11px}
.ruler .track:has(output:not([hidden])):before{content:"";position:absolute;left:var(--hover);top:0;bottom:0;width:1px;background:#fffa;pointer-events:none}
.ruler .track b{position:absolute;left:clamp(5px,var(--play),100% - 6px);top:1px;background:var(--accent);width:11px;height:15px;transform:translateX(-44%);clip-path:polygon(0 0,100% 0,100% 68%,50% 100%,0 68%);opacity:var(--play-opacity);pointer-events:none}
[data-kind]{--ink:#98bff9;--clip:#30476a}
[data-kind=image]{--ink:#b4a5ff;--clip:#4b4276}
[data-kind=text]{--ink:#ffbf8d;--clip:#6b4736}
[data-kind=group]{--ink:#83d6c7;--clip:#28534e}
[data-kind=layers]{--ink:#a5a9c6;--clip:#3a3a50}
[data-kind=music]{--ink:#b4dc93;--clip:#3d562e}
.bar[data-kind]{height:24px;top:3px;border-radius:5px;color:var(--ink);background:var(--clip);box-shadow:inset 0 0 0 1px #ffffff10,inset 3px 0 var(--ink);overflow:hidden;user-select:none}
.bar span{display:flex;align-items:center;gap:6px;pointer-events:none;padding:0 10px;height:100%;font-size:12px;font-weight:500}
.bar svg{flex:none}
.bar i{background:transparent;top:0;width:8px;z-index:1}
.row.replaceTarget .track{background-color:#493020;box-shadow:inset 0 0 0 1px #ff934e}
.row.replaceTarget .bar{outline:2px solid #ff934e;outline-offset:-2px;background:#743f24}
.row.replaceTarget .info{background:#493020}
.row.replaceTarget .bar::after{content:'松开预览替换';display:grid;place-items:center;position:absolute;inset:0;background:#492813ed;color:#ffbb88;pointer-events:none;white-space:nowrap}
:host(:lang(en)) .row.replaceTarget .bar::after{content:'Drop to preview replacement'}
.bar i[data-edge=end]{right:0}
.bar:hover i,.selected .bar i{background:#ffffff24}
.selected .bar{outline:1.5px solid var(--ink);outline-offset:-1px}
.dim .bar{opacity:.4}
.repeat{height:24px}
.keyTools{display:flex;align-items:center;background:#151519;border-radius:6px}
.keyTools button.icon{width:24px;min-height:24px;height:26px}
.keyTools button:nth-child(2){color:var(--accent)}
.keyTools button[aria-pressed=true] svg{fill:currentColor}
.magnet[aria-pressed=true],.magnet[aria-pressed=true]:hover{background:#193e3c;color:#72e6d8}
.row.selected:has(.tick){height:52px}
.row.selected.keyLanes:has(.tick){height:calc(52px + var(--lanes)*28px)}
.row.selected.keyLanes:has(.tick) .info{padding-bottom:calc(17px + var(--lanes)*28px)}
.row .info .expandKeys{position:absolute;bottom:0;left:10px;height:20px;color:#ffb582}
.row.keyLanes .info .expandKeys{bottom:auto;top:30px}
.keyLane .editKeyValue{position:absolute;top:2px;z-index:4;width:70px;transform:translateX(-50%);padding:2px 4px;background:#24242a;color:white;border:1px solid #ffae68}
.assistantRange{position:absolute;inset-block:0;background:#ff914e50;border-inline:1px solid #ffa769;pointer-events:none}
.keyName,.keyLane{position:absolute;left:0;width:100%;height:28px;line-height:28px;border-top:1px solid #ffffff10}
.keyName{padding-left:34px;color:#cccdd4;font-size:11px}
.keyLane{background:#16171b}
.row .keyLane .keyValue{position:absolute;transform:translateX(-50%);top:3px;height:21px;padding:0 5px;min-width:12px;border-radius:4px;background:#373138;color:#ffcb99;font:11px ui-monospace,monospace}
.row .keyLane .dense:not(:hover,:focus){font-size:0;width:12px}
.row .keyLane .keyValue:is(:hover,:focus){z-index:2;background:#68462d}
.row.selected:has(.tick) .track{box-shadow:inset 0 -21px #0003}
.row.selected:has(.tick) .info{padding-bottom:17px}
.row .tick{display:grid;place-content:center;top:8px;left:0;min-height:16px;min-width:16px;width:16px;height:16px;padding:0;z-index:1;transform:translateX(-50%);pointer-events:auto;cursor:ew-resize;touch-action:none}
.row .tick:before{content:"";width:8px;height:8px;transform:rotate(45deg);background:#ffe0ac;border:1.5px solid #241809;box-shadow:0 1px 3px #0007;border-radius:2px}
.row .tick:hover{background:transparent}
.row .tick[aria-pressed=true]:before{background:#68f1dc;border-color:#14342f;box-shadow:0 0 0 1px #bafff4,0 0 7px #59f3e178}
.row .tick[aria-pressed=true].current:before{border-color:#fff;background:#ff944e;box-shadow:0 0 0 2px #56c7b8}
.row .tick:focus-visible{outline:1px solid #ffcb94;outline-offset:1px}
.row .tick:hover:before,.row .tick.current:before{background:var(--accent);border-color:white}
.row .tick:active:before{background:#59f3e1}
.selected .tick{top:31px}
.row .track>.tick[data-frame="0"]{margin-left:7px}
.tree.snapped .track:before{content:"";position:absolute;left:var(--snap);top:0;bottom:-1px;background:#59f3e1;width:1px;pointer-events:none;z-index:2}
.row .bar:active{cursor:grabbing}
.row .bar:hover i:before,.row.selected .bar i:before{content:"";position:absolute;left:3px;top:6px;bottom:6px;width:2px;border-radius:2px;background:#fff9}
.row .info[data-place=inside]{box-shadow:inset 0 0 0 2px #59f3e1;background:#173c3c}
.row .info[data-place=above]{box-shadow:inset 0 2px #59f3e1}
.row .info[data-place=below]{box-shadow:inset 0 -2px #59f3e1}
footer.drag{background:#111116ee;color:#f7f7fc;border:1px solid #51515f;white-space:pre;font-variant-numeric:tabular-nums}
.layerMenu{background:#28282e;border-color:#404047;padding:5px;z-index:10}
.layerMenu button{color:#ededf2;padding:6px 14px}
footer{position:absolute;bottom:8px;right:12px;display:none;pointer-events:none;padding:7px 12px;border-radius:6px;background:#37373e}
footer:has(.error),footer.drag{display:flex;z-index:4}
.empty{padding:24px;text-align:center;color:#a5a5af}
@container (max-width:1020px){
  nav i{margin:0 3px}nav{gap:2px;padding-inline:9px}nav input[type=range]{width:62px}
}
@container (max-width:960px){
  nav button.more{display:inline-grid}.extras:not(:popover-open){display:none}
}
@container (max-width:800px){
  nav button.icon{width:26px}
  nav:has(.back) input[type=range],nav i{display:none}
}
@container (max-width:860px){
  nav:has(.back) .keyTools button:not(:nth-child(2)){display:none}
  nav:has(.back) input[type=range]{display:none}
}
@container (max-width:740px){
  nav{padding:0 6px}
  .row,.row .info{--label:206px}
  header{width:206px;padding-inline:6px}
  nav{margin-left:206px}
}
@container (max-width:670px){
  nav .keyTools button:not(:nth-child(2)){display:none}
}
@container (max-width:610px){
  .row,.row .info{--label:170px}
  header{width:170px}
  nav{margin-left:170px}
  nav input[type=range],header small{display:none}
}
@container (max-width:540px){
  header,nav{height:36px;padding-block:2px}
  header{position:static;width:100%;order:-1}
  nav{margin-left:0}
  nav .back{padding-inline:4px}
  nav:has(.back) .keyTools{display:none}
  nav:has(.back) button.icon{width:21px}
  nav button.icon{width:24px}
}
`;
