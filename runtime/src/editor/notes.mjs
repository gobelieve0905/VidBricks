import {detailParameters,parameter} from '../effect-detail.mjs';
import {effectKey,localDetails} from '../note-detail.mjs';
import {el,button,field,input,dropdown} from './forms.mjs';
import {ui} from '../../../src/language.mjs';
import {pointAt,noteFrame,noteDigest} from '../notes.mjs';
import {eventAt,groupNotes,notePrompt,reviewGroups,statusOf,associations} from '../note-review.mjs';
import {aiService,modelPicker} from './assistant-service.mjs';
import {designMessage} from './agent-controls.mjs';
import {editionKey} from '../editions.mjs';

export function noteTargets(graph,boxes,selection,n){
  const locked=id=>{
    const row=graph.nodes.get(id);
    return !row||[row,...graph.ancestors(row)].some(r=>r.removed||r.disabled||r.protect?.length&&(!n.property||r.protect.includes(effectKey(n.property)?'animation':n.property)));
  };
  const [x,y,w,h]=n.box??[];
  const candidates=boxes.filter(({left,top,width,height})=>
    width>0&&height>0&&left+width>=x&&top+height>=y&&left<=x+w&&top<=y+h
  ).map(row=>row.id).reverse();
  const matches=candidates.filter(id=>!locked(id)&&(!selection.length||selection.includes(id)));
  const pick=!n.id&&n.box&&!w&&!h&&matches.length===1?matches[0]:'';
  return {locked,candidates,pick};
}

export function mountNotes({noteBoxes,related,seek,get,scene,read,select,studio,request,pause,change,collisions,proposed,occupied,previewProposal,preview,revisePreview}){
  const tool=get('markNote'),plane=el('div','notePlane'),panel=el('aside','notePanel');
  panel.hidden=plane.hidden=true;
  get('bounds').append(plane);document.body.append(panel);
  const tree=get('agent-layers').shadowRoot;
  const form=el('div','noteForm'),list=el('div','noteList'),notice=el('output'),extras=el('div');
  const viewport=get('viewport'),hits=get('hits');
  const quick=button(ui('＋ 批注','＋ Note'),safeQuick,'quickNote');
  const pins=el('div','passivePins');
  get('bounds').append(pins);
  quick.hidden=true;
  viewport.append(quick);
  let anchor,scheduled=false;
  function position(){
    scheduled=false;
    const outlines=[...hits.querySelectorAll('.outline')];
    quick.hidden=!panel.hidden||!outlines.length||!!preview()||studio.playback().playing||viewport.classList.contains('pan');
    if(quick.hidden)return;
    const area=viewport.getBoundingClientRect();
    const rects=outlines.map(o=>o.getBoundingClientRect());
    if(!rects.some(r=>r.left<area.right&&r.right>area.left&&r.top<area.bottom&&r.bottom>area.top)){
      quick.hidden=true;return;
    }
    const right=Math.max(...rects.map(r=>r.right)),top=Math.min(...rects.map(r=>r.top));
    quick.style.left=Math.max(4,Math.min(area.width-quick.offsetWidth-5,right-area.left+6))+'px';
    quick.style.top=Math.max(4,Math.min(area.height-34,top-area.top-31))+'px';
  }
  function schedule(){
    if(!scheduled){scheduled=true;requestAnimationFrame(position);}
  }
  new MutationObserver(schedule).observe(hits,{childList:true});
  new MutationObserver(schedule).observe(viewport,{attributes:true,attributeFilter:['class']});
  new ResizeObserver(schedule).observe(viewport);
  new MutationObserver(schedule).observe(get('bounds'),{attributes:true,attributeFilter:['style']});
  new MutationObserver(()=>{schedule();paint();}).observe(get('play'),{childList:true});
  async function safeQuick(){
    const targets=studio.selection().slice();
    if(!targets.length||occupied())return;
    anchor=quick.getBoundingClientRect();
    try{
      await open();
      if(panel.hidden||!anchor)return;
      panel.classList.add('inlineNote');
      edit({targets});
      const box=panel.getBoundingClientRect();
      const x=anchor.right+box.width+10<innerWidth?anchor.right+6:anchor.left-box.width-6;
      panel.style.left=Math.max(6,x)+'px';
      panel.style.top=Math.max(6,Math.min(anchor.top,innerHeight-box.height-10))+'px';
      form.querySelector('textarea').focus();
    }catch(e){anchor=undefined;panel.classList.remove('inlineNote');notice.textContent=e.message;}
  }
  const title=ui('本地批注','Local notes');
  panel.ariaLabel=title;
  let data={items:[],revision:0},current,gesture,pending=false,deleted=false;
  const display=()=>preview()?.source??scene;
  const edition=()=>editionKey(read().choice);
  const selected=new Set();
  const count=el('span','pendingNotes');
  tool.append(count);
  const filter=dropdown([['all',ui('全部批注','All notes')],['todo',ui('待处理','Pending')],['done',ui('已解决','Resolved')]]);
  filter.ariaLabel=ui('筛选批注','Filter notes');
  const showPins=input(true,'checkbox');
  showPins.onchange=()=>paint();
  const visibility=el('label','',ui('编辑时显示批注','Show notes while editing'));
  visibility.append(showPins);
  get('viewMenu').append(visibility);
  filter.onchange=()=>{selected.clear();discard();render();};
  let controller,candidate,digest,generation;
  const labels=ui({open:'待处理',draft:'草拟',running:'处理中',review:'待确认',closed:'已关闭',applied:'已应用',stale:'需要复核'},
    {open:'Open',draft:'Draft',running:'Processing',review:'Review',closed:'Closed',applied:'Applied',stale:'Check target'});
  const available=()=>data.items.filter(n=>n.composition===scene.id&&n.edition===edition()&&!!n.deleted===(!panel.hidden&&deleted));
  const bindingHint=el('small','noteBindingHint');
  const done=n=>['closed','applied'].includes(statusOf(n,digest));
  const filtered=()=>available().filter(n=>deleted||filter.value==='all'||done(n)===(filter.value==='done'));
  const safe=fn=>async(...args)=>{try{notice.textContent='';await fn(...args);}catch(e){notice.textContent=e.message;}};
  let loading;
  async function call(action,payload={}){
    if(loading)await loading;
    if(pending)throw Error(ui('请等待批注写入','Wait for the current note'));
    pending=true;
    const {version,revision}=read();
    try{
      data=await request('/notes',{version,revision,action,sequence:data.revision,...payload});
      render();
      return data;
    }finally{pending=false;}
  }
  const ruler=()=>tree.querySelector('.ruler .track');
  function paint(){
    const track=ruler();
    track?.querySelectorAll('.noteSpan').forEach(n=>n.remove());
    plane.querySelectorAll('.notePin,.noteRegion').forEach(n=>n.remove());
    pins.replaceChildren();
    if((deleted&&!panel.hidden)||studio.playback().playing)return;
    const passive=panel.hidden;
    if(passive&&(preview()||!showPins.checked))return;
    const positions=new Map();
    const at=preview()?.frame??read().frame;
    for(const n of available()){
      if(passive&&done(n))continue;
      if(track){
        const {start,end}=track.dataset;
        if(n.to>+start&&n.from<+end){
          const bar=el('span','noteSpan');bar.title='#'+n.number;
          bar.style.cssText='position:absolute;height:4px;bottom:0;pointer-events:none;background:#ffaf64;min-width:3px;left:'+
            100*(Math.max(n.from,+start)-start)/(end-start)+'%;width:'+100*(Math.min(n.to,+end)-Math.max(n.from,+start))/(end-start)+'%';
          track.append(bar);
        }
      }
      if(n.width!==display().width||n.height!==display().height||at<n.from||at>=n.to)continue;
      let box=n.box;
      if(!box&&n.targets.length){
        const r=noteBoxes(read().bound,at).find(row=>n.targets.includes(row.id));
        if(r)box=[r.left+r.width,r.top,0,0];
      }
      if(!box)continue;
      const pin=button(String(n.number),safe(async()=>{
        if(panel.hidden)await open();
        const row=available().find(item=>item.id===n.id);
        if(row)jump(row);
      }),'notePin');
      const [x,y,w,h]=box;
      if(passive){
        const key=x+','+y;
        const existing=positions.get(key);
        if(existing){
          existing.textContent=Number(existing.dataset.count)+1;
          existing.dataset.count=existing.textContent;
          existing.title+=' · '+n.message;
          continue;
        }
        pin.dataset.count='1';
        positions.set(key,pin);
      }
      Object.assign(pin.style,{left:100*x/n.width+'%',top:100*y/n.height+'%'});
      if(!passive&&(w||h)){
        const region=el('div','noteRegion');
        Object.assign(region.style,{left:pin.style.left,top:pin.style.top,width:100*w/n.width+'%',height:100*h/n.height+'%'});
        plane.append(region);
      }
      pin.title=n.message;(passive?pins:plane).append(pin);
    }
  }
  function jump(n){
    current=n.id;
    const {graph}=read().bound;
    const ids=n.targets.filter(id=>graph.nodes.has(id)&&!graph.nodes.get(id).removed);
    if(preview())studio.seekPreview(n.from);else select(ids,n.from);
    notice.textContent=ids.length===n.targets.length?'':ui('目标已失效，请重新定位','Missing target. Review location.');
    render();
  }
  function step(dir){
    const rows=filtered(),i=rows.findIndex(n=>n.id===current);
    if(rows.length)jump(rows[(i<0?dir>0?0:rows.length-1:(i+rows.length+dir)%rows.length)]);
  }
  function render(){
    list.replaceChildren();
    filter.hidden=deleted;
    const pendingCount=data.items.filter(n=>n.composition===scene.id&&n.edition===edition()&&!n.deleted&&!done(n)).length;
    count.hidden=!pendingCount;
    count.textContent=String(pendingCount);
    const stale=[];
    for(const n of filtered()){
      const row=el('article'),go=button('#'+n.number+' · '+n.from+'–'+(n.to-1)+'f  '+n.message,()=>jump(n));
      row.dataset.id=n.id;go.ariaPressed=String(n.id===current);
      const check=input(selected.has(n.id),'checkbox');
      check.ariaLabel=ui('选择意见 ','Select note ')+n.number;
      check.onchange=()=>{if(check.checked)selected.add(n.id);else selected.delete(n.id);discard();updateCount();};
      const phase=selected.has(n.id)?candidate?'review':controller?'running':undefined:undefined;
      const status=statusOf(n,digest,phase);
      if(status==='stale'&&!deleted){
        stale.push('#'+n.number);
        if(digest){selected.delete(n.id);check.checked=false;}
      }
      check.disabled=!!controller||!check.checked&&['stale','closed','applied'].includes(status);
      row.append(go,check,el('small','',!n.targets.length&&status!=='closed'?ui('待关联对象 · 编辑后可预览','Bind a target to preview'):labels[status]));
      if(n.paths?.length)row.append(el('small','',n.paths.join(' / ')));
      const act=action=>safe(async()=>{
        await call(action,{id:n.id});
        selected.delete(n.id);discard();form.replaceChildren();render();
      });
      if(deleted)row.append(button(ui('恢复','Restore'),act('restore')));
      else row.append(button(ui('编辑','Edit'),()=>edit(n)),button(ui('关闭意见','Resolve'),act('close')),button(ui('删除','Delete'),act('delete')));
      if(!deleted&&!check.disabled){
        const process=button(effectKey(n.property)?ui('核对参数','Review settings'):ui('交给 AI','Review with AI'),()=>{
          if(controller)return;
          discard();selected.clear();selected.add(n.id);render();review.click();
        },'noteProcess');
        row.append(process);
      }
      list.append(row);
    }
    bindingHint.hidden=!stale.length||!digest;
    bindingHint.textContent=ui('版本已变化，请编辑并重新确认对象和帧段：','Version changed. Edit to confirm targets and frames: ')+
      stale.slice(0,12).join('、')+(stale.length>12?' … ('+stale.length+')':'');
    bulk.hidden=deleted||!list.childElementCount;
    updateCount();
    if(!list.childElementCount)list.append(el('small','',ui('这里还没有批注','No notes here yet')));
    paint();
  }
  new MutationObserver(()=>{if(!form.children.length)related(new Set());}).observe(form,{childList:true});
  let relocate;
  function edit(n={}){
    relocate=undefined;
    const revision=data.revision;
    let box=n.box;
    pause();
    const state=read(),view=preview(),at=n.from??view?.frame??state.frame;
    const source=display(),doc=view?{manifest:view.manifest,values:view.values}:state.current;
    const bound=view?.sample??state.bound;
    const text=el('textarea');text.value=n.message??'';text.maxLength=4000;
    text.placeholder=text.ariaLabel=ui('输入修改意见','Enter feedback');
    const from=input(at,'number',0,bound.graph.duration-1,1);
    const end=input((n.to??at+1)-1,'number',0,bound.graph.duration-1,1);
    const limit=input(n.limit??false,'checkbox');
    const ids=n.targets??[];
    const graph=bound.graph;
    const resolve=()=>noteTargets(graph,n.box?noteBoxes(bound,at):[],studio.selection(),n);
    const {locked,candidates,pick}=resolve();
    const options=[...new Set([...ids,...candidates])];
    const label=id=>(graph.nodes.get(id)?.name??ui('目标缺失','Missing'))+' · '+id+
      (locked(id)?ui('（不可编辑）',' (unavailable)'):'');
    const target=dropdown([['',ui('仅位置','Location only')],...options.map(id=>[id,label(id)])],ids[0]??pick);
    for(const option of target.options)if(option.value)option.disabled=locked(option.value);
    if(ids.length>1){target.add(new Option(ui('全部所选','Entire selection')+' ('+ids.length+')','*'));target.value='*';}
    target.onchange=()=>related(new Set(target.value==='*'?ids:[target.value]));
    target.onchange();
    const prop=input(n.property??'');prop.maxLength=160;
    const exact=dropdown([['',ui('文字意见 · 调用模型','Text · Model')]],'');
    const percent=input(100,'number',0,300,'any');
    percent.required=true;
    const amount=field('noteAmount',ui('数值 0–300%','Value 0–300%'),percent);
    const mode=field('noteExact',ui('处理方式','Method'),exact);
    const updateMode=()=>{
      amount.hidden=!exact.value;
      amount.style.display=exact.value?'':'none';
      prop.disabled=text.disabled=!!exact.value;
    };
    const updateOptions=()=>{
      exact.length=1;
      const keys=new Set((graph.nodes.get(target.value)?.effects??[]).filter(f=>!f.disabled).map(f=>parameter(f)?.key));
      for(const spec of detailParameters)if(keys.has(spec.key))
        exact.add(new Option(ui('本地 · ','Local · ')+ui(...spec.label)+' '+spec.unit,spec.key));
      updateMode();
    };
    updateOptions();
    if(effectKey(n.property)&&/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(n.message)){
      exact.value=effectKey(n.property);
      percent.value=parseFloat(n.message);
      updateMode();
    }
    exact.onchange=updateMode;
    target.addEventListener('change',updateOptions);
    const event=dropdown([['',ui('无','None')],...(source.timing?.events??[]).map(e=>e.id)],n.event??'');
    if(n.event&&event.value!==n.event)event.add(new Option(n.event+' · '+ui('事件缺失','Missing event'),n.event,true,true));
    const submit=status=>safe(async()=>{
      if(read().generation!==state.generation||preview()!==view)throw Error(ui('草稿已变化，请重新标记','Draft changed. Mark again.'));
      if(!from.reportValidity()||!end.reportValidity())return;
      if(exact.value){
        if(!percent.reportValidity())return;
        const matches=graph.nodes.get(target.value).effects.filter(f=>!f.disabled&&parameter(f)?.key===exact.value);
        if(matches.length!==1)throw Error(ui('匹配多个效果，请先在检查器指定实例','Select one effect in inspector'));
        if(matches[0].detail?.keys.length)throw Error(ui('已有关键帧，请在检查器调整','Edit existing keys in inspector'));
      }else if(effectKey(prop.value.trim())&&/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(text.value))
        throw Error(ui('请明确选择本地参数，或改写为文字要求','Choose a local parameter or describe the change'));
      const baseline=await noteDigest(doc);
      if(n.id&&revision!==data.revision)throw Error(ui('批注已变化，请刷新后重新编辑','Notes changed. Refresh and edit again.'));
      const start=from.valueAsNumber;
      if(start>end.valueAsNumber)throw Error(ui('末帧不能早于起帧','End must follow start'));
      if(event.value&&eventAt(source,doc.values,event.value)===undefined)throw Error(ui('事件缺失，请重新选择','Select another event'));
      const chosen=target.value==='*'?ids:target.value?[target.value]:[];
      if(chosen.some(locked))throw Error(ui('目标已失效或受保护，请重新选择','Target unavailable or protected. Select again.'));
      if(read().generation!==state.generation||preview()!==view||edition()!==editionKey(state.choice))throw Error(ui('版本已切换，请重新标记','Version changed. Mark again.'));
      const note={composition:scene.id,edition:editionKey(state.choice),baseline,sourceVersion:state.version,...(view?{candidate:baseline}:{}),width:source.width,height:source.height,fps:source.fps,
        from:start,to:end.valueAsNumber+1,limit:limit.checked,box,targets:chosen,
        property:exact.value||prop.value.trim()||undefined,event:event.value||undefined,
        offset:event.value?start-eventAt(source,doc.values,event.value):undefined,message:exact.value?percent.value+'%':text.value.trim(),status};
      await call(n.id?'update':'create',{id:n.id,note});
      form.replaceChildren();
      if(anchor)close();
    });
    form.replaceChildren(text,field('noteStart',ui('起帧','Start'),from),field('noteEnd',ui('末帧','Last'),end),
      field('noteLimit',ui('限改此段','Limit to range'),limit),field('noteTarget',ui('对象','Target'),target),
      mode,amount,field('noteProperty',ui('属性','Property'),prop),field('noteEvent',ui('事件','Event'),event),
      button(ui('保存批注','Save note'),submit('open')),button(ui('草拟','Draft'),submit('draft')),
      button(ui('取消','Cancel'),()=>form.replaceChildren()));
    if(anchor){
      const more=el('details');
      more.append(el('summary','',ui('时间范围与更多设置','Timing and options')),...form.querySelectorAll('label'));
      text.after(more);
      const names=ids.map(id=>graph.nodes.get(id)?.name??id).join('、');
      text.before(el('strong','',names+' · '+(at/source.fps).toFixed(2)+' s'));
      form.lastChild.onclick=close;
      more.ontoggle=()=>{if(anchor)panel.style.top=Math.max(6,Math.min(anchor.top,innerHeight-panel.offsetHeight-10))+'px';};
    }
    if(n.id){
      const refreshTargets=items=>{
        const previous=target.value;
        for(const option of [...target.options])if(option.value&&option.value!=='*'&&!ids.includes(option.value))option.remove();
        for(const id of new Set(items)){
          if(ids.includes(id))continue;
          const option=new Option(label(id),id);
          option.disabled=locked(id);
          target.add(option);
        }
        target.value=[...target.options].some(o=>o.value===previous)?previous:'';
        target.onchange();updateOptions();
      };
      form.append(button(ui('重新点选或框选','Mark again'),()=>{
        notice.textContent=ui('在画面标记新位置，再确认对象和帧段','Mark a new location and confirm target and range');
        relocate=next=>{
          if(!form.contains(target))return false;
          box=next;
          const frame=view?.frame??read().frame;
          const length=end.valueAsNumber-from.valueAsNumber;
          from.value=frame;end.value=Math.min(bound.graph.duration-1,frame+Math.max(0,length||0));
          refreshTargets(noteTargets(graph,noteBoxes(bound,frame),studio.selection(),{box}).candidates);
          return true;
        };
      }),button(ui('列出当前选区','List selection'),()=>refreshTargets(studio.selection())));
    }
    if(n.box&&at!==(view?.frame??state.frame))form.append(button(ui('跳回标记帧并刷新对象','Return to marked frame'),safe(async()=>{
      await seek(at,at);
      if(!form.contains(target)||read().generation!==state.generation||preview()!==view)return;
      for(const id of resolve().candidates){
        if(options.includes(id))continue;
        options.push(id);
        const option=new Option(label(id),id);
        option.disabled=locked(id);
        target.add(option);
      }
    })));
    text.focus();
  }
  function cancel(){
    const old=gesture;gesture=null;
    if(old?.node.hasPointerCapture(old.id))old.node.releasePointerCapture(old.id);
    plane.querySelector('.noteDrag')?.remove();
    if(old)notice.textContent='';
  }
  function start(e){
    if(anchor||panel.hidden||gesture||occupied()||e.button!==0||e.target.closest('.notePin'))return;
    const track=e.target.closest('.ruler .track');
    if(track&&preview()||!track&&e.currentTarget!==plane)return;
    e.preventDefault();e.stopImmediatePropagation();pause();
    const node=track??plane,rect=node.getBoundingClientRect();
    const locate=e=>track?noteFrame(rect,+track.dataset.start,+track.dataset.end,e.clientX):pointAt(rect,display(),e.clientX,e.clientY);
    gesture={node,id:e.pointerId,track,locate,first:locate(e),x:e.clientX,y:e.clientY};
    node.setPointerCapture(e.pointerId);
  }
  function move(e){
    if(!gesture||gesture.id!==e.pointerId)return;
    const {track,first,locate}=gesture,last=locate(e);
    if(track){notice.textContent=Math.min(first,last)+'–'+Math.max(first,last)+'f';return;}
    const [x,y]=first,[a,b]=last;
    const box=[Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)];
    const drag=plane.querySelector('.noteDrag')??el('div','noteDrag');
    Object.assign(drag.style,{left:100*box[0]/display().width+'%',top:100*box[1]/display().height+'%',width:100*box[2]/display().width+'%',height:100*box[3]/display().height+'%'});
    plane.append(drag);
    return box;
  }
  function finish(e){
    if(!gesture||gesture.id!==e.pointerId)return;
    const {track,first,locate}=gesture,last=locate(e),box=move(e);
    cancel();notice.textContent='';
    if(track)edit({from:Math.min(first,last),to:Math.max(first,last)+1,targets:studio.selection(),limit:first!==last});
    else{
      const apply=relocate;relocate=undefined;
      if(!anchor&&!apply?.(box))edit({box});
    }
  }
  for(const node of [plane,tree]){
    node.addEventListener('pointerdown',start,true);
    node.addEventListener('pointermove',move,true);
    node.addEventListener('pointerup',finish,true);
    for(const name of ['lostpointercapture','pointercancel'])node.addEventListener(name,cancel,true);
  }
  function discard(){
    controller?.abort();
    if(candidate&&preview()===candidate.rendered&&!candidate.before)previewProposal(candidate.origin?.input??null,candidate.origin?.number);
    candidate=undefined;
    extras.replaceChildren();
  }
  function close(){
    anchor=undefined;panel.classList.remove('inlineNote');panel.style.left=panel.style.top='';
    schedule();relocate=undefined;form.replaceChildren();related(new Set());discard();cancel();panel.hidden=plane.hidden=true;tool.ariaPressed='false';paint();}
  async function open(){
    if(occupied())return;
    const point=anchor;
    deleted=false;filter.value='all';trash.ariaPressed='false';
    get('select').click();anchor=point;pause();quick.hidden=true;panel.hidden=plane.hidden=false;tool.ariaPressed='true';
    list.replaceChildren();
    loading=call('list');
    try{await loading;}finally{loading=undefined;}
  }
  tool.onclick=safe(()=>panel.hidden?open():close());
  get('select').addEventListener('click',close);get('hand').addEventListener('click',close);
  window.addEventListener('blur',cancel);
  window.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return;
    if(panel.contains(e.target)&&e.key!=='Escape'&&e.target.matches('input,textarea,select,button')){e.stopPropagation();return;}
    if(e.key==='Escape'&&!panel.hidden){
      e.stopImmediatePropagation();
      if(anchor)close();else if(gesture)cancel();else if(form.children.length)form.replaceChildren();else close();
    }else if(e.code==='KeyM'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&
      !e.composedPath()[0].matches?.('input,textarea,select,[contenteditable=true]')&&!document.querySelector('dialog[open]')){
      e.preventDefault();tool.click();
    }
  },true);
  const head=el('header');
  head.append(el('strong','',title),button(ui('上一条','Prev'),()=>step(-1)),button(ui('下一条','Next'),()=>step(1)),button('×',close));
  const trash=button(ui('已删除','Trash'),()=>{
    deleted=!deleted;selected.clear();discard();trash.ariaPressed=String(deleted);render();
  });
  panel.append(head,el('small','',ui('点选或框选画面，拖动标尺选时段。','Mark the image or drag across the ruler.')),
    filter,button(ui('从选区新建','Note on selection'),()=>edit({targets:studio.selection()})),
    trash,button(ui('刷新','Refresh'),safe(()=>call('list'))),
    notice,form,bindingHint,list,extras);
  const bulk=el('div','noteBulk');
  const selectionCount=el('span');
  function updateCount(){
    selectionCount.textContent=ui('已选 ','Selected ')+selected.size;
    review.disabled=!selected.size||!!controller;
    allNotes.disabled=!!controller||!list.querySelector('input:enabled');
    allNotes.textContent=!allNotes.disabled&&!list.querySelector('input:enabled:not(:checked)')
      ?ui('取消全选','Deselect all'):ui('全选可处理项','Select eligible');
  }
  const allNotes=button(ui('全选可处理项','Select eligible'),()=>{
    const rows=[...list.querySelectorAll('article')].filter(row=>!row.querySelector('input').disabled);
    const remove=rows.every(row=>selected.has(row.dataset.id));
    for(const row of rows)if(remove)selected.delete(row.dataset.id);else selected.add(row.dataset.id);
    discard();render();
  });
  const summarize=safe(async()=>{
    if(controller)return;
    discard();
    const origin=preview(),base=read();
    const state=origin?{...base,current:{manifest:origin.manifest,values:origin.values},bound:origin.sample,frame:origin.frame}:base;
    const baseline=await noteDigest(state.current),sequence=data.revision;
    const selection=origin?[]:studio.selection().slice();
    const rows=filtered().filter(n=>selected.has(n.id));
    if(!rows.length||rows.length!==selected.size)throw Error(ui('请重新选择当前画面的批注','Reselect notes in this composition'));
    const context={scene:origin?.source??scene,edition:editionKey(state.choice),values:state.current.values,baseline,graph:state.bound.graph,selection};
    const blocked=[];
    for(const n of rows){
      try{
        if(n.sourceVersion&&n.sourceVersion!==state.version)throw Error(ui('工程来源已变化','Source changed'));
        if(!n.targets.length)throw Error(ui('待关联对象，请指定目标','Bind a target'));
        if(statusOf(n,baseline)==='applied')throw Error(ui('已应用','Applied'));
        groupNotes([n],context);
      }catch(error){
        blocked.push('#'+n.number+' · '+error.message.replace(/^#\d+ · /,''));
        if(!n.deleted&&n.composition===scene.id&&n.edition===edition())
          extras.append(button(ui('改绑 #','Rebind #')+n.number,()=>edit(n)));
        extras.append(button(ui('排除 #','Exclude #')+n.number,()=>{selected.delete(n.id);discard();render();}));
      }
    }
    if(blocked.length)throw Error(blocked.join(' / '));
    const groups=groupNotes(rows,context);
    const attach=input(false,'checkbox'),summary=el('div','noteCards');
    const local=groups.every(localDetails);
    const api=aiService(read);
    const connection=local?null:modelPicker(api,error=>{notice.textContent=error.message??String(error);});
    attach.disabled=local;
    const frames=(from,to)=>from+1===to?ui('第 '+from+' 帧','Frame '+from):
      ui('第 '+from+'–'+(to-1)+' 帧','Frames '+from+'–'+(to-1));
    let copied;
    const output=()=>{
      const lines=[];
      summary.replaceChildren();
      for(const g of groups){
        const localGroup=localDetails(g),scope=g.scope;
        const seconds=Number(((scope.to-scope.from)/scene.fps).toFixed(3));
        for(const n of g.notes){
          const card=el('section','noteCard');
          const names=n.targets.map(id=>context.graph.nodes.get(id).name+' ('+id+')').join(', ');
          const info=[
            '#'+n.number+' · '+names+' ｜ '+n.message,
            ui('标记在','Marked at ')+frames(n.from,n.to),
            (n.limit?ui('仅限','Only '):ui('允许修改当前镜头 · ','Allowed shot · '))+frames(scope.from,scope.to)+
              ' · '+seconds+ui(' 秒',' s'),
            localGroup?ui('本地预览 · 不调用模型','Local preview · No model'):
              ui('调用模型 · ','Model · ')+(attach.checked?frames(g.frame,g.frame+1)+ui('（同帧只附一次）',' (once)'):ui('未附画面','No image'))
          ];
          if(n.property)info.push(ui('属性 · ','Property · ')+n.property);
          lines.push(info.join('\n'));
          for(const [i,line] of info.entries())card.append(el(i?'small':'strong','',line));
          const original=rows.find(r=>r.id===n.id);
          card.append(button(ui('定位','Locate'),()=>studio.seek(n.from)),
            button(ui('改绑或修改范围','Edit target or range'),()=>{discard();edit(original);}));
          summary.append(card);
        }
        const details=el('details');
        details.append(el('summary','',ui('技术详情','Technical details')),el('pre','',notePrompt(g)));
        summary.append(details);
      }
      copied=lines.join('\n\n');
    };
    attach.onchange=output;output();
    const copy=button(ui('复制所选摘要','Copy selection'),safe(()=>navigator.clipboard.writeText(copied)));
    const send=button(local?ui('本地预览','Local preview'):ui('发送并预览','Send and preview'),safe(async()=>{
      if(controller||pending||occupied()||preview()!==origin)return;
      if(read().conflict||state.version!==read().version||sequence!==data.revision||!origin&&JSON.stringify(selection)!==JSON.stringify(studio.selection())||state.generation!==read().generation)throw Error(ui('请重新核对','Review again'));
      controller=new AbortController();
      const {signal}=controller;
      const session=crypto.randomUUID();
      const stop=button(ui('取消','Cancel'),discard);
      const designs=el('div','aiDesigns');
      api.questionHost=designs;
      const reviewDesign=({images,detail},question)=>{
        if(signal.aborted||question.aborted||panel.hidden)return null;
        const {node,answer}=designMessage({images,detail},AbortSignal.any([signal,question]));
        designs.append(node);
        node.scrollIntoView({block:'nearest'});
        return answer;
      };
      extras.replaceChildren(stop,designs);render();
      try{
        const options=await connection?.optionsForAgent();
        signal.throwIfAborted();
        const model=connection?.value;
        const result=await reviewGroups(groups,state,attach.checked,body=>
          api({...body,model,session,...options},signal,undefined,undefined,reviewDesign));
        signal.throwIfAborted();
        if(sequence!==data.revision||state.generation!==read().generation||read().conflict)throw Error(ui('草稿已变化','Draft changed'));
        if(preview()!==origin)throw Error(ui('预览已切换，请重新整理','Preview changed. Review again.'));
        const current=candidate={state,origin,...result};
        previewProposal(result.next);
        current.rendered=preview();
        const apply=button(origin?ui('保留为新候选','Keep as new candidate'):ui('整批应用','Apply all'),safe(async()=>{
          const rendered=current.rendered;
          const fresh=()=>candidate===current&&!current.before&&preview()===rendered&&state.generation===read().generation&&
            !read().conflict&&!occupied()&&state.version===read().version;
          if(pending||!fresh()||sequence!==data.revision)throw Error(ui('请重新预览','Preview again'));
          if(origin){
            const valid=()=>fresh()&&sequence===data.revision;
            await revisePreview(origin.input,result.next,valid,result.results.map(item=>item.group));
            candidate=undefined;extras.replaceChildren();selected.clear();render();
            return;
          }
          const hits=collisions(result.next);
          if(hits.length&&!confirm(ui('确认覆盖手调属性？','Overwrite manual edits?')+' '+hits.length))return;
          const target=proposed(result.next);
          const links=associations(result.results,baseline,await noteDigest(result.next),await noteDigest(target));
          if(hits.length||!local)await request('/ai',{action:'checkpoint',protect:true,version:state.version,revision:state.revision,
            id:scene.id,doc:state.master,manual:state.manual});
          if(!fresh())throw Error(ui('请重新预览','Preview again'));
          await call('associate',{links});
          if(!fresh())throw Error(ui('请重新预览','Preview again'));
          discard();change(result.next,'ai');selected.clear();render();
        }));
        const incomplete=result.results.some(({diff})=>diff.some(d=>!d.complete||!d.changes.length));
        apply.disabled=incomplete;
        const compare=button(ui('查看试改前','Before trial'),safe(()=>{
          if(candidate!==current||preview()!==current.rendered||state.generation!==read().generation||sequence!==data.revision)
            throw Error(ui('请重新预览','Preview again'));
          if(current.before)previewProposal(result.next);
          else previewProposal(origin?.input??null,origin?.number);
          current.before=!current.before;
          current.rendered=preview();
          compare.textContent=current.before?ui('查看试改后','After trial'):ui('查看试改前','Before trial');
          apply.disabled=incomplete||current.before;
        }));
        extras.replaceChildren(designs,compare,button(ui('放弃预览','Discard preview'),()=>{discard();render();}),apply);
        for(const {group,diff,compare} of result.results){
          const block=el('div','versionPair');
          for(const image of compare??[]){const img=el('img');img.src=image.src;img.alt=image.frame+'f';block.append(img);}
          extras.append(button(ui('定位 ','Go to ')+group.frame+'f',()=>studio.seek(group.frame)),block,el('pre','',diff.map(d=>'#'+d.number+' · '+(d.complete?d.changes.map(c=>c.layer+' '+c.path.join('.')+' · '+frames(c.from,c.to)).join(', '):ui('未全部落实','Incomplete'))).join('\n')));
        }
      }catch(err){if(!signal.aborted){discard();throw err;}}
      finally{controller=undefined;render();}
    }));
    extras.replaceChildren(summary,...connection?[field('model',ui('模型','Model'),connection)]:[],field('attachFrame',ui('附加各组首帧','Include group frames'),attach),copy,send);
    extras.scrollIntoView({block:'nearest'});
  });
  const review=button(ui('核对所选','Review selection'),summarize);
  bulk.append(allNotes,selectionCount,review);
  panel.insertBefore(bulk,extras);
  let last,lastPreview;
  function tick(){
    if(panel.hidden)return;
    const state=read();
    const view=preview();
    if(generation!==state.generation||lastPreview!==view){
      if(generation!==state.generation||candidate&&view!==candidate.rendered){
        if(candidate||controller)discard();
        selected.clear();
      }
      generation=state.generation;lastPreview=view;
      const subject=candidate&&view===candidate.rendered?candidate.state.current:
        view?{manifest:view.manifest,values:view.values}:state.current;
      noteDigest(subject).then(key=>{
        if(read().generation===state.generation&&preview()===view){digest=key;render();}
      });
    }
    const key=[preview()?.frame??state.frame,state.generation,edition(),!!preview()].join('/');
    if(key!==last||ruler()!==previous){last=key;previous=ruler();paint();}
    requestAnimationFrame(tick);
  }
  let previous;
  new MutationObserver(()=>{if(!panel.hidden)tick();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
  new MutationObserver(()=>{
    if(panel.hidden&&(data.items.length||pins.childElementCount))paint();
  }).observe(hits,{childList:true});
  loading=call('list').catch(()=>{}).finally(()=>{loading=undefined;});
  return {close,open};
}
