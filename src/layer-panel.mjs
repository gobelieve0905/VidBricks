import {parentDelta} from './transform.mjs';
import {ui} from './language.mjs';
import {timeModes,syncModes,effects,sourceTime,sourceToFrame} from './animation.mjs';
import {limits,arrangeLayers,layerData,editLayers,layerGraph,layerFrame,sampleLayer,changePose,componentTransformRoots,scaleWholeTrack,scaleWholeTrackAxis,scaleComponentFamily,scaleComponentFamilyAxis,duplicateLayers,groupLayers,editMembers,setEditGroup,translateSelection,shiftSelection} from './layers.mjs';

const englishOptions = {
  adaptive:'Adaptive hold', stretch:'Stretch', loop:'Loop', hold:'Hold last frame', source:'Trim source', custom:'Custom',
  action:'Action frame', start:'In point', exit:'Exit start', end:'Align end', none:'None',
  fadeIn:'Fade in', scaleIn:'Scale in', fadeOut:'Fade out', scaleOut:'Scale out'
};

export function mountLayers({studio,read,commit,save,undo,redo,locked,view}){
  const expandedKeys=new Set();
  const host=document.createElement('aside');host.id='agent-layers';host.hidden=true;
  const root=host.attachShadow({mode:'open'});
  view.timeline.append(host);
  // Keep text editing and local shortcuts within this editor.
  for(const type of ['keydown','keyup'])host.addEventListener(type,event=>event.stopPropagation());
  function el(tag,label,cls){const item=document.createElement(tag);if(label!=null)item.textContent=label;if(cls)item.className=cls;return item}
  root.append(el('style',`
    :host{position:relative;display:block;color:#dee6ef;color-scheme:dark;font:12px/1.4 system-ui;--line:#343b44;--label:clamp(212px,27cqw,380px);--play:0%}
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
    main{display:flex;flex:1;min-height:0}.tree{flex:1;overflow:auto;min-width:0;position:relative;scrollbar-width:thin}.row{gap:0;height:26px;border-bottom:1px solid #292f37}.row:hover{background:#222b35}.row.selected{background:#244262}.row.dim .name{opacity:.5}.row button{border:none;background:transparent;padding:0 4px;min-width:20px}.row button:hover{background:#455366}.info{width:var(--label);flex:none;overflow:hidden;gap:0;border-right:1px solid #444e59}.name{flex:1;overflow:hidden;text-overflow:ellipsis;text-align:left}.track{position:relative;flex:1;height:100%;cursor:crosshair;background:repeating-linear-gradient(90deg,#8392a21c 0 1px,transparent 1px 10%)}.ruler .track:after,.track>.playline{content:'';position:absolute;left:var(--play);height:100%;width:1px;background:#ff9975;opacity:var(--play-opacity,1);pointer-events:none}.bar{position:absolute;top:4px;height:17px;min-width:2px;background:#3978ae;border-radius:3px;cursor:grab;touch-action:none}.bar.group{background:#565884}.repeat{position:absolute;top:4px;height:17px;pointer-events:none;background:linear-gradient(90deg,#287963aa var(--pulse),transparent var(--pulse))}.bar.audio{background:#287963}.selected .bar{outline:1px solid #abdcff}.bar i{position:absolute;width:6px;height:100%;cursor:ew-resize;background:#ffffff26}.bar i:last-child{right:0}.tick{position:absolute;top:5px;color:#ffd779;pointer-events:none}.ruler{position:sticky;top:0;background:#1c2229;z-index:1}.ruler .track{display:flex;align-items:center;justify-content:space-between;color:#9daebf}
    aside{width:clamp(230px,22cqw,340px);border-left:1px solid var(--line);padding:8px;overflow:auto;background:#1c2229}aside div{display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:6px}aside label{display:inline-flex;gap:4px;align-items:center}aside .long{width:100%}aside canvas{background:#131820;border-radius:4px}footer{border-top:1px solid var(--line);padding-right:120px}.handle{height:4px;cursor:ns-resize;background:#364251;flex:none}.handle:hover{background:#709ac1}@container (max-width:760px){.info{--label:186px}aside{width:196px}}
  `));
  root.append(el('style',view.controls.styles));
  const dock=el('section'),nav=el('nav'),head=el('header'),main=el('main'),tree=el('div',null,'tree'),info=view.inspector,status=el('footer'),grip=el('div',null,'handle');
  let scene,graph,values,ids=[],solo=[],expanded=new Set(),scope,mode='layers',filter='',frame=0,clip,error='',active=false,dragging=false,focusRow;
  const state=()=>read();
  const primary=()=>graph?.nodes.get(ids.at(-1));
  const safe=fn=>{try{error='';fn()}catch(e){error=e.message;paintStatus()}};
  const button=(title,fn,cls,tip=title)=>{const b=el('button',title,cls);b.title=tip;b.onclick=e=>safe(()=>fn(e));return b};
  root.append(dock);dock.append(grip,nav,head,main,status);main.append(tree);
  let lastClick;
  function isolate(){view.isolate([...solo])}
  function toggleSolo(id){
    if(proposal)return;
    solo=solo.includes(id)?solo.filter(item=>item!==id):[...solo,id];
    isolate();draw();
  }
  function apply(next,selection=ids){
    if(locked())throw Error(ui('请先结束预览或当前操作', 'Finish the preview or current action first'));
    // commit validates the full draft before installing the new binding.
    commit(next);ids=selection;refresh(true);
  }
  function patch(rows,fields){
    if(rows.some(n=>n.disabled&&(!Object.hasOwn(fields,'locked')||graph.ancestors(n).some(p=>p.locked))))throw Error(ui('请先解锁图层或其父级', 'Unlock the layer or its parent first'));
    apply(editLayers(scene,values,Object.fromEntries(rows.map(n=>[n.id,fields]))));
  }
  function enter(n){scope=n?.id;filter='';ids=[];if(n)expanded.add(n.id);draw()}
  function select(id,extend=false,canvas=false,keySelection=false){
    if(!keySelection)view.curves.selection.clear();
    const n=graph.nodes.get(id);if(!n||n.removed)return;
    ids=extend?(ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]):canvas?editMembers(graph,id):[id];
    const chain=graph.ancestors(n);for(const p of chain)expanded.add(p.id);
    if(scope&&!chain.some(p=>p.id===scope))scope=undefined;
    if(canvas){mode='layers';filter='';focusRow=id;active=true}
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
    revealCreated(duplicateLayers(scene,values,options.ids??ids,{...options,subtree:true}));
  }
  function copy(){
    if(!scene||!ids.length)return;
    clip={source:values,ids:[...ids],scene:scene.id};draw();
  }
  function fromClip(){if(clip?.scene===scene.id)paste(clip)}
  function group(){const result=groupLayers(scene,values,ids);expanded.add(result.ids[0]);revealCreated(result)}
  function remove(){if(ids.length){patch(graph.roots(ids),{deleted:true});ids=[];studio.clear();draw()}}
  function poseChange(next,n,patch){return changePose(next,scene,n,frame,patch)}
  let relative=false;
  function multiTransform(add){
    const roots=componentTransformRoots(graph,ids);
    const sampled=roots.map(n=>({n,pose:sampleLayer(n,values,frame),
      locks:new Set([n,...graph.ancestors(n)].flatMap(row=>row.protect??[]))}));
    const modes=[ui('统一设值','Absolute'),ui('按原值增减','Relative')].map((label,i)=>{
      const control=button(label,()=>{relative=!!i;inspect();});
      control.dataset.poseMode=i?'relative':'absolute';
      control.setAttribute('aria-pressed',String(relative===!!i));
      return control;
    });
    add(...modes);
    add(el('small',ui('可改数量 / 同类对象','Editable / same type')));
    const labels={x:'X',y:'Y',scale:ui('缩放 %','Scale %'),scaleX:ui('宽度 %','Width %'),
      scaleY:ui('高度 %','Height %'),opacity:ui('透明 %','Opacity %'),volume:ui('音量 %','Volume %')};
    for(const [channel,label] of Object.entries(labels)){
      const key=channel==='volume'?'opacity':channel;
      const rows=sampled.filter(({n})=>!!n.audio===(channel==='volume'));
      if(!rows.length)continue;
      const protectedBy={x:['position'],y:['position'],scale:['scale','scaleX','scaleY'],
        scaleX:['scale','scaleX'],scaleY:['scale','scaleY'],opacity:['style']}[key];
      const targets=rows.filter(({n,locks})=>!n.disabled&&!protectedBy.some(k=>locks.has(k))&&
        !(n.keys?.length&&locks.has('animation')));
      const [lo,hi]=limits[key],numbers=targets.flatMap(({pose})=>key==='scale'?
        [pose.scale,pose.scaleX,pose.scaleY]:[pose[key]]);
      const mixed=numbers.some(v=>v!==numbers[0]);
      // Validate the common interval before changing any track. Never clamp
      // one member of a relative adjustment and distort the spacing.
      const range=relative&&targets.length?[lo-Math.min(...numbers),hi-Math.max(...numbers)]:[lo,hi];
      const control=field(label,relative||mixed?'':numbers[0]??'',value=>{
        let next=values;
        for(const {n,pose} of targets){
          const v=relative?pose[key]+value:value;
          if(v!==pose[key]||key==='scale'&&!relative&&(pose.scaleX!==v||pose.scaleY!==v)){
            const patch=key==='scale'&&relative?
              {scale:v,scaleX:pose.scaleX+value,scaleY:pose.scaleY+value}:{[key]:v};
            next=poseChange(next,n,patch);
          }
        }
        if(next!==values)apply(next);else inspect();
      },'number',undefined,range);
      const input=control.querySelector('input');
      control.className='poseField';
      input.disabled=!targets.length;
      input.placeholder=!targets.length?'—':relative?'±':mixed?ui('混合','Mixed'):'';
      const skipped=rows.length-targets.length;
      const note=el('small',targets.length+'/'+rows.length+(skipped?ui(' · 锁定 ',' · Locked ')+skipped:''));
      if(skipped){
        const enabled=new Set(targets);
        note.title=rows.filter(t=>!enabled.has(t)).map(t=>t.n.name).join(' / ');
      }
      input.setAttribute('aria-description',modes[Number(relative)].textContent+' · '+note.textContent);
      add(control,note);
    }
  }
  function move(base,key,dx,dy,ratio=1){
    if(ratio===1&&ids.includes(key)&&ids.length>1&&graph.nodes.get(key)?.editGroup)
      return translateSelection(scene,base,graph,ids,frame,dx,dy);
    const rows=layerFrame(graph,base,frame).nodes;
    let next=base;
    for(const n of componentTransformRoots(graph,ids.includes(key)?ids:[key])){
      if(n.disabled||n.audio)continue;
      const old=sampleLayer(n,base,frame),[x,y]=parentDelta(rows.get(n.id).tr,dx,dy);
      next=poseChange(next,n,{x:old.x+x,y:old.y+y,...(ratio===1?{}:{scale:old.scale*ratio})});
    }
    return next;
  }
  function resize(base,key,axis,ratio){
    const rows=layerFrame(graph,base,frame).nodes;let next=base;
    for(const n of componentTransformRoots(graph,ids.includes(key)?ids:[key])){
      if(n.disabled||n.audio)continue;
      const old=sampleLayer(n,base,frame);
      next=poseChange(next,n,axis==='x'?{scaleX:old.scaleX*ratio}:{scaleY:old.scaleY*ratio});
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
    if(ids.length>1)entries.unshift([ui('关联所选图层','Link selection'),()=>apply(setEditGroup(scene,values,ids,true))]);
    if(n.editGroup)entries.unshift(
      [ui('选择整个对象','Select linked object'),()=>select(n.id,false,true)],
      [ui('仅选择此层','Select only this layer'),()=>select(n.id)],
      [ui('解除所选关联','Unlink selection'),()=>apply(setEditGroup(scene,values,ids,false))]);
    if(view.hitMode)entries.unshift(view.hitMode(n.id));
    if(view.createPart)entries.unshift([ui('创建组件','Create component'),()=>view.createPart([...ids])]);
    if(view.canReplace?.(n))entries.unshift([ui('替换轨道素材…','Replace track media…'),()=>view.replaceTrack(n.id)]);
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
    studio.pause();
    e.preventDefault();e.stopPropagation();
    const part=e.target.dataset.edge,rect=bar.parentNode.getBoundingClientRect();
    const [a,b]=span(),bars=[...tree.querySelectorAll('.bar')],unit=rect.width/(b-a);
    const scroll=tree.scrollLeft;
    const picked=key?view.curves.selection.selected(n):undefined;
    const gesture=view.controls.trackEdit({graph,scene,values,ids,row:n,edge:part,key,picked,frame,range:[a,b]});
    let pending;
    function sample(ev){
      const pixels=ev.clientX-e.clientX+tree.scrollLeft-scroll;
      return gesture(pixels,unit,view.snapping()&&!ev.altKey);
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
    function cancel(){cleanup();tree.scrollLeft=scroll;view.preview(values);draw()}
    bar.setPointerCapture(e.pointerId);dragging=true;abortDrag=cancel;
    window.addEventListener('blur',cancel);
    bar.onpointermove=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      cancelAnimationFrame(pending);
      pending=requestAnimationFrame(function advance(){
        if(tree.scrollWidth>tree.clientWidth&&Math.abs(ev.clientX-e.clientX)>3){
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
      const preview=changes?layerGraph(scene,draft):graph;
      view.preview(draft);
      tree.classList.toggle('snapped',guide!=null);
      if(guide!=null)tree.style.setProperty('--snap',pct(guide));
      for(const item of bars){
        const row=preview.nodes.get(item.closest('.row').dataset.id);
        placeBar(item,row);
        for(const tick of item.parentNode.querySelectorAll('.tick')){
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
      const followers=changes&&!key?preview.all.filter(t=>{
        if(t.removed||Object.hasOwn(changes,t.id))return false;
        const old=graph.nodes.get(t.id);
        return t.cutIn!==old.cutIn||t.cutOut!==old.cutOut||t.offset!==old.offset;
      }):[];
      const sounds=followers.filter(t=>t.audio).length;
      status.textContent=n.name+'   '+detail+(blocked?'':ui(' 帧',' f'))+
        (followers.length?ui(' · 联动 '+followers.length+' 层，含 '+sounds+' 条声音',' · '+followers.length+' linked, '+sounds+' audio'):'');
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
          else {view.preview(values);select(n.id,!key&&(e.shiftKey||e.metaKey||e.ctrlKey),false,!!key);}
          if(key){
            void seek(at);
            tree.querySelector(`.row.selected .tick[data-index="${bar.dataset.index}"]`)?.focus({preventScroll:true});
          }
        }catch(err){view.preview(values);draw();throw err}
      });
    };
  }
  let proposal,scroll;
  const span=()=>{if(proposal)return [0,proposal.graph.duration];const n=graph.nodes.get(scope);return n&&n.cutIn<n.cutOut?[n.cutIn,n.cutOut]:[0,graph.duration]};
  const pct=(f,relative=false)=>{const [a,b]=span();return `${100*(f-(relative?0:a))/(b-a)}%`};
  function seek(f){if(proposal)return studio.seekPreview(Math.max(0,Math.min(proposal.graph.duration-1,Math.round(f))));return studio.seek(Math.max(0,Math.min(graph.duration-1,Math.round(f))))}
  // Keep changing playhead variables off the shadow host: inheriting
  // them through every keyframe button forces a full timeline restyle.
  let playheads=[];
  function positionPlayheads(){
    const at=proposal?.view.frame??frame;
    const left=pct(at),[start,end]=span(),opacity=at>=start&&at<end?'1':'0';
    for(const marker of playheads){
      marker.style.setProperty('--play',left);
      marker.style.setProperty('--play-opacity',opacity);
    }
  }
  function renderTree(){
    renderRows(proposal??{graph,scene,ids,solo,scope,filter,expanded,mode});
  }
  function renderRows({graph,scene,ids,solo,scope,filter,expanded,mode}){
    const top=tree.scrollTop,frag=document.createDocumentFragment(),matches=new Set();
    const base=graph.nodes.get(scope),query=filter.trim().toLowerCase();
    for(const n of graph.all){
      if(n.removed||mode==='audio'&&!n.audio||query&&![n.name,n.component,n.id,n.props.text].join(' ').toLowerCase().includes(query))continue;
      matches.add(n.id);if(query||mode==='audio')for(const p of graph.ancestors(n))matches.add(p.id);
    }
    const ruler=el('div',null,'row ruler'),track=el('div',null,'track');
    const [start,end]=span(),offset=base?.offset??0;
    // Decode at most one pending move per display refresh. Flush a final
    // sample synchronously even if the pointer is released between paints.
    const frameAt=(line,x)=>Math.round(start+(x-line.getBoundingClientRect().left)/line.clientWidth*(end-start));
    const point=e=>void seek(frameAt(e.currentTarget,e.clientX));
    let pending,request,pointer,last,scrubbed;
    function flush(final=false){
      cancelAnimationFrame(request);
      request=undefined;
      const x=pending;pending=undefined;
      if(!track.isConnected){if(final&&scrubbed)studio.pause();return;}
      const at=x===undefined?last:frameAt(track,x);
      if(at===undefined||at===last&&!(final&&scrubbed))return;
      if(!final&&last!==undefined&&view.scrub){
        scrubbed=true;
        view.scrub(Math.max(0,Math.min(graph.duration-1,at)));
      }else void seek(at);
      last=at;
    }
    let rangeStart;
    const band=el('span',null,'assistantRange');
    function rangeAt(x){return Math.max(start,Math.min(end-1,frameAt(track,x)));}
    track.onpointerdown=e=>{
      if(!proposal&&e.shiftKey&&e.button===0&&view.assistantRange){
        studio.pause();rangeStart=rangeAt(e.clientX);
        pointer=e.pointerId;track.setPointerCapture(pointer);
        band.style.left=pct(rangeStart);band.style.width='2px';track.append(band);return;
      }
      pointer=e.pointerId;track.setPointerCapture(pointer);
      last=undefined;scrubbed=false;pending=e.clientX;flush();
    };
    track.onpointermove=e=>{
      if(e.pointerId!==pointer)return;
      if(rangeStart!==undefined){
        const to=rangeAt(e.clientX);
        band.style.left=pct(Math.min(rangeStart,to));
        band.style.width=pct(Math.abs(to-rangeStart)+1,true);return;
      }
      pending=e.clientX;
      request??=requestAnimationFrame(()=>flush());
    };
    function finishScrub(e){
      if(e.pointerId!==pointer)return;
      if(rangeStart!==undefined){
        const to=rangeAt(e.clientX),from=rangeStart;
        rangeStart=pointer=undefined;band.remove();
        if(e.type==='pointerup')view.assistantRange(Math.min(from,to),Math.max(from,to)+1);
        return;
      }
      if(e.type==='pointerup')pending=e.clientX;
      pointer=undefined;flush(true);
    }
    for(const event of ['pointerup','pointercancel','lostpointercapture'])track.addEventListener(event,finishScrub);
    track.title=base?ui('组的源帧（拖动定位）', 'Group source frame (drag to seek)'):ui('合成帧（拖动定位）', 'Composition frame (drag to seek)');
    if(!proposal&&view.assistantRange)track.title+=ui(' · Shift 拖动引用时段到 Agent',' · Shift-drag to send a range to your agent');
    view.controls.ruler(track,start,end,offset);
    playheads=[track];
    const columns=el('div',null,'info');
    view.controls.columns(columns,base?base.name:scene.id);
    ruler.append(columns,track);frag.append(ruler);
    function row(n,depth){
      if(!matches.has(n.id))return;
      const item=el('div',null,`row${ids.includes(n.id)?' selected':''}${n.invisible?' dim':''}`);item.dataset.id=n.id;
      const label=el('div',null,'info'),opened=expanded.has(n.id)||!!query;
      label.append(button(n.hidden?'○':'◉',()=>patch([n],{hidden:!n.hidden}),'',ui('显示 / 隐藏，影响导出', 'Show / hide in export')),button(n.disabled?'🔒':'·',()=>patch([n],{locked:!n.locked}),'',ui('锁定 / 解锁', 'Lock / unlock')),button(solo.includes(n.id)?'◆':'◇',()=>toggleSolo(n.id),'',ui('Solo 临时隔离', 'Solo temporarily')));
      const toggle=button(n.group?opened?'▾':'▸':'',()=>{if(opened)expanded.delete(n.id);else expanded.add(n.id);renderTree()},'',ui('展开 / 折叠', 'Expand / collapse'));toggle.style.marginLeft=`${depth*11}px`;
      const title=button(n.name,e=>{
        const now=performance.now(),twice=n.group&&lastClick?.id===n.id&&now-lastClick.time<400;
        lastClick={id:n.id,time:now};
        if(twice){lastClick=null;enter(n)}else select(n.id,e.shiftKey||e.metaKey||e.ctrlKey);
      },'name',`${n.name} · ${n.component} · ${n.id}`);
      title.onmousedown=e=>{if(e.detail>1)e.preventDefault()};
      if(proposal){
        for(const control of label.children)control.disabled=true;
        title.onclick=()=>n.group?toggle.click():seek(n.cutIn);
      }else{
        title.draggable=true;title.ondragstart=e=>e.dataTransfer.setData('application/x-layer',n.id);
        item.oncontextmenu=e=>context(e,n);
        label.ondragover=e=>{if(!e.dataTransfer.types.includes('application/x-layer'))return;e.preventDefault();label.dataset.place=placement(e,n)};
        label.ondragleave=e=>{if(!label.contains(e.relatedTarget))delete label.dataset.place};
        label.ondrop=e=>{
          e.preventDefault();delete label.dataset.place;
          const id=e.dataTransfer.getData('application/x-layer');if(!id||id===n.id)return;
          const where=placement(e,n);safe(()=>arrange(where,n.id,ids.includes(id)?ids:[id]));
        };
      }
      label.append(toggle,title);
      const line=el('div',null,'track');line.onclick=point;
      if(n.cutIn<n.cutOut){
        const bar=el('div',null,`bar ${n.group?'group':n.audio?'audio':''}`);bar.title=ui(`${n.start} – ${n.end} 帧 · 拖动移时，拖两端裁剪`, `Frames ${n.start} – ${n.end} · Drag to move, edges to trim`);

        if(proposal){
          bar.title=n.name+' · '+n.cutIn+' – '+n.cutOut;
          bar.style.cursor='pointer';
        }else{
          for(const edge of ['start','end']){const handle=el('i');handle.dataset.edge=edge;bar.append(handle)}
          bar.onpointerdown=e=>timeDrag(e,n,bar);bar.onclick=e=>e.stopPropagation();
        }
        line.append(bar);
        if(n.period)line.append(el('div',null,'repeat'));
        placeBar(bar,n);
      }
      for(const [i,k] of (n.keys??[]).entries()){
        const f=sourceToFrame(n,k.f);
        if(f<start||f>=end||(f<n.cutIn||f>=n.cutOut))continue;
        const dot=el('button',null,'tick');
        dot.style.left=pct(f);
        dot.dataset.index=i;dot.dataset.frame=f;dot.dataset.source=k.f;
        dot.setAttribute('aria-pressed',view.curves.selection.selected(n).has(k.f));
        dot.title=ui('关键帧 · 点击定位，拖动移时','Keyframe · Click to seek, drag to retime')+' · '+f;
        dot.setAttribute('aria-label',dot.title);
        if(proposal){
          dot.title=ui('定位到第 ','Seek to frame ')+f;
          dot.setAttribute('aria-label',dot.title);
          dot.setAttribute('aria-pressed','false');
          dot.onclick=e=>{e.stopPropagation();void seek(f);};
          line.append(dot);
          continue;
        }
        dot.disabled=n.disabled;
        dot.onpointerdown=e=>timeDrag(e,n,dot,k);
        dot.onclick=e=>{
          e.stopPropagation();
          if(e.detail)return;
          view.curves.selection.choose(n,k.f,e);select(n.id);void seek(f);
          tree.querySelector(`.row.selected .tick[data-index="${i}"]`)?.focus({preventScroll:true});
        };
        line.append(dot);
      }
      view.controls.decorateRow(n,label,line.querySelector('.bar'),opened,solo.includes(n.id));
      if(!proposal&&ids.length===1&&ids[0]===n.id&&n.keys?.length&&!n.disabled&&view.curves.editKey){
        const expand=button(expandedKeys.has(n.id)?'−':'+',()=>{
          if(expandedKeys.has(n.id))expandedKeys.delete(n.id);else expandedKeys.add(n.id);
          renderTree();
        },'expandKeys',ui('展开关键帧属性','Expand keyframe properties'));
        expand.setAttribute('aria-expanded',expandedKeys.has(n.id));
        label.append(expand);
        if(expandedKeys.has(n.id)){
          const properties=n.audio?[['opacity',ui('音量 %','Volume %')]]:
            [['x','X'],['y','Y'],['scale',ui('缩放 %','Scale %')],['scaleX',ui('宽度 %','Width %')],['scaleY',ui('高度 %','Height %')],['opacity',ui('透明度 %','Opacity %')]];
          item.classList.add('keyLanes');
          item.style.setProperty('--lanes',properties.length);
          for(const [j,[prop,name]] of properties.entries()){
            const y=(52+j*28)+'px';
            const caption=el('span',name,'keyName');caption.style.top=y;label.append(caption);
            const lane=el('div',null,'keyLane');lane.style.top=y;line.append(lane);
            let last=-Infinity;
            for(const dot of line.querySelectorAll('.tick')){
              const k=n.keys[+dot.dataset.index],f=+dot.dataset.frame;
              const current=k[prop]??((prop==='scaleX'||prop==='scaleY')?k.scale:undefined);
              const edit=button(String(current),e=>{
                e.stopPropagation();
                studio.pause();
                const input=el('input',null,'editKeyValue');
                input.type='number';input.step='any';input.value=current;input.ariaLabel=edit.title;
                input.style.left='clamp(36px, '+edit.style.left+', calc(100% - 36px))';
                input.onclick=event=>event.stopPropagation();
                input.onkeydown=event=>{
                  if(event.isComposing)return;
                  if(event.key==='Escape'){input.value=current;input.blur();}
                  if(event.key==='Enter')input.blur();
                };
                input.onblur=()=>{
                  if(!input.isConnected)return;
                  const value=input.valueAsNumber;
                  input.replaceWith(edit);
                  const [lo,hi]=limits[prop];
                  if(!Number.isFinite(value)||value<lo||value>hi){
                    view.error(Error(ui(`关键帧数值应在 ${lo} 到 ${hi} 之间。已保留原值。`,`Use a value from ${lo} to ${hi}. The keyframe was not changed.`)));
                    return;
                  }
                  if(value!==current)safe(()=>view.curves.editKey(n,k,prop,value));
                };
                edit.replaceWith(input);input.focus();input.select();
              },'keyValue',name+' · '+f+'f · '+current);
              edit.style.left=dot.style.left;
              if((f-last)*Math.max(1,tree.clientWidth-label.offsetWidth)/(end-start)<52)edit.classList.add('dense');
              else last=f;
              lane.append(edit);
            }
          }
        }
      }
      const marker=el('i',null,'playline');
      line.append(marker);
      playheads.push(marker);
      item.append(label,line);frag.append(item);
      if(opened||mode==='audio')for(const c of [...(graph.children.get(n.id)??[])].reverse())row(c,depth+1);
    }
    for(const n of [...(graph.children.get(base?.id)??[])].reverse())row(n,0);
    if(frag.childElementCount===1)frag.append(el('div',mode==='audio'?ui('当前范围没有音频图层','No audio layers in this view'):ui('未找到图层','No matching layers'),'empty'));
    positionPlayheads();
    tree.replaceChildren(frag);tree.scrollTop=top;
    if(!proposal&&focusRow){tree.querySelector(`[data-id="${focusRow}"]`)?.scrollIntoView({block:'nearest'});focusRow=null}
  }
  function field(title,value,fn,type='number',options,range){
    const label=el('label',title),input=el(options?'select':'input');
    if(options)for(const v of options)input.add(new Option(v,v));else input.type=type;
    input.setAttribute('aria-label',title);
    if(type==='number')input.step='any';
    if(range)[input.min,input.max]=range;
    input.value=value;
    input.onchange=()=>safe(()=>{
      const next=type==='number'?input.valueAsNumber:input.value;
      if(range&&(!Number.isFinite(next)||next<range[0]||next>range[1])){
        input.value=value;
        const [lo,hi]=range;
        view.error(Error(ui(`${title} 请输入 ${lo} 到 ${hi} 之间的数值。已保留原值。`,
          `Enter a value from ${lo} to ${hi} for ${title}. The previous value was kept.`)));
        return;
      }
      if(type!=='number'||Number.isFinite(next))fn(next);
    });
    input.onkeydown=e=>{if(e.key==='Enter')input.blur()};label.append(input);return label;
  }
  function inspect(){
    const n=primary(),before=info.scrollTop,changed=info.dataset.selected!==n?.id;info.replaceChildren();
    view.identify(n);
    if(!n){delete info.dataset.selected;view.empty(info,values,seek);return}
    const scroll=changed?0:before;
    info.dataset.selected=n.id;
    queueMicrotask(()=>{info.scrollTop=scroll});
    let section=info;
    const add=(...items)=>{const d=el('div');d.append(...items);section.append(d)};
    add(el('strong',ids.length>1?ui(`已选 ${ids.length} 层`, `${ids.length} selected`):n.component),button(ui('定位', 'Locate'),()=>seek(n.cutIn)),...(n.group?[button(ui('进入', 'Enter'),()=>enter(n))]:[]));
    if(n.editGroup)add(el('small',ui('关联对象 ','Linked object ')+n.editGroup),
      button(ui('选整体','Select linked'),()=>select(n.id,false,true)),button(ui('只选此层','Select layer'),()=>select(n.id)));
    if(ids.length>1){
      section=view.section(info,ui('多选变换','Selection transforms'),'both');
      multiTransform(add);
      section=info;
    }else relative=false;
    if(n.disabled){add(el('small',ui('已锁定，请先解锁父组或当前层', 'Unlock the layer or its parent first')));return}
    const transformNode=componentTransformRoots(graph,[n.id])[0]??n;
    const patchOne=v=>patch([n],v),p=sampleLayer(transformNode,values,frame),edit=layerData(scene,values);
    view.fields(n,info,apply,safe);
    const heading=(cn,en,pane)=>{section=view.section(info,ui(cn,en),pane)};
    const layerFields=()=>{
      heading('图层','Layer');
      add(...orderActions.map(([name,action])=>{
        const control=button(name,()=>arrange(action));
        view.actionIcon(control,action);
        return control;
      }));
      add(button(inheritTime?ui('跨组：继承父组时间', 'Inherit group timing'):ui('跨组：保持源帧', 'Keep source frame'),()=>{inheritTime=!inheritTime;inspect()}));
      add(field(ui('名称', 'Name'),n.name,v=>patchOne({name:v}),'text'));
      if(ids.length>1)add(field(ui('所选整体移时（帧）','Shift selection (frames)'),0,v=>apply(shiftSelection(scene,values,ids,v))));
      if(n.anchorId&&n.audio)add(el('small',ui('跟随 ','Follows ')+n.anchorId),
        button(ui('解除声音跟随','Detach sound'),()=>patchOne({link:null,shift:n.offset-(graph.nodes.get(n.parentId)?.offset??0)})));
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
    heading(n.audio?'音量':'变换',n.audio?'Volume':'Transform','both');
    if(!n.audio)view.alignments(section);
    const labels=n.audio?{opacity:ui('音量 %', 'Volume %')}:{x:'X',y:'Y',scale:ui('缩放 %', 'Scale %'),scaleX:ui('宽度 %','Width %'),scaleY:ui('高度 %','Height %'),opacity:ui('透明 %', 'Opacity %')};
    if(ids.length===1)add(...Object.entries(labels).map(([k,label])=>field(label,p[k],v=>apply(poseChange(values,transformNode,{[k]:v})),'number',undefined,limits[k])));
    else add(el('small',ui('以下轨道操作以此层为准 · ','Track controls use ')+n.name));
    if(!n.audio&&transformNode.scalable){
      if(transformNode.keys?.length)add(button(ui('应用到整个轨道','Apply to whole track'),()=>apply(scaleWholeTrack(values,scene,transformNode,frame,p.scale))));
      add(button(ui('应用宽度到整个轨道','Apply width to whole track'),()=>apply(scaleWholeTrackAxis(values,scene,transformNode,frame,'x',p.scaleX))),
        button(ui('应用高度到整个轨道','Apply height to whole track'),()=>apply(scaleWholeTrackAxis(values,scene,transformNode,frame,'y',p.scaleY))));
      const familyRoots=graph.all.filter(row=>row.family===transformNode.family&&!row.removed&&
        !graph.ancestors(row).some(parent=>parent.family===transformNode.family));
      if(familyRoots.length>1)add(button(ui('同步同组件尺寸','Sync component family size'),()=>
        apply(scaleComponentFamily(values,scene,transformNode.family,frame,p.scale,transformNode.id))));
      if(familyRoots.length>1)add(button(ui('同步同组件宽度','Sync component family width'),()=>
        apply(scaleComponentFamilyAxis(values,scene,transformNode.family,frame,'x',p.scaleX,transformNode.id))),
        button(ui('同步同组件高度','Sync component family height'),()=>
        apply(scaleComponentFamilyAxis(values,scene,transformNode.family,frame,'y',p.scaleY,transformNode.id))));
    }
    const keyNode=transformNode,local=sourceTime(keyNode,frame),k=keyNode.keys?.find(x=>x.f===local);
    const key= ease=>apply(poseChange(values,keyNode,{ease}));
    const keyButton=button(k?ui('◆ 删除关键帧', '◆ Remove key'):ui('◇ 添加关键帧', '◇ Add key'),()=>k?patch([keyNode],{keys:keyNode.keys.filter(i=>i!==k)}):key('linear'));
    const previous=keyNode.keys?.filter(i=>i.f<local).at(-1),next=keyNode.keys?.find(i=>i.f>local);
    const prevButton=button('‹',()=>seek(sourceToFrame(keyNode,previous?.f??local)),'',ui('上一关键帧','Previous keyframe'));
    const nextButton=button('›',()=>seek(sourceToFrame(keyNode,next?.f??local)),'',ui('下一关键帧','Next keyframe'));
    view.actionIcon(prevButton,'left');view.actionIcon(nextButton,'right');
    prevButton.disabled=!previous;nextButton.disabled=!next;
    for(const control of [keyButton,prevButton,nextButton])control.addEventListener('click',view.curves.clear,true);
    keyButton.disabled=frame<keyNode.cutIn||frame>=keyNode.cutOut;
    keyButton.dataset.keyAction='toggle';keyButton.setAttribute('aria-pressed',!!k);
    prevButton.dataset.keyAction='previous';nextButton.dataset.keyAction='next';
    keyButton.title+='   K';prevButton.title+='   [';nextButton.title+='   ]';
    add(keyButton,prevButton,nextButton);
    const curve=button(ui('曲线编辑器','Curve editor'),view.curves.open,'curveLink');
    curve.dataset.command=curve.textContent;curve.dataset.key='Alt+K';curve.title+='  Alt+K';
    view.actionIcon(curve,'curve');curve.classList.remove('icon');
    add(curve);
    if(n.link||edit.edits[n.id]?.link===null){
      const source=scene.objects.find(o=>o.id===n.source);
      if(source?.link)add(button(n.link?ui('解除动画关联', 'Unlink animation'):ui('恢复动画关联', 'Relink animation'),()=>patchOne({link:n.link?null:source.link,visual:!!n.link})));
    }
    layerFields();
    view.protection?.(info,[...ids]);
    heading('图层操作','Actions');
    add(button(ui('复制完整动画', 'Copy animation'),()=>paste({full:true})),button(ui('复制并独立', 'Independent copy'),()=>paste({detached:true})),button(ui('删除', 'Delete'),remove));
    view.quickEdit?.(info,n,ids.length);
  }
  const taskProgress=el('progress');
  taskProgress.setAttribute('aria-label',ui('正在处理图层', 'Processing layers'));
  taskProgress.style.cssText='width:96px;height:6px;accent-color:#a9caff';
  function paintStatus(){
    const s=state();
    taskProgress.hidden=!s.busy;
    status.replaceChildren(taskProgress,el('span',error||s.error||(s.busy?ui('处理中…', 'Working…'):s.dirty?ui('● 未保存', '● Unsaved'):ui('已同步', 'Synced')),error||s.error?'error':''),el('small',`　${frame} / ${graph?.duration}${ui(' 帧',' frames')}　${ids.length} ${ui('个选中','selected')}　${solo.length?ui('临时隔离中　', 'Solo　'):''}${clip?ui('已复制 ', 'Copied ')+clip.ids.length+ui(' 层', ' layers'):''}`));
  }
  // Preview has its own tree state. Never feed proposal IDs to the draft
  // selection, inspector, curve editor, undo stack or drag handlers.
  function drawProposal(){
    menu.hidden=true;
    const search=el('input');search.type='search';
    search.placeholder=ui('查找预览图层','Find preview layer');
    search.setAttribute('aria-label',search.placeholder);
    search.value=proposal.filter;
    search.oninput=()=>{proposal.filter=search.value;renderTree();};
    view.controls.toolbar({...proposal,nav,head,tree,search,button,actions:{
      render:renderTree,audio:()=>{proposal.mode=proposal.mode==='audio'?'layers':'audio';drawProposal();}
    }});
    renderTree();
    status.textContent=ui('AI 预览 · 应用到草稿后可编辑','AI preview · Apply to edit');
  }
  function draw(){
    if(proposal)return drawProposal();
    menu.hidden=true;if(!graph)return;
    const search=el('input');search.type='search';search.placeholder=ui('查找图层或组件', 'Find layer or component');search.setAttribute('aria-label',search.placeholder);search.value=filter;search.oninput=()=>{filter=search.value;renderTree()};
    view.controls.toolbar({nav,head,tree,search,button,graph,mode,ids,solo,clip,expanded,scope,actions:{
      render:renderTree,group,copy,paste:fromClip,duplicate:()=>paste(),
      hide:()=>patch(graph.roots(ids),{hidden:!primary()?.hidden}),
      lock:()=>patch(graph.roots(ids),{locked:!primary()?.locked}),
      back:()=>enter(graph.nodes.get(graph.nodes.get(scope)?.parentId)),
      solo:()=>{solo=[];isolate();draw()},
      audio:()=>{mode=mode==='audio'?'layers':'audio';scope=undefined;draw()}
    }});
    renderTree();inspect();paintStatus();view.selection([...ids]);view.curves.update(componentTransformRoots(graph,[primary()?.id])[0]??primary(),frame,true);view.controls.tick(frame);
  }
  view.controls.resize(grip,height=>{host.style.height=height+'px'});
  let deferred=false;
  function refresh(force=false,transportOnly=false){
    const current=view.proposal?.();
    if(current){
      if(proposal?.view!==current){
        if(!proposal)scroll=[tree.scrollLeft,tree.scrollTop];
        const graph=current.sample.graph;
        proposal={view:current,graph,scene:current.source,ids:[],solo:[],filter:'',mode:'layers',
          expanded:new Set(graph.all.filter(n=>n.group).map(n=>n.id))};
        host.hidden=false;
        tree.scrollLeft=tree.scrollTop=0;
        drawProposal();
      }else positionPlayheads();
      view.controls.tick(current.frame,transportOnly);
      return;
    }
    if(proposal){proposal=undefined;force=true;}
    const s=state(),next=s.catalog?.find(c=>c.layerVersion===1&&c.id===s.composition);
    host.hidden=!next||!s.draft;
    if(next!==scene){scene=next;ids=[];scope=clip=undefined;expanded.clear();solo=[];isolate();force=true}
    if(host.hidden)return;
    // A keyed inspector owns frame-specific callbacks (including delete-key).
    // Never let an edit act on a different sample from the visible playhead.
    const f=Number(s.frame),changed=frame!==f||deferred;
    const selected=transportOnly&&ids.length===1?componentTransformRoots(graph,ids)[0]??primary():undefined;
    const inside=at=>selected&&at>=selected.cutIn&&at<selected.cutOut;
    const stable=!ids.length||selected&&!selected.keys?.length&&inside(frame)===inside(f);
    frame=f;
    if(transportOnly&&stable&&!force&&values===s.draft){
      deferred=true;
      positionPlayheads();view.controls.tick(frame,true);
      return;
    }
    deferred=false;
    if(force||values!==s.draft){
      values=s.draft;
      graph=s.bound.graph;
      ids=ids.filter(id=>graph.nodes.has(id)&&!graph.nodes.get(id).removed);
      if(graph.nodes.get(scope)?.removed||!graph.nodes.has(scope))scope=undefined;
      draw();
      if(scroll){[tree.scrollLeft,tree.scrollTop]=scroll;scroll=undefined;}
    }else{
      const focus=info.getRootNode().activeElement;
      const editing=info.contains(focus)&&focus.matches('input,textarea,select,[contenteditable=true]');
      if(!dragging&&changed&&ids.length&&!editing){
        // Without keys the sampled transform is constant. Only the toggle
        // availability depends on the playhead crossing a cut.
        const n=primary();
        if(ids.length>1||n?.component!=='Video'||n.keys?.length||info.dataset.selected!==n.id)inspect();
        else{
          const toggle=info.querySelector('[data-key-action="toggle"]');
          if(toggle)toggle.disabled=frame<n.cutIn||frame>=n.cutOut;
        }
      }
      if(!dragging)paintStatus();
      view.curves.update(componentTransformRoots(graph,[primary()?.id])[0]??primary(),frame);view.controls.tick(frame);
    }
    if(changed)positionPlayheads();
  }
  window.addEventListener('pointerdown',e=>{
    active=e.composedPath().includes(host)||e.composedPath().includes(view.surface);
  },true);
  window.addEventListener('keydown',e=>{
    if(dragging){
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();abortDrag?.()}
      return;
    }
    if(locked()||e.isComposing||e.defaultPrevented)return;
    if(document.querySelector('dialog[open],:popover-open')||root.querySelector(':popover-open'))return;
    if(e.repeat&&['Delete','Backspace'].includes(e.key)&&!e.composedPath()[0]?.matches?.('input,textarea,[contenteditable=true]')){
      e.preventDefault();return;
    }
    if(view.curves.selection.selected(primary()).size&&['Delete','Backspace'].includes(e.key)&&
      !e.composedPath()[0]?.matches?.('input,textarea,select,[contenteditable=true]')&&(active||e.composedPath()[0]?.closest?.('#curvePanel'))){
      e.preventDefault();e.stopImmediatePropagation();view.curves.remove();return;
    }
    if(e.composedPath()[0]?.matches?.('.tick')&&['Delete','Backspace'].includes(e.key)){
      e.preventDefault();e.stopImmediatePropagation();
      const dot=e.composedPath()[0],n=graph.nodes.get(dot.closest('.row').dataset.id),target=componentTransformRoots(graph,[n.id])[0]??n;
      safe(()=>{if(!target.keys?.length)throw Error(ui('组件根没有关键帧，请先在根层添加','The component root has no keyframes. Add one on the root first.'));patch([target],{keys:target.keys.filter((_,i)=>i!==Number(dot.dataset.index))});});
      return;
    }
    if(e.key==='Escape'&&view.curves.selection.selected(primary()).size&&!e.composedPath()[0]?.matches?.('input,textarea,select')){
      e.preventDefault();e.stopImmediatePropagation();view.curves.clear();return;
    }
    if(!active||host.hidden||e.composedPath().some(x=>x.matches?.('input,textarea,select,[contenteditable=true]')))return;
    const actions=e.ctrlKey||e.metaKey?{d:()=>paste(),c:copy,v:fromClip,g:group,z:e.shiftKey?redo:undo,y:redo,s:save}:{delete:remove,backspace:remove,escape:()=>enter(graph.nodes.get(scope)?.parentId?graph.nodes.get(graph.nodes.get(scope).parentId):null)};
    const key=e.key.toLowerCase();if(!Object.hasOwn(actions,key))return;
    e.stopImmediatePropagation();e.preventDefault();safe(actions[key]);
  },true);
  return {scope:()=>scope,enterGroup:id=>{active=true;enter(graph.nodes.get(id))},reveal(selection){
      mode='layers';filter='';scope=undefined;focusRow=selection.at(-1);
      this.restore(selection,solo);
    },context:()=>({selection:[...ids],frame,dragging,solo:[...solo]}),
    restore(selection,isolation=[]){
      view.curves.selection.clear();
      const valid=id=>graph.nodes.has(id)&&!graph.nodes.get(id).removed;
      ids=selection.filter(valid);solo=isolation.filter(valid);isolate();
      for(const id of ids)for(const parent of graph.ancestors(graph.nodes.get(id)))expanded.add(parent.id);
      draw();
    },
    pick(e,id,scale){
      if(!scene||!graph?.nodes.has(id))return false;
      const target=componentTransformRoots(graph,[id])[0];
      if(!target)return false;
      view.curves.selection.clear();refresh();
      if(target.disabled)return false;
      if(!scale&&e.altKey)select(target.id);
      else if(!scale&&(e.shiftKey||!ids.includes(target.id)))select(target.id,e.shiftKey,true);
      else{focusRow=target.id;mode='layers';draw()}
      return target.id;
    },componentTarget(id){return componentTransformRoots(graph,[id])[0]?.id??id},move,resize,refresh};
}
