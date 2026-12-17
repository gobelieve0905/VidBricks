import {ui} from './language.mjs';
import {timeModes,syncModes,effects,sourceTime,sourceToFrame} from './animation.mjs';
import {arrangeLayers,layerData,editLayers,layerGraph,layerFrame,sampleLayer,changePose,duplicateLayers,groupLayers,interpolateCurve} from './layers.mjs';
import {transformTarget} from './transform.mjs';
import {setContentValue,contentValue} from './content.mjs';

const englishOptions = {
  adaptive:'Adaptive hold', stretch:'Stretch', loop:'Loop', hold:'Hold last frame', source:'Trim source', custom:'Custom',
  action:'Action frame', start:'In point', exit:'Exit start', end:'Align end', none:'None',
  fadeIn:'Fade in', scaleIn:'Scale in', fadeOut:'Fade out', scaleOut:'Scale out'
};

export function mountLayers({studio,read,commit,save,reload,undo,redo,locked,view}){
  const host=document.createElement('aside');host.id='agent-layers';host.hidden=true;
  const root=host.attachShadow({mode:'open'});
  (view?.timeline??document.body).append(host);
  // Native Studio shortcuts see the shadow host as their event target.
  // Keep text editing, number editing and local shortcuts within this editor.
  for(const type of ['keydown','keyup'])host.addEventListener(type,event=>event.stopPropagation());
  function el(tag,label,cls){const item=document.createElement(tag);if(label!=null)item.textContent=label;if(cls)item.className=cls;return item}
  root.append(el('style',`
    :host{position:fixed;z-index:2147481998;bottom:0;left:0;right:0;color:#dee6ef;color-scheme:dark;font:12px/1.4 system-ui;--line:#343b44;--label:clamp(212px,27cqw,380px);--play:0%}
    *{box-sizing:border-box} [hidden]{display:none!important} section{container-type:inline-size;background:#171b20;border-top:1px solid #3c4652;display:flex;flex-direction:column;height:100%;box-shadow:0 -4px 16px #0003}
    nav,header,footer,.row,.info{display:flex;align-items:center;gap:4px;white-space:nowrap} nav,header,footer{padding:4px 8px;overflow:auto;flex:none;scrollbar-width:thin} nav{background:#20262d;padding-right:12px;border-bottom:1px solid var(--line)}
    nav button{flex:none;border-color:transparent;background:transparent;font-weight:500;padding:4px 7px}
    nav .separator{height:16px;flex:0 0 1px;background:#414954;margin-inline:4px}
    nav button.save{background:#b9d1ff;color:#14223b;font-weight:650}
    header input[type=search]{flex:none;width:clamp(178px,24cqw,280px);background:#15191e;padding-inline:8px}
    input::placeholder{color:#a3afbd}
    .ruler .info{color:#b9c4d0;font-weight:550}
    .ruler .info span,.info>button:nth-child(-n+3){flex:0 0 24px;text-align:center;padding:0}
    .ruler .info strong{margin-left:24px;color:inherit;overflow:hidden;text-overflow:ellipsis}
    .row.selected:hover{background:#294c6e}
    .ruler .track{font-variant-numeric:tabular-nums;color:#b9c4d0}
    .row:not(.ruler){border-bottom-color:#292f37}
    aside>p{color:#b7c1cd;white-space:normal;line-height:1.6;margin:6px 0}

    button,select,input{background:#252c34;border:1px solid var(--line);color:inherit;padding:3px 6px;border-radius:4px;font:inherit;min-height:23px}button{cursor:pointer}button:hover,button.on{background:#294769;color:#badeff;border-color:#4977a8}input{width:118px}input[type=number]{width:62px}input[type=color]{width:40px;padding:0}button:disabled{opacity:.5}strong{color:#90c4ff}small{color:#a4b2c2}.error{color:#ffae84}
    .layerMenu{position:fixed;z-index:3;background:#202831;border:1px solid #526779;box-shadow:0 4px 15px #0008;border-radius:7px;display:grid;min-width:116px;padding:5px}.layerMenu button{text-align:left;border:none}
    [data-place=above]{box-shadow:inset 0 2px #79c6ff}[data-place=below]{box-shadow:inset 0 -2px #79c6ff}[data-place=inside]{background:#245f89;outline:1px solid #79c6ff;outline-offset:-1px}
    main{display:flex;flex:1;min-height:0}.tree{flex:1;overflow:auto;min-width:0;position:relative;scrollbar-width:thin}.row{gap:0;height:26px;border-bottom:1px solid #292f37}.row:hover{background:#222b35}.row.selected{background:#244262}.row.dim .name{opacity:.5}.row button{border:none;background:transparent;padding:0 4px;min-width:20px}.row button:hover{background:#455366}.info{width:var(--label);flex:none;overflow:hidden;gap:0;border-right:1px solid #444e59}.name{flex:1;overflow:hidden;text-overflow:ellipsis;text-align:left}.track{position:relative;flex:1;height:100%;cursor:crosshair;background:repeating-linear-gradient(90deg,#8392a21c 0 1px,transparent 1px 10%)}.track:after{content:'';position:absolute;left:var(--play);height:100%;width:1px;background:#ff9975;opacity:var(--play-opacity,1);pointer-events:none}.bar{position:absolute;top:4px;height:17px;min-width:2px;background:#3978ae;border-radius:3px;cursor:grab;touch-action:none}.bar.group{background:#565884}.repeat{position:absolute;top:4px;height:17px;pointer-events:none;background:linear-gradient(90deg,#287963aa var(--pulse),transparent var(--pulse))}.bar.audio{background:#287963}.selected .bar{outline:1px solid #abdcff}.bar i{position:absolute;width:6px;height:100%;cursor:ew-resize;background:#ffffff26}.bar i:last-child{right:0}.tick{position:absolute;top:5px;color:#ffd779;pointer-events:none}.ruler{position:sticky;top:0;background:#1c2229;z-index:1}.ruler .track{display:flex;align-items:center;justify-content:space-between;color:#9daebf}
    aside{width:clamp(230px,22cqw,340px);border-left:1px solid var(--line);padding:8px;overflow:auto;background:#1c2229}aside div{display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:6px}aside label{display:inline-flex;gap:4px;align-items:center}aside .long{width:100%}aside canvas{background:#131820;border-radius:4px}footer{border-top:1px solid var(--line);padding-right:120px}.handle{height:4px;cursor:ns-resize;background:#364251;flex:none}.handle:hover{background:#709ac1}.open{position:fixed;right:calc(119px + var(--agent-right,0px));bottom:15px;padding:7px 12px;border-radius:16px} @container (max-width:760px){.info{--label:186px}aside{width:196px}}
  `));
  if(view)root.append(el('style',view.controls.styles));
  const dock=el('section'),nav=el('nav'),head=el('header'),main=el('main'),tree=el('div',null,'tree'),info=view?.inspector??el('aside'),status=el('footer'),grip=el('div',null,'handle');
  let scene,live,graph,values,current,ranges,ids=[],solo=[],expanded=new Set(),scope,mode='layers',filter='',frame=0,clip,error='',resize,active=false,dragging=false,customHeight,focusRow,component=false;
  const state=()=>read();
  const primary=()=>graph?.nodes.get(ids.at(-1));
  const safe=fn=>{try{error='';fn()}catch(e){error=e.message;paintStatus()}};
  const button=(title,fn,cls,tip=title)=>{const b=el('button',title,cls);b.title=tip;b.onclick=e=>safe(()=>fn(e));return b};
  const show=button(ui('图层与时间轴', 'Layers & timeline'),()=>{mode='layers';draw()},'open');
  root.append(dock,show);dock.append(grip,nav,head,main,status);main.append(tree);if(!view)main.append(info);
  const getSurface=()=>view?view.surface:document.querySelector('.remotion-studio-composition-container [data-remotion-agent-refine]');
  const proxy=el('div');proxy.dataset.layerProxy='';proxy.style.cssText='position:absolute;pointer-events:none;background:transparent';
  let lastClick,proxyId;
  function canvasSelect(id){
    if(view)return;
    const surface=getSurface(),n=graph.nodes.get(id);if(!surface||!n||n.invisible||n.disabled){studio.clear();return}
    const target=surface.querySelector(`[data-remotion-agent-position="${id}"]:not([data-layer-proxy])`);
    if(target){proxy.remove();proxyId=null;studio.select(target);return}
    if(!n.group){studio.clear();return}
    proxyId=id;updateProxy();if(proxy.isConnected)studio.select(proxy);
  }
  function updateProxy(){
    if(view)return;
    const n=graph?.nodes.get(proxyId),surface=getSurface();
    if(!n||!surface||n.invisible||n.disabled||frame<n.cutIn||frame>=n.cutOut){proxy.remove();return}
    const descendants=new Set(graph.all.filter(a=>graph.ancestors(a).some(p=>p.id===n.id)).map(a=>a.id));
    const rects=[...surface.querySelectorAll('[data-remotion-agent-position]:not([data-layer-proxy])')].filter(e=>descendants.has(e.dataset.remotionAgentPosition)).map(e=>e.getBoundingClientRect()).filter(r=>r.width&&r.height);
    if(!rects.length){proxy.remove();return}
    const r=surface.getBoundingClientRect(),sx=scene.width/r.width,sy=scene.height/r.height;
    const left=Math.min(...rects.map(r=>r.left)),top=Math.min(...rects.map(r=>r.top)),right=Math.max(...rects.map(r=>r.right)),bottom=Math.max(...rects.map(r=>r.bottom));
    const tr=layerFrame(graph,values,frame).nodes.get(n.id).tr;
    Object.assign(proxy.style,{left:`${(left-r.left)*sx}px`,top:`${(top-r.top)*sy}px`,width:`${(right-left)*sx}px`,height:`${(bottom-top)*sy}px`});
    for(const [k,v] of Object.entries(transformTarget(n,tr)))proxy.setAttribute(k,v);
    proxy.dataset.studioAgentTarget=JSON.stringify({id:n.id,name:n.name,component:n.component,source:scene.layerEntry});
    if(proxy.parentNode!==surface)surface.append(proxy);
  }
  function isolate(){
    if(view)return view.isolate([...solo]);
    window.__agentIsolation=solo;
    window.dispatchEvent(new Event('remotion-agent:isolate'));
  }
  function apply(next,selection=ids){
    if(locked())throw Error(ui('请先结束预览或当前操作', 'Finish the preview or current action first'));
    layerGraph(scene,next);commit(next);ids=selection;refresh(true);
  }
  function update(changes,components){apply(editLayers(scene,values,changes,components))}
  function patch(rows,fields){
    if(rows.some(n=>n.disabled&&(!Object.hasOwn(fields,'locked')||graph.ancestors(n).some(p=>p.locked))))throw Error(ui('请先解锁图层或其父级', 'Unlock the layer or its parent first'));
    update(Object.fromEntries(rows.map(n=>[n.id,fields])));
  }
  function enter(n){scope=n?.id;filter='';ids=[];if(n)expanded.add(n.id);draw()}
  function select(id,extend=false,canvas=false,keySelection=false){
    if(!keySelection)view?.curves.selection.clear();
    const n=graph.nodes.get(id);if(!n||n.removed)return;
    ids=extend?(ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]):[id];
    const chain=graph.ancestors(n);for(const p of chain)expanded.add(p.id);
    if(scope&&!chain.some(p=>p.id===scope))scope=undefined;
    if(canvas){mode='layers';filter='';focusRow=id;active=true}
    if(!canvas)canvasSelect(id);
    draw();
  }
  function revealCreated(result){
    const next=layerGraph(scene,result.values);
    const primary=next.nodes.get(result.ids[0]);
    const chain=next.ancestors(primary);
    if(scope&&!chain.some(p=>p.id===scope))scope=undefined;
    for(const p of chain)expanded.add(p.id);
    filter='';focusRow=primary.id;
    apply(result.values,result.ids);
  }
  function paste(options={}){
    revealCreated(duplicateLayers(scene,values,options.ids??ids,options));
  }
  function copy(){    if(!scene||!ids.length)return;
    clip={source:values,ids:[...ids],scene:scene.id};if(view)draw();else paintStatus()
  }
  function fromClip(){if(clip?.scene===scene.id)paste(clip)}
  function group(){const result=groupLayers(scene,values,ids);expanded.add(result.ids[0]);revealCreated(result)}
  function remove(){if(ids.length){patch(graph.roots(ids),{deleted:true});ids=[];studio.clear();draw()}}
  function poseChange(next,n,patch){return changePose(next,scene,n,frame,patch)}
  function bulk(patch){let next=values;for(const n of graph.roots(ids)){if(!n.disabled)next=poseChange(next,n,patch)}apply(next)}
  function move(base,key,dx,dy,ratio=1){
    const rows=layerFrame(graph,base,frame).nodes;
    let next=base;
    for(const n of graph.roots(ids.includes(key)?ids:[key])){
      if(n.disabled||view&&n.audio)continue;
      const old=sampleLayer(n,base,frame),s=rows.get(n.id).tr.parentScale;
      next=poseChange(next,n,{x:old.x+dx/s,y:old.y+dy/s,scale:old.scale*ratio});
    }
    return next;
  }
  const orderActions=[[ui('上移', 'Move up'),'up'],[ui('下移', 'Move down'),'down'],[ui('置顶', 'To front'),'front'],[ui('置底', 'To back'),'back'],[ui('移出组', 'Move out'),'out']];
  let inheritTime=false;
  function arrange(action,target,selection=ids){
    const next=arrangeLayers(scene,values,selection,action,target,{frame,inheritTime});
    if(next===values)return;
    const moved=layerGraph(scene,next).roots(selection);
    revealCreated({values:next,ids:moved.map(n=>n.id)});
  }
  const menu=el('div',null,'layerMenu');menu.hidden=true;root.append(menu);
  window.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(menu))menu.hidden=true},true);
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){menu.hidden=true;e.stopImmediatePropagation()}},true);
  function context(e,n){
    e.preventDefault();e.stopPropagation();if(!ids.includes(n.id))select(n.id);
    const entries=[...orderActions.map(([name,action])=>[name,()=>arrange(action)]),[ui('编组', 'Group'),group],[ui('复制', 'Copy'),copy],[ui('粘贴', 'Paste'),fromClip],[ui('删除', 'Delete'),remove]];
    menu.replaceChildren(...entries.map(([name,fn])=>button(name,()=>{menu.hidden=true;fn()})));
    menu.hidden=false;
    const bounds=host.getBoundingClientRect();
    menu.style.left=Math.max(bounds.left,Math.min(bounds.right-menu.offsetWidth,e.clientX))+'px';
    menu.style.top=Math.max(0,Math.min(innerHeight-menu.offsetHeight,e.clientY))+'px';
  }
  function placement(e,n){
    const box=e.currentTarget.getBoundingClientRect(),y=(e.clientY-box.top)/box.height;
    return n.group&&y>.25&&y<.75?'inside':y<.5?'above':'below';
  }
  function placeBar(bar,n){
    bar.hidden=n.cutIn>=n.cutOut;
    bar.style.left=pct(n.cutIn);
    bar.style.width=pct(Math.max(0,n.cutOut-n.cutIn),true);
    const echo=bar.nextElementSibling;
    if(!echo?.classList.contains('repeat'))return;
    echo.hidden=!n.period||bar.hidden;
    if(echo.hidden)return;
    echo.style.left=pct(n.cutIn+n.period);
    echo.style.width=pct(Math.max(0,n.repeatOut-n.cutIn-n.period),true);
    echo.style.backgroundSize=100*n.period/Math.max(1,n.repeatOut-n.cutIn-n.period)+'% 100%';
    echo.style.setProperty('--pulse',100*(n.cutOut-n.cutIn)/n.period+'%');
  }
  let abortDrag;
  function timeDrag(e,n,bar,key){
    if(n.disabled||e.button!==0||dragging||locked())return;
    if(view)studio.pause();
    e.preventDefault();e.stopPropagation();
    const part=e.target.dataset.edge,rect=bar.parentNode.getBoundingClientRect();
    const [a,b]=span(),bars=[...tree.querySelectorAll('.bar')],unit=rect.width/(b-a);
    const scroll=tree.scrollLeft;
    const picked=key?view.curves.selection.selected(n):undefined;
    const gesture=view?.controls.trackEdit({graph,scene,values,ids,row:n,edge:part,key,picked,frame,range:[a,b]});
    const parent=graph.nodes.get(n.parentId),owner=n.audio&&graph.nodes.get(n.anchorId);
    const min=Math.max(parent?.cutIn??0,owner?.cutIn??0);
    const max=Math.min(parent?.cutOut??graph.duration,owner?.cutOut??graph.duration);
    let pending;
    function sample(ev){
      const pixels=ev.clientX-e.clientX+tree.scrollLeft-scroll;
      if(gesture)return gesture(pixels,unit,view.snapping()&&!ev.altKey);
      const raw=Math.round(pixels/unit);
      const d=part==='start'?Math.max(min-n.cutIn,Math.min(n.cutOut-n.cutIn-1,raw)):
        part==='end'?Math.max(n.cutIn+1-n.cutOut,Math.min(max-n.cutOut,raw)):
        Math.max(min+1-n.end,Math.min(max-1-n.start,raw));
      const fields=part==='start'?{in:n.cutIn-n.offset+d}:part==='end'?{out:n.cutOut-n.offset+d}:{shift:(n.shift??0)+d};
      return {selection:[n.id],changes:d?{[n.id]:fields}:null};
    }
    function cleanup(){
      cancelAnimationFrame(pending);
      status.classList.remove('drag');
      dragging=false;abortDrag=null;
      tree.classList.remove('snapped');
      tree.style.removeProperty('--snap');
      bar.onpointermove=bar.onpointercancel=bar.onlostpointercapture=bar.onpointerup=null;
      window.removeEventListener('blur',cancel);
    }
    function cancel(){cleanup();tree.scrollLeft=scroll;view?.preview(values);draw()}
    bar.setPointerCapture(e.pointerId);dragging=true;abortDrag=cancel;
    window.addEventListener('blur',cancel);
    bar.onpointermove=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      cancelAnimationFrame(pending);
      pending=requestAnimationFrame(function advance(){
        if(view&&tree.scrollWidth>tree.clientWidth&&Math.abs(ev.clientX-e.clientX)>3){
          const left=tree.querySelector('.ruler .info').getBoundingClientRect().right;
          const right=tree.getBoundingClientRect().right;
          const speed=distance=>Math.min(14,Math.max(0,24-distance));
          const before=tree.scrollLeft;
          tree.scrollLeft+=speed(right-ev.clientX)-speed(ev.clientX-left);
          if(before!==tree.scrollLeft)pending=requestAnimationFrame(advance);
        }
        safe(()=>previewDrag(ev));
      });
    };
    function previewDrag(ev){
      const {changes,guide,at,blocked,delta}=sample(ev);
      const draft=changes?editLayers(scene,values,changes):values;
      const preview=changes?layerGraph(live,draft):graph;
      view?.preview(draft);
      tree.classList.toggle('snapped',guide!=null);
      if(guide!=null)tree.style.setProperty('--snap',pct(guide));
      for(const item of bars){
        const row=preview.nodes.get(item.closest('.row').dataset.id);
        placeBar(item,row);
        if(view)for(const tick of item.parentNode.querySelectorAll('.tick')){
          const k=row.keys[Number(tick.dataset.index)];
          const f=sourceToFrame(row,k.f);
          tick.style.left=pct(f);tick.hidden=f<row.cutIn||f>=row.cutOut;
        }
      }
      const row=preview.nodes.get(n.id);
      status.classList.add('drag');
      const detail=blocked?ui('不能越过相邻关键帧','Cannot cross adjacent keyframes'):
        key?ui('关键帧','Keyframe')+'  '+at:
        row.cutIn+' – '+row.cutOut+(delta?'   ('+(delta>0?'+':'')+delta+')':'');
      status.textContent=n.name+'   '+detail+(blocked?'':ui(' 帧',' f'));
    }
    bar.onpointercancel=bar.onlostpointercapture=cancel;
    bar.onpointerup=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      cleanup();
      safe(()=>{
        const {changes,selection,at,blocked}=sample(ev);
        try{
          if(key){
            const keys=view.curves.selection;
            if(!changes){if(!blocked||!picked.has(key.f))keys.choose(n,key.f,e);}
            else{
              if(!picked.has(key.f))keys.choose(n,key.f);
              keys.remap(n,changes[n.id].keys);
            }
          }
          if(changes)apply(editLayers(scene,values,changes),selection);
          else {view?.preview(values);select(n.id,!key&&(e.shiftKey||e.metaKey||e.ctrlKey),false,!!key);}
          if(key){
            void seek(at);
            tree.querySelector(`.row.selected .tick[data-index="${bar.dataset.index}"]`)?.focus({preventScroll:true});
          }
        }catch(err){view?.preview(values);draw();throw err}
      });
    };
  }
  const span=()=>{const n=graph.nodes.get(scope);return n&&n.cutIn<n.cutOut?[n.cutIn,n.cutOut]:[0,graph.duration]};
  const pct=(f,relative=false)=>{const [a,b]=span();return `${100*(f-(relative?0:a))/(b-a)}%`};
  async function seek(f){await studio.pause();await studio.seek(Math.max(0,Math.min(graph.duration-1,Math.round(f))))}
  function renderTree(){
    const top=tree.scrollTop,frag=document.createDocumentFragment(),matches=new Set();
    const base=graph.nodes.get(scope),query=filter.trim().toLowerCase();
    for(const n of graph.all){
      if(n.removed||mode==='audio'&&!n.audio||query&&![n.name,n.component,n.id,n.props.text].join(' ').toLowerCase().includes(query))continue;
      matches.add(n.id);if(query||mode==='audio')for(const p of graph.ancestors(n))matches.add(p.id);
    }
    const ruler=el('div',null,'row ruler'),track=el('div',null,'track');
    const [start,end]=span(),offset=base?.offset??0;
    const point=e=>void seek(start+(e.clientX-e.currentTarget.getBoundingClientRect().left)/e.currentTarget.clientWidth*(end-start));
    track.onpointerdown=safeScrub;
    function safeScrub(e){track.setPointerCapture(e.pointerId);point(e)}
    track.onpointermove=e=>{if(track.hasPointerCapture(e.pointerId))point(e)};
    track.title=base?ui('组的源帧（拖动定位）', 'Group source frame (drag to seek)'):ui('合成帧（拖动定位）', 'Composition frame (drag to seek)');
    if(view)view.controls.ruler(track,start,end,offset);
    else for(let i=0;i<=5;i++)track.append(el('span',Math.round(start+(end-start)*i/5-offset)));
    const columns=el('div',null,'info');
    if(view)view.controls.columns(columns,base?base.name:scene.id);
    else for(const [symbol,title] of [['◉',ui('显示','Visibility')],['▣',ui('锁定','Lock')],['◇',ui('独显','Solo')]]){
      const icon=el('span',symbol);
      icon.title=title;
      icon.setAttribute('aria-label',title);
      columns.append(icon);
    }
    if(!view)columns.append(el('strong',ui('图层','Layers')+' · '+matches.size));
    ruler.append(columns,track);frag.append(ruler);
    function row(n,depth){
      if(!matches.has(n.id))return;
      const item=el('div',null,`row${ids.includes(n.id)?' selected':''}${n.invisible?' dim':''}`);item.dataset.id=n.id;
      const label=el('div',null,'info'),opened=expanded.has(n.id)||!!query;
      label.append(button(n.hidden?'○':'◉',()=>patch([n],{hidden:!n.hidden}),'',ui('显示 / 隐藏，影响导出', 'Show / hide in export')),button(n.disabled?'🔒':'·',()=>patch([n],{locked:!n.locked}),'',ui('锁定 / 解锁', 'Lock / unlock')),button(solo.includes(n.id)?'◆':'◇',()=>{solo=solo.includes(n.id)?solo.filter(x=>x!==n.id):[...solo,n.id];isolate();draw()},'',ui('Solo 临时隔离', 'Solo temporarily')));
      const toggle=button(n.group?opened?'▾':'▸':'',()=>{if(opened)expanded.delete(n.id);else expanded.add(n.id);renderTree()},'',ui('展开 / 折叠', 'Expand / collapse'));toggle.style.marginLeft=`${depth*11}px`;
      const title=button(n.name,e=>{
        const now=performance.now(),twice=n.group&&lastClick?.id===n.id&&now-lastClick.time<400;
        lastClick={id:n.id,time:now};
        if(twice){lastClick=null;enter(n)}else select(n.id,e.shiftKey||e.metaKey||e.ctrlKey);
      },'name',`${n.name} · ${n.component} · ${n.id}`);
      title.onmousedown=e=>{if(e.detail>1)e.preventDefault()};
      title.draggable=true;title.ondragstart=e=>e.dataTransfer.setData('application/x-layer',n.id);
      item.oncontextmenu=e=>context(e,n);
      label.ondragover=e=>{if(!e.dataTransfer.types.includes('application/x-layer'))return;e.preventDefault();label.dataset.place=placement(e,n)};
      label.ondragleave=e=>{if(!label.contains(e.relatedTarget))delete label.dataset.place};
      label.ondrop=e=>{
        e.preventDefault();delete label.dataset.place;
        const id=e.dataTransfer.getData('application/x-layer');if(!id||id===n.id)return;
        const where=placement(e,n);safe(()=>arrange(where,n.id,ids.includes(id)?ids:[id]));
      };
      label.append(toggle,title);
      const line=el('div',null,'track');line.onclick=point;
      if(n.cutIn<n.cutOut){
        const bar=el('div',null,`bar ${n.group?'group':n.audio?'audio':''}`);bar.title=ui(`${n.start} – ${n.end} 帧 · 拖动移时，拖两端裁剪`, `Frames ${n.start} – ${n.end} · Drag to move, edges to trim`);

        for(const edge of ['start','end']){const handle=el('i');handle.dataset.edge=edge;bar.append(handle)}
        bar.onpointerdown=e=>timeDrag(e,n,bar);bar.onclick=e=>e.stopPropagation();line.append(bar);
        if(n.period)line.append(el('div',null,'repeat'));
        placeBar(bar,n);
      }
      for(const [i,k] of (n.keys??[]).entries()){
        const f=sourceToFrame(n,k.f);
        if(f<start||f>=end||view&&(f<n.cutIn||f>=n.cutOut))continue;
        const dot=view?el('button',null,'tick'):el('span','◆','tick');
        dot.style.left=pct(f);
        if(view){
          dot.dataset.index=i;dot.dataset.frame=f;dot.dataset.source=k.f;
          dot.setAttribute('aria-pressed',view.curves.selection.selected(n).has(k.f));
          dot.title=ui('关键帧 · 点击定位，拖动移时','Keyframe · Click to seek, drag to retime')+' · '+f;
          dot.setAttribute('aria-label',dot.title);
          dot.disabled=n.disabled;
          dot.onpointerdown=e=>timeDrag(e,n,dot,k);
          dot.onclick=e=>{
            e.stopPropagation();
            if(e.detail)return;
            view.curves.selection.choose(n,k.f,e);select(n.id);void seek(f);
            tree.querySelector(`.row.selected .tick[data-index="${i}"]`)?.focus({preventScroll:true});
          };
        }
        line.append(dot);
      }
      if(view)view.controls.decorateRow(n,label,line.querySelector('.bar'),opened,solo.includes(n.id));
      item.append(label,line);frag.append(item);
      if(opened||mode==='audio')for(const c of [...(graph.children.get(n.id)??[])].reverse())row(c,depth+1);
    }
    for(const n of [...(graph.children.get(base?.id)??[])].reverse())row(n,0);
    if(view&&frag.childElementCount===1)frag.append(el('div',mode==='audio'?ui('当前范围没有音频图层','No audio layers in this view'):ui('未找到图层','No matching layers'),'empty'));
    tree.replaceChildren(frag);tree.scrollTop=top;
    if(focusRow){tree.querySelector(`[data-id="${focusRow}"]`)?.scrollIntoView({block:'nearest'});focusRow=null}
  }
  function field(title,value,fn,type='number',options){
    const label=el('label',title),input=el(options?'select':'input');
    if(options)for(const v of options)input.add(new Option(v,v));else input.type=type;
    input.setAttribute('aria-label',title);
    if(type==='number')input.step='any';
    input.value=value;input.onchange=()=>safe(()=>{if(type==='number'&&!Number.isFinite(input.valueAsNumber))return;fn(type==='number'?input.valueAsNumber:input.value)});
    input.onkeydown=e=>{if(e.key==='Enter')input.blur()};label.append(input);return label;
  }
  function readLayerProp(n,key){
    const source=scene.objects.find(o=>o.id===n.source);
    if(!source?.content||!Object.hasOwn(source.content,key))return n.props[key];
    return contentValue(values,{...n,content:source.content},key);
  }
  function inspect(){
    const n=primary(),before=info.scrollTop,changed=info.dataset.selected!==n?.id;info.replaceChildren();
    if(view){
      view.identify(n);
      if(!n){delete info.dataset.selected;view.empty(info,values,seek);return}
    }
    if(!n){info.append(el('strong',ui('图层属性', 'Layer properties')),el('p',ui('点选实例或 Shift 多选。双击组进入预合成，拖动名称排序。拖动时间条或两端移动和裁剪。', 'Click to select, Shift-click for multiple layers. Double-click a group to enter it. Drag names to reorder, clips to move, and edges to trim.')));return}
    const scroll=view&&changed?0:before;
    if(view)info.dataset.selected=n.id;
    queueMicrotask(()=>{info.scrollTop=scroll});
    let section=info;
    const add=(...items)=>{const d=el('div');d.append(...items);section.append(d)};
    add(el('strong',ids.length>1?ui(`已选 ${ids.length} 层`, `${ids.length} selected`):n.component),button(ui('定位', 'Locate'),()=>seek(n.cutIn)),...(n.group?[button(ui('进入', 'Enter'),()=>enter(n))]:[]));
    if(n.disabled){add(el('small',ui('已锁定，请先解锁父组或当前层', 'Unlock the layer or its parent first')));return}
    const patchOne=v=>patch([n],v),p=sampleLayer(n,values,frame),edit=layerData(scene,values);
    if(view)view.fields(n,info,apply,safe);
    const heading=(cn,en,pane)=>{if(view)section=view.section(info,ui(cn,en),pane)};
    const layerFields=()=>{
      heading('图层','Layer');
      add(...orderActions.map(([name,action])=>{
        const control=button(name,()=>arrange(action));
        if(view)view.actionIcon(control,action);
        return control;
      }));
      add(button(inheritTime?ui('跨组：继承父组时间', 'Inherit group timing'):ui('跨组：保持源帧', 'Keep source frame'),()=>{inheritTime=!inheritTime;inspect()}));
      add(field(ui('名称', 'Name'),n.name,v=>patchOne({name:v}),'text'));
      heading('时间与动画','Timing and motion','motion');
      add(field(ui('入', 'In'),n.start,v=>patchOne({in:v-n.offset})),field(ui('出', 'Out'),n.end,v=>patchOne({out:v-n.offset})),field(ui('移时', 'Offset'),n.shift??0,v=>patchOne({shift:v})));
      if(scene.animationVersion===1){
        const choice=(label,choices,value,fn)=>{
          const options=ui(choices,Object.fromEntries(Object.keys(choices).map(id=>[id,englishOptions[id]??id])));
          return field(label,options[value],v=>fn(Object.keys(options).find(k=>options[k]===v)),'text',Object.values(options));
        };
        if(n.clock){
          add(choice(ui('时间模式', 'Time mode'),timeModes,n.clock.mode,timeMode=>patchOne({timeMode})));
          for(const [side,label] of [['enter',ui('入场', 'Entrance')],['exit',ui('退场', 'Exit')]]){
            const effect=n.animation?.[side];
            const set=(type,duration)=>{
              const animation={...n.animation};
              if(type==='none')delete animation[side];
              else animation[side]={type,duration};
              patchOne({animation});
            };
            add(choice(label,{none:ui('无', 'None'),...effects[side]},effect?.type??'none',type=>set(type,effect?.duration??10)),
              ...(effect?[field(label+ui('帧数', ' frames'),effect.duration,d=>set(effect.type,d))]:[]));
          }
          if(n.animation?.exit)add(el('small',ui(`第 ${n.clock.exitStart} 帧开始退场`, `Exit at frame ${n.clock.exitStart}`)));
        }else if(n.anchorId&&Number.isInteger(n.from)&&Number.isInteger(n.to)){
          add(choice(ui('音效同步', 'Sound sync'),syncModes,n.sync??'action',sync=>patchOne({sync})));
          if(n.period)add(el('small',ui(`每 ${n.period} 帧重复`, `Repeat every ${n.period} frames`)));
        }
      }
    };
    if(!view)layerFields();
    heading(n.audio?'音量':'变换',n.audio?'Volume':'Transform','both');
    if(view&&!n.audio)view.alignments(section);
    const labels=n.audio?{opacity:ui('音量 %', 'Volume %')}:{x:'X',y:'Y',scale:ui('缩放 %', 'Scale %'),opacity:ui('透明 %', 'Opacity %')};
    add(...Object.entries(labels).map(([k,label])=>field(label,Math.round(p[k]),v=>bulk({[k]:v}))));
    const local=sourceTime(n,frame),k=n.keys?.find(x=>x.f===local);
    const key= ease=>apply(poseChange(values,n,{ease}));
    const keyButton=button(k?ui('◆ 删除关键帧', '◆ Remove key'):ui('◇ 添加关键帧', '◇ Add key'),()=>k?patchOne({keys:n.keys.filter(i=>i!==k)}):key('linear'));
    const previous=n.keys?.filter(i=>i.f<local).at(-1),next=n.keys?.find(i=>i.f>local);
    const prevButton=button('‹',()=>seek(sourceToFrame(n,previous?.f??local)),'',ui('上一关键帧','Previous keyframe'));
    const nextButton=button('›',()=>seek(sourceToFrame(n,next?.f??local)),'',ui('下一关键帧','Next keyframe'));
    if(view){
      view.actionIcon(prevButton,'left');view.actionIcon(nextButton,'right');
      prevButton.disabled=!previous;nextButton.disabled=!next;
      for(const control of [keyButton,prevButton,nextButton])control.addEventListener('click',view.curves.clear,true);
      keyButton.disabled=frame<n.cutIn||frame>=n.cutOut;
      keyButton.dataset.keyAction='toggle';keyButton.setAttribute('aria-pressed',!!k);
      prevButton.dataset.keyAction='previous';nextButton.dataset.keyAction='next';
      keyButton.title+='   K';prevButton.title+='   [';nextButton.title+='   ]';
    }
    add(keyButton,prevButton,nextButton);
    if(view){
      const curve=button(ui('曲线编辑器','Curve editor'),view.curves.open,'curveLink');
      curve.dataset.command=curve.textContent;curve.dataset.key='Alt+K';curve.title+='  Alt+K';
      view.actionIcon(curve,'curve');curve.classList.remove('icon');
      add(curve);
    }else if(k){
      const curves={[ui('线性', 'Linear')]:'linear',[ui('保持', 'Hold')]:'hold',[ui('缓动', 'Smooth')]:'smooth',[ui('缓入', 'Ease in')]:'in',[ui('缓出', 'Ease out')]:'out',[ui('贝塞尔', 'Bézier')]:[.3,0,.7,1]};
      add(field(ui('出段曲线', 'Outgoing curve'),Object.keys(curves).find(a=>curves[a]===k.ease)??ui('贝塞尔', 'Bézier'),v=>key(curves[v]),'text',Object.keys(curves)));
      const plot=el('canvas');plot.width=180;plot.height=54;const c=plot.getContext('2d');c.strokeStyle='#89c9ff';c.beginPath();for(let i=0;i<=176;i++)c.lineTo(i+2,52-50*interpolateCurve(i/176,k.ease));c.stroke();add(plot);
      if(Array.isArray(k.ease))add(...k.ease.map((v,i)=>field(['X1','Y1','X2','Y2'][i],v,x=>key(k.ease.map((a,j)=>i===j?Math.max(0,Math.min(1,x)):a)))));
    }
    if(n.link||edit.edits[n.id]?.link===null){
      const source=scene.objects.find(o=>o.id===n.source);
      if(source?.link)add(button(n.link?ui('解除动画关联', 'Unlink animation'):ui('恢复动画关联', 'Relink animation'),()=>patchOne({link:n.link?null:source.link,visual:!!n.link})));
    }
    if(!view){
      const fields=Object.keys(n.props);
      if(fields.length){
        add(button(ui('实例', 'Instance'),()=>{component=false;inspect()},component?'':'on'),button(ui('组件默认', 'Defaults'),()=>{component=true;inspect()},component?'on':''),button(ui('重置', 'Reset'),()=>component?update({},{...edit.components,[n.family]:{}}):patchOne({props:{}})));
        for(const k of fields){
          const def=scene.objects.find(o=>o.id===n.source)?.props[k];
          const value=component?edit.components[n.family]?.[k]??def:readLayerProp(n,k);
          const set=v=>{
            if(component)update({},{...edit.components,[n.family]:{...edit.components[n.family],[k]:v}});
            else if(n.content&&Object.hasOwn(n.content,k))apply(setContentValue(values,{...n,content:scene.objects.find(o=>o.id===n.source).content},k,v));
            else patchOne({props:{...edit.edits[n.id]?.props,[k]:v}});
          };
          if(typeof value==='boolean')add(button(`${k} ${value?'✓':'×'}`,()=>set(!value)));
          else add(field(({text:ui('文字', 'Text'),color:ui('色彩', 'Color'),bob:ui('浮动', 'Bob'),size:ui('大小', 'Size'),letterSize:ui('字母大小', 'Letter size'),arc:ui('弧度', 'Arc')})[k]??k,value,set,typeof value==='number'?'number':k==='color'?'color':'text',n.options?.[k]));
        }
      }
      for(const k of Object.keys(n.content??{}))add(field(k,contentValue(values,n,k),v=>apply(setContentValue(values,n,k,v)),k==='color'?'color':'text',k==='asset'?n.content.asset.options.map(a=>a.path):null));
    }
    if(view)layerFields();
    heading('图层操作','Actions');
    add(button(ui('复制完整动画', 'Copy animation'),()=>paste({full:true})),button(ui('复制并独立', 'Independent copy'),()=>paste({detached:true})),button(ui('删除', 'Delete'),remove));
  }
  const taskProgress=el('progress');
  taskProgress.setAttribute('aria-label',ui('正在处理图层', 'Processing layers'));
  taskProgress.style.cssText='width:96px;height:6px;accent-color:#a9caff';
  function paintStatus(){
    const s=state();
    taskProgress.hidden=!s.busy;
    status.replaceChildren(taskProgress,el('span',error||s.error||(s.busy?ui('处理中…', 'Working…'):s.dirty?ui('● 未保存', '● Unsaved'):ui('已同步', 'Synced')),error||s.error?'error':''),el('small',`　${frame} / ${graph?.duration}${ui(' 帧',' frames')}　${ids.length} ${ui('个选中','selected')}　${solo.length?ui('临时隔离中　', 'Solo　'):''}${clip?ui('已复制 ', 'Copied ')+clip.ids.length+ui(' 层', ' layers'):''}`));
  }
  let nativeBox,nativeFlex;
  function layout(){
    if(view){
      Object.assign(host.style,{position:'relative',display:'block',height:height()+'px',zIndex:'auto'});
      return;
    }
    const region=[...document.querySelectorAll('[role="region"]')].find(e=>['时间轴','Timeline'].includes(e.getAttribute('aria-label')));
    if(region){
      const box=region.parentElement?.parentElement;
      if(box!==nativeBox){nativeBox=box;nativeFlex=box?.style.flex}
      if(nativeBox){
        const chrome=nativeBox.getBoundingClientRect().height-region.getBoundingClientRect().height;
        nativeBox.style.flex=mode==='native'?nativeFlex:`0 0 ${height()+Math.max(0,chrome)}px`;
      }
      if(host.parentNode!==region)region.append(host);
      Object.assign(host.style,{position:'absolute',top:'0',bottom:'0',left:'0',right:'0',height:mode==='native'?'0':'100%'});
    }else Object.assign(host.style,{position:'fixed',top:'auto',left:'var(--agent-left,0px)',right:'var(--agent-right,0px)',height:mode==='native'?'0':`${height()}px`});
  }
  function draw(){
    menu.hidden=true;if(!graph)return;show.hidden=mode!=='native';dock.hidden=!show.hidden;layout();
    if(dock.hidden)return;
    const separator=()=>el('span',null,'separator');
    if(!view)nav.replaceChildren(button(ui('图层与时间轴', 'Layers & timeline'),()=>{mode='layers';draw()},mode==='layers'?'on':''),button(ui('音频', 'Audio'),()=>{mode='audio';scope=undefined;draw()},mode==='audio'?'on':''),...(view?[]:[button(ui('Remotion 原生', 'Remotion'),()=>{mode='native';draw()}),separator(),button(ui('↶ 撤销', '↶ Undo'),undo),button(ui('↷ 重做', '↷ Redo'),redo),button(ui('保存', 'Save'),save,'save'),button(ui('放弃草稿', 'Discard draft'),reload)]),separator(),button(ui('编组', 'Group'),group),button(ui('复制', 'Copy'),copy),button(ui('粘贴', 'Paste'),fromClip),button(ui('创建副本', 'Duplicate'),()=>paste()),button(ui('隐藏', 'Hide'),()=>patch(graph.roots(ids),{hidden:!primary()?.hidden})),button(ui('锁定', 'Lock'),()=>patch(graph.roots(ids),{locked:!primary()?.locked})),button(ui('取消隔离', 'Clear solo'),()=>{solo=[];isolate();draw()}));
    const search=el('input');search.type='search';search.placeholder=ui('查找图层或组件', 'Find layer or component');search.setAttribute('aria-label',search.placeholder);search.value=filter;search.oninput=()=>{filter=search.value;renderTree()};
    if(view){
      view.controls.toolbar({nav,head,tree,search,button,graph,mode,ids,solo,clip,expanded,scope,actions:{
        render:renderTree,group,copy,paste:fromClip,duplicate:()=>paste(),
        hide:()=>patch(graph.roots(ids),{hidden:!primary()?.hidden}),
        lock:()=>patch(graph.roots(ids),{locked:!primary()?.locked}),
        back:()=>enter(graph.nodes.get(graph.nodes.get(scope)?.parentId)),
        solo:()=>{solo=[];isolate();draw()},
        audio:()=>{mode=mode==='audio'?'layers':'audio';scope=undefined;draw()}
      }});
    }else head.replaceChildren(search,button(ui('全部收起', 'Collapse all'),()=>{expanded.clear();renderTree()}),button(scene.id,()=>enter()));
    const base=graph.nodes.get(scope);if(base&&!view)for(const p of [...graph.ancestors(base).reverse(),base])head.append(button('› '+p.name,()=>enter(p)));
    renderTree();inspect();paintStatus();view?.selection([...ids]);view?.curves.update(primary(),frame,true);view?.controls.tick(frame);
  }
  function height(){
    if(view)return customHeight;
    return Math.min(innerHeight*.7,Math.max(220,customHeight??innerHeight*.36))}
  if(view)view.controls.resize(grip,h=>{customHeight=h;layout()});
  else {
    grip.onpointerdown=e=>{grip.setPointerCapture(e.pointerId);grip.onpointermove=ev=>{customHeight=innerHeight-ev.clientY;layout()};grip.onpointerup=()=>grip.onpointermove=null};
    grip.ondblclick=()=>{customHeight=undefined;draw()};
  }
  function refresh(force=false){
    const s=state(),next=s.catalog?.find(c=>c.layerVersion===1&&(view?c.id===s.composition:`/${c.id}`===location.pathname));
    host.hidden=!next||!s.draft;
    if(next!==scene){scene=next;ids=[];scope=clip=undefined;expanded.clear();solo=[];isolate();force=true}
    if(host.hidden){if(nativeBox)nativeBox.style.flex=nativeFlex;proxy.remove();return}
    const surface=getSurface();
    const f=Number(view?s.frame:surface?.dataset.layerFrame??0),changed=frame!==f;frame=f;
    const time=surface?.dataset.layerRanges;
    if(force||current!==s.draft||time!==ranges){
      ranges=time;current=values=s.draft;
      const overrides=new Map(time?JSON.parse(time).map(([id,from,to])=>[id,{from:from??undefined,to:to??undefined}]):[]);
      live=overrides.size?{...scene,objects:scene.objects.map(o=>overrides.has(o.id)?{...o,...overrides.get(o.id)}:o)}:scene;
      graph=layerGraph(live,values);
      ids=ids.filter(id=>graph.nodes.has(id)&&!graph.nodes.get(id).removed);
      if(graph.nodes.get(scope)?.removed||!graph.nodes.has(scope))scope=undefined;
      draw();
    }else if(!dock.hidden){
      const focus=info.getRootNode().activeElement;
      const editing=info.contains(focus)&&(!view||focus.matches('input,textarea,select,[contenteditable=true]'));
      if(!dragging&&changed&&(!view||ids.length)&&!editing)inspect();
      if(!dragging)paintStatus();
      const h=height();if(resize!==h){resize=h;layout()}
    }
    if(view){view.curves.update(primary(),frame);view.controls.tick(frame);}
    host.style.setProperty('--play',pct(frame));
    host.style.setProperty('--play-opacity',frame>=span()[0]&&frame<span()[1]?'1':'0');
    updateProxy();
  }
  window.addEventListener('pointerdown',e=>{
    active=e.composedPath().includes(host)||(view?e.composedPath().includes(view.surface):
      !!e.target.closest?.('[data-remotion-agent-position],[data-remotion-agent-scale-handle],[data-remotion-agent-move-handle]'));
  },true);
  window.addEventListener('keydown',e=>{
    if(view&&dragging){
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();abortDrag?.()}
      return;
    }
    if(view&&(locked()||e.isComposing||e.defaultPrevented))return;
    if(view&&(document.querySelector('dialog[open],:popover-open')||root.querySelector(':popover-open')))return;
    if(view&&e.repeat&&['Delete','Backspace'].includes(e.key)&&!e.composedPath()[0]?.matches?.('input,textarea,[contenteditable=true]')){
      e.preventDefault();return;
    }
    if(view&&view.curves.selection.selected(primary()).size&&['Delete','Backspace'].includes(e.key)&&
      !e.composedPath()[0]?.matches?.('input,textarea,select,[contenteditable=true]')&&(active||e.composedPath()[0]?.closest?.('#curvePanel'))){
      e.preventDefault();e.stopImmediatePropagation();view.curves.remove();return;
    }
    if(view&&e.composedPath()[0]?.matches?.('.tick')&&['Delete','Backspace'].includes(e.key)){
      e.preventDefault();e.stopImmediatePropagation();
      const dot=e.composedPath()[0],n=graph.nodes.get(dot.closest('.row').dataset.id);
      safe(()=>patch([n],{keys:n.keys.filter((_,i)=>i!==Number(dot.dataset.index))}));
      return;
    }
    if(view&&e.key==='Escape'&&view.curves.selection.selected(primary()).size&&!e.composedPath()[0]?.matches?.('input,textarea,select')){
      e.preventDefault();e.stopImmediatePropagation();view.curves.clear();return;
    }
    if(!active||host.hidden||dock.hidden||e.isComposing||e.defaultPrevented||e.composedPath().some(x=>x.matches?.('input,textarea,select,[contenteditable=true]')))return;
    const actions=e.ctrlKey||e.metaKey?{d:()=>paste(),c:copy,v:fromClip,g:group,z:e.shiftKey?redo:undo,y:redo,s:save}:{delete:remove,backspace:remove,escape:()=>enter(graph.nodes.get(scope)?.parentId?graph.nodes.get(graph.nodes.get(scope).parentId):null)};
    const key=e.key.toLowerCase();if(!Object.hasOwn(actions,key))return;
    e.stopImmediatePropagation();e.preventDefault();safe(actions[key]);
  },true);
  if(!view)setInterval(()=>{if(!document.hidden&&!dragging&&!locked())safe(()=>refresh())},120);
  return {reveal(selection){
      mode='layers';filter='';scope=undefined;focusRow=selection.at(-1);
      this.restore(selection,solo);
    },context:()=>({selection:[...ids],frame,dragging,solo:[...solo]}),
    restore(selection,isolation=[]){
      view?.curves.selection.clear();
      const valid=id=>graph.nodes.has(id)&&!graph.nodes.get(id).removed;
      ids=selection.filter(valid);solo=isolation.filter(valid);isolate();
      for(const id of ids)for(const parent of graph.ancestors(graph.nodes.get(id)))expanded.add(parent.id);
      draw();
    },readTarget:id=>primary()?.id===id,
    pick(e,id,scale){if(!scene||!graph?.nodes.has(id))return false;view?.curves.selection.clear();refresh();if(graph.nodes.get(id).disabled)return false;if(!scale&&(e.shiftKey||!ids.includes(id)))select(id,e.shiftKey,true);else{focusRow=id;mode='layers';draw()}return true},move,refresh};
}
