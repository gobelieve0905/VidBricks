import {localDetails} from '../note-detail.mjs';
import {el,button,field,input,dropdown} from './forms.mjs';
import {ui} from '../../../src/language.mjs';
import {pointAt,noteFrame,noteDigest} from '../notes.mjs';
import {eventAt,groupNotes,notePrompt,reviewGroups,statusOf,associations} from '../note-review.mjs';
import {chosenModel} from './assistant.mjs';
import {editionKey} from '../editions.mjs';

export function mountNotes({get,scene,read,select,studio,request,pause,change,collisions,proposed,occupied,previewProposal,preview}){
  const tool=get('markNote'),plane=el('div','notePlane'),panel=el('aside','notePanel');
  panel.hidden=plane.hidden=true;
  get('bounds').append(plane);document.body.append(panel);
  const tree=get('agent-layers').shadowRoot;
  const form=el('div','noteForm'),list=el('div','noteList'),notice=el('output'),extras=el('div');
  const title=ui('本地批注','Local notes');
  panel.ariaLabel=title;
  let data={items:[],revision:0},current,gesture,pending=false,deleted=false;
  const display=()=>preview()?.source??scene;
  const edition=()=>editionKey(read().choice);
  const selected=new Set();
  let controller,candidate,digest,generation;
  const labels=ui({open:'待处理',draft:'草拟',running:'处理中',review:'待确认',closed:'已关闭',applied:'已应用',stale:'需要复核'},
    {open:'Open',draft:'Draft',running:'Processing',review:'Review',closed:'Closed',applied:'Applied',stale:'Check target'});
  const available=()=>data.items.filter(n=>n.composition===scene.id&&n.edition===edition()&&!!n.deleted===deleted);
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
    plane.querySelectorAll('.notePin').forEach(n=>n.remove());
    if(panel.hidden||deleted)return;
    const at=preview()?.frame??read().frame;
    for(const n of available()){
      if(track){
        const {start,end}=track.dataset;
        if(n.to>+start&&n.from<+end){
          const bar=el('span','noteSpan');bar.title='#'+n.number;
          bar.style.cssText='position:absolute;height:4px;bottom:0;pointer-events:none;background:#ffaf64;min-width:3px;left:'+
            100*(Math.max(n.from,+start)-start)/(end-start)+'%;width:'+100*(Math.min(n.to,+end)-Math.max(n.from,+start))/(end-start)+'%';
          track.append(bar);
        }
      }
      if(!n.box||n.width!==display().width||n.height!==display().height||at<n.from||at>=n.to)continue;
      const pin=button(String(n.number),()=>jump(n),'notePin');
      const [x,y,w,h]=n.box;
      Object.assign(pin.style,{left:100*x/n.width+'%',top:100*y/n.height+'%'});
      if(w||h)Object.assign(pin.style,{width:100*w/n.width+'%',height:100*h/n.height+'%',borderRadius:'3px'});
      pin.title=n.message;plane.append(pin);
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
    const rows=available(),i=rows.findIndex(n=>n.id===current);
    if(rows.length)jump(rows[(i<0?dir>0?0:rows.length-1:(i+rows.length+dir)%rows.length)]);
  }
  function render(){
    list.replaceChildren();
    for(const n of available()){
      const row=el('article'),go=button('#'+n.number+' · '+n.from+'–'+(n.to-1)+'f  '+n.message,()=>jump(n));
      row.dataset.id=n.id;go.ariaPressed=String(n.id===current);
      const check=input(selected.has(n.id),'checkbox');
      check.ariaLabel=ui('选择意见 ','Select note ')+n.number;
      check.onchange=()=>{if(check.checked)selected.add(n.id);else selected.delete(n.id);discard();};
      const phase=selected.has(n.id)?candidate?'review':controller?'running':undefined:undefined;
      const status=statusOf(n,digest,phase);
      check.disabled=!!controller||['stale','closed','applied'].includes(status);
      row.append(go,check,el('small','',labels[status]));
      if(n.paths?.length)row.append(el('small','',n.paths.join(' / ')));
      const act=action=>safe(async()=>{await call(action,{id:n.id});form.replaceChildren();});
      if(deleted)row.append(button(ui('恢复','Restore'),act('restore')));
      else row.append(button(ui('编辑','Edit'),()=>edit(n)),button(ui('关闭意见','Resolve'),act('close')),button(ui('删除','Delete'),act('delete')));
      list.append(row);
    }
    paint();
  }
  function edit(n={},candidates=[]){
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
    const options=[...new Set([...ids,...candidates])];
    const target=dropdown([['',ui('仅位置','Location only')],...options.map(id=>[id,bound.graph.nodes.get(id)?.name??id])],ids[0]??'');
    if(ids.length>1){target.add(new Option(ui('全部所选','Entire selection'),'*'));target.value='*';}
    const prop=input(n.property??'');prop.maxLength=160;
    const event=dropdown([['',ui('无','None')],...(source.timing?.events??[]).map(e=>e.id)],n.event??'');
    const submit=status=>safe(async()=>{
      if(read().generation!==state.generation||preview()!==view)throw Error(ui('草稿已变化，请重新标记','Draft changed. Mark again.'));
      if(!from.reportValidity()||!end.reportValidity())return;
      const baseline=await noteDigest(doc);
      const start=from.valueAsNumber;
      const note={composition:scene.id,edition:editionKey(state.choice),baseline,sourceVersion:state.version,...(view?{candidate:baseline}:{}),width:source.width,height:source.height,fps:source.fps,
        from:start,to:end.valueAsNumber+1,limit:limit.checked,box:n.box,targets:target.value==='*'?ids:target.value?[target.value]:[],
        property:prop.value.trim()||undefined,event:event.value||undefined,
        offset:event.value?start-eventAt(source,doc.values,event.value):undefined,message:text.value.trim(),status};
      await call(n.id?'update':'create',{id:n.id,note});
      form.replaceChildren();
    });
    form.replaceChildren(text,field('noteStart',ui('起帧','Start'),from),field('noteEnd',ui('末帧','Last'),end),
      field('noteLimit',ui('限改此段','Limit to range'),limit),field('noteTarget',ui('对象','Target'),target),
      field('noteProperty',ui('属性','Property'),prop),field('noteEvent',ui('事件','Event'),event),
      button(ui('保存批注','Save note'),submit('open')),button(ui('草拟','Draft'),submit('draft')),
      button(ui('取消','Cancel'),()=>form.replaceChildren()));
    text.focus();
  }
  function cancel(){
    const old=gesture;gesture=null;
    if(old?.node.hasPointerCapture(old.id))old.node.releasePointerCapture(old.id);
    plane.querySelector('.noteDrag')?.remove();
    if(old)notice.textContent='';
  }
  function start(e){
    if(panel.hidden||gesture||occupied()||e.button!==0||e.target.closest('.notePin'))return;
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
      const ids=[...get('hits').querySelectorAll('[data-hit]:not(.outline)')].filter(node=>{
        const r=node.getBoundingClientRect(),p=plane.getBoundingClientRect();
        return r.right>=p.left+box[0]*p.width/display().width&&r.left<=p.left+(box[0]+box[2])*p.width/display().width&&
          r.bottom>=p.top+box[1]*p.height/display().height&&r.top<=p.top+(box[1]+box[3])*p.height/display().height;
      }).map(node=>node.dataset.hit).reverse();
      edit({box},preview()?preview().sample.graph.all.filter(n=>!n.removed).map(n=>n.id):ids);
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
    if(candidate)previewProposal(null);
    candidate=undefined;
    extras.replaceChildren();
  }
  function close(){discard();cancel();panel.hidden=plane.hidden=true;tool.ariaPressed='false';paint();}
  async function open(){
    if(occupied())return;
    get('select').click();pause();panel.hidden=plane.hidden=false;tool.ariaPressed='true';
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
      if(gesture)cancel();else if(form.children.length)form.replaceChildren();else close();
    }else if(e.code==='KeyM'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&
      !e.composedPath()[0].matches?.('input,textarea,select,[contenteditable=true]')&&!document.querySelector('dialog[open]')){
      e.preventDefault();tool.click();
    }
  },true);
  const head=el('header');
  head.append(el('strong','',title),button(ui('上一条','Prev'),()=>step(-1)),button(ui('下一条','Next'),()=>step(1)),button('×',close));
  panel.append(head,el('small','',ui('点选或框选画面，拖动标尺选时段。','Mark the image or drag across the ruler.')),
    button(ui('从选区新建','Note on selection'),()=>edit({targets:studio.selection()})),
    button(ui('已删除','Trash'),()=>{deleted=!deleted;render();}),button(ui('刷新','Refresh'),safe(()=>call('list'))),
    notice,form,list,extras);
  const summarize=safe(async()=>{
    if(controller)return;
    discard();
    const state=read(),baseline=await noteDigest(state.current),sequence=data.revision;
    if(preview())throw Error(ui('请先采用或退出当前预览','Accept or close the preview first'));
    const selection=studio.selection().slice();
    if(available().some(n=>selected.has(n.id)&&n.sourceVersion&&n.sourceVersion!==state.version))
      throw Error(ui('工程来源已变化，请先编辑批注并重新核对','Project source changed. Review the note first.'));
    const groups=groupNotes(available().filter(n=>selected.has(n.id)&&!n.deleted&&statusOf(n,baseline)!=='applied'),{scene,edition:editionKey(state.choice),
      values:state.current.values,baseline,graph:state.bound.graph,selection});
    const attach=input(false,'checkbox'),summary=el('pre');
    const local=groups.every(localDetails);
    attach.disabled=local;
    const output=()=>summary.textContent=groups.map((g,i)=>'#'+(i+1)+' · ['+g.scope.from+', '+g.scope.to+') · '+
      g.scope.targets.join(', ')+'\n'+notePrompt(g)).join('\n')+'\n'+ui('附加帧 ','Attached frames ')+
      (attach.checked?[...new Set(groups.filter(g=>!localDetails(g)).map(g=>g.frame))].join(', '):ui('无','None'));
    attach.onchange=output;output();
    const copy=button(ui('复制所选摘要','Copy selection'),safe(()=>navigator.clipboard.writeText(summary.textContent)));
    const send=button(local?ui('本地预览','Local preview'):ui('发送并预览','Send and preview'),safe(async()=>{
      if(controller||pending||occupied()||preview())return;
      if(sequence!==data.revision||JSON.stringify(selection)!==JSON.stringify(studio.selection())||state.generation!==read().generation)throw Error(ui('请重新核对','Review again'));
      controller=new AbortController();
      const {signal}=controller;
      const model=chosenModel();
      const stop=button(ui('取消','Cancel'),discard);
      extras.replaceChildren(stop);render();
      try{
        const result=await reviewGroups(groups,state,attach.checked,body=>request('/ai',{...body,model},signal));
        signal.throwIfAborted();
        if(sequence!==data.revision||state.generation!==read().generation||read().conflict)throw Error(ui('草稿已变化','Draft changed'));
        const current=candidate={state,...result};
        previewProposal(result.next);
        const apply=button(ui('整批应用','Apply all'),safe(async()=>{
          const fresh=()=>candidate===current&&state.generation===read().generation&&!read().conflict&&!occupied()&&state.version===read().version;
          if(pending||!fresh()||sequence!==data.revision)throw Error(ui('请重新预览','Preview again'));
          const hits=collisions(result.next);
          if(hits.length&&!confirm(ui('确认覆盖手调属性？','Overwrite manual edits?')+' '+hits.length))return;
          const target=proposed(result.next);
          const links=associations(result.results,baseline,await noteDigest(result.next),await noteDigest(target));
          if(hits.length)await request('/ai',{action:'checkpoint',protect:true,version:state.version,revision:state.revision,
            id:scene.id,doc:state.master,manual:state.manual});
          if(!fresh())throw Error(ui('请重新预览','Preview again'));
          await call('associate',{links});
          if(!fresh())throw Error(ui('请重新预览','Preview again'));
          discard();change(result.next,'ai');selected.clear();render();
        }));
        extras.replaceChildren(button(ui('放弃预览','Discard preview'),()=>{discard();render();}),apply);
        for(const {group,diff,compare} of result.results){
          const block=el('div','versionPair');
          for(const image of compare??[]){const img=el('img');img.src=image.src;img.alt=image.frame+'f';block.append(img);}
          extras.append(button(ui('定位 ','Go to ')+group.frame+'f',()=>studio.seek(group.frame)),block,el('pre','',diff.map(d=>'#'+d.number+' · '+(d.complete?d.changes.map(c=>c.layer+' '+c.path.join('.')).join(', '):ui('未全部落实','Incomplete'))).join('\n')));
        }
      }catch(err){discard();if(!signal.aborted)throw err;}
      finally{controller=undefined;render();}
    }));
    extras.replaceChildren(summary,field('attachFrame',ui('附加各组首帧','Include group frames'),attach),copy,send);
    extras.scrollIntoView({block:'nearest'});
  });
  panel.insertBefore(button(ui('核对所选','Review selection'),summarize),extras);
  let last;
  function tick(){
    if(panel.hidden)return;
    const state=read();
    if(generation!==state.generation){
      generation=state.generation;
      if(candidate||controller)discard();
      noteDigest(state.current).then(key=>{if(read().generation===state.generation){digest=key;render();}});
    }
    const key=[preview()?.frame??state.frame,state.generation,edition(),!!preview()].join('/');
    if(key!==last||ruler()!==previous){last=key;previous=ruler();paint();}
    requestAnimationFrame(tick);
  }
  let previous;
  new MutationObserver(()=>{if(!panel.hidden)tick();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
  return {close,open};
}
