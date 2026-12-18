import {aiConversation} from './ai-conversation.mjs';
import {referencePicker,referenceScope} from './assistant-references.mjs';
import {assistantPanel} from './assistant-panel.mjs';
import {assistantIdeas} from './assistant-ideas.mjs';
import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {formatModel} from '../../../src/models.mjs';
import {properties,scopeFor,protection,assertFresh} from '../guard.mjs';
import {lengthOf,shotAt} from '../insert.mjs';
import {button,dropdown,el,field,input} from './forms.mjs';

export function aiService(read) {
  return async (payload,signal,onEvent)=>{
    const {version,revision}=read();
    const res=await fetch('/ai',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...payload,version,revision,live:!!onEvent}),signal});
    if(!res.ok)throw Error(await res.text());
    if(!res.headers.get('content-type')?.includes('application/x-ndjson'))return res.json();
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let partial='';
    for(;;){
      const {done,value}=await reader.read();
      if(done)throw Error(ui('任务连接中断，请重试','Task disconnected. Retry.'));
      const lines=(partial+value).split('\n');partial=lines.pop();
      for(const line of lines){
        const event=JSON.parse(line);
        if(event.error)throw Error(event.error);
        if('result' in event)return event.result;
        onEvent?.(event);
      }
    }
  };
}

const modelKey='vidbricks.ai.model';
export const chosenModel=()=>sessionStorage.getItem(modelKey)??'';
export function modelPicker(api,warn) {
  const select=dropdown([['',ui('Pi 默认模型','Default Pi model')]]);
  select.id=document.getElementById('aiModel')?'editionModel':'aiModel';
  const previous=chosenModel();
  if(previous){select.add(new Option(previous,previous));select.value=previous;}
  select.onchange=()=>sessionStorage.setItem(modelKey,select.value);
  void api({action:'models'}).then(({selected,models,thinking})=>{
    const initial=select.value;
    select.replaceChildren(new Option(ui('默认','Default')+(selected?' · '+selected.id:''),''));
    for (const model of models)select.add(new Option(formatModel(model),model.provider+'/'+model.id));
    if(initial&&[...select.options].some(o=>o.value===initial))select.value=initial;
    select.models={models,selected,thinking};
    select.dispatchEvent(new Event('modelsready'));
    if(!models.length)warn(ui('未发现可用模型，请在 Pi 中配置。手动编辑仍可使用。','Configure a model in Pi. Manual editing is available.'));
  }).catch(warn);
  return select;
}
const stringify=v=>typeof v==='string'?v:JSON.stringify(v)??'—';
export function comparison(parts) {
  const box=el('div','comparisons');
  for(const {src,frame,name} of parts??[]) {
    const figure=el('figure');
    const image=el('img');image.alt=name??ui('帧预览','Frame preview');image.src=src;
    const label=name??(box.childElementCount?ui('提议','Proposal'):ui('当前草稿','Draft'));
    figure.append(image,el('figcaption','',label+' · '+frame+ui(' 帧',' f')));
    box.append(figure);
  }
  return box;
}
export function protectTools({scene,read,ids,commit,changed,warn}) {
  const box=el('details','protectTools');
  const summary=el('summary','',ui('高级 · 锁定指定属性','Advanced · Lock properties'));
  box.append(summary);
  const row=el('div','protectList');box.append(row);
  if(!ids.length)row.append(el('small','',ui('先在画布或时间轴选中图层','Select layers in the canvas or timeline first.')));
  else for(const [key,label] of Object.entries(properties)) {
    const locks=ids.filter(id=>read().bound.graph.nodes.get(id)?.protect?.includes(key));
    const check=input(locks.length===ids.length,'checkbox');
    check.indeterminate=!!locks.length&&locks.length<ids.length;
    check.dataset.lock=key;
    const wrapper=el('label');
    wrapper.append(check,ui(label,key));row.append(wrapper);
    check.onchange=()=>{
      try {
        commit(protection(scene,read().draft,ids,[key],check.checked));
        changed();
      } catch(error){check.checked=!check.checked;warn(error);}
    };
  }
  return box;
}

const fieldNames={x:'水平位置',y:'垂直位置',scale:'缩放',text:'文字',color:'颜色',asset:'素材',
  opacity:'透明度 / 音量',shift:'时移',in:'入点',out:'出点',parent:'分组',order:'层级',keys:'关键帧',name:'名称',
  props:'属性',typography:'排版',animation:'动画',enter:'入场',exit:'退场',hidden:'隐藏',exists:'图层',timing:'时序'};
function conflictText(c){
  const name=c.manualPath.map(k=>ui(fieldNames[k]??k,k)).join(' / ');
  const short=v=>stringify(v).slice(0,70);
  return c.name+' · '+name+' · '+c.from+'–'+(c.to-1)+ui(' 帧',' f')+'\n'+
    (c.path[0]==='exists'?ui('图层将被替换或删除','Layer replacement or deletion'):
      short(c.before)+' → '+short(c.value));
}

export function mountAssistant(ctx) {
  const {get,read,scene,studio,commit,change,occupied,pause,previewProposal,collisions}=ctx;
  const api=aiService(read),panel=assistantPanel(ctx),tokens=new Map();
  const compareBar=el('div','aiCompare');
  compareBar.hidden=true;get('studio').append(compareBar);
  const sessions=new Map();
  let steps=[],accepted=[],promptText='',refresh,edition,lastApply;
  // Associate accepted turns with the same immutable documents as Undo/Redo.
  // Manual edits inherit context, but never become the target of Undo AI.
  let log=new WeakMap(),lastDoc=read().master;
  function rememberTurns(){
    lastDoc=read().master;
    log.set(lastDoc,{accepted,lastApply});
  }
  function clear(){
    steps=[];compareBar.hidden=true;previewProposal(null);
  }
  get('assistant').onclick=()=>{
    if(occupied())return;
    if(panel.visible()){panel.close();return;}
    pause();
    const {main,footer,warn,safe,lifetime,close}=panel.open();
    const activeEdition=JSON.stringify(read().choice);
    if(edition!==activeEdition){
      clear();tokens.clear();accepted=[];lastApply=null;promptText='';edition=activeEdition;log=new WeakMap();rememberTurns();
    }
    const left=el('div','aiForm'),right=el('div','aiResult');
    const thread=el('section','aiThread'),conflict=el('section','aiConflict');
    conflict.setAttribute('role','alert');
    main.append(left,right);main.after(conflict);
    let selected=[...studio.selection()],explicitScope=!!steps.length,controller,locks;
    let generation=read().generation,revision=read().revision,frame=read().frame;
    const latest=()=>steps.at(-1);
    const fresh=()=>{
      if(!latest())return false;
      try{assertFresh(latest(),read());return true;}catch{return false;}
    };
    const previous=latest();
    const mode=dropdown([['refine',ui('精修草稿','Refine draft')],['rebuild',ui('重构画面','Rebuild')],['generate',ui('Agent 创作 · VidBricks Skill','Agent · VidBricks Skill')],['restore',ui('恢复快照','Restore snapshot')]],previous?.action??(selected.length||Object.keys(read().choice).length?'refine':'generate'));
    mode.id='aiMode';
    if(Object.keys(read().choice).length)for(const option of mode.options)
      if(['generate','restore'].includes(option.value)){option.disabled=true;option.textContent+=ui('（切回母版）',' (master only)');}
    const model=modelPicker(api,warn);
    const scope=dropdown([['selection',ui('选中图层','Selection')],['shot',ui('当前镜头','Current shot')],
      ['range',ui('时间区间','Frame range')],['all',ui('整个合成','Whole composition')]],previous?.baseScope?.kind??(selected.length?'selection':'all'));
    const controls=el('div','scopeControls');
    const keep=input(true,'checkbox'),keepRow=el('label','keepIdentity');
    keep.id='keepIdentity';keepRow.append(keep,ui('保留商品、价格和品牌','Keep products, prices and brands'));
    const snapshots=dropdown([]);snapshots.id='snapshots';
    const span=el('div','twoFields'),summary=el('small','scopeSummary');
    const duration=lengthOf(scene),from=input(read().frame,'number',0,duration-1),to=input(Math.min(read().frame+3*scene.fps,duration),'number',1,duration);
    if(previous?.baseScope?.kind==='range'){from.value=previous.baseScope.from;to.value=previous.baseScope.to;}
    const shotKey=()=>{
      const {from,to}=shotAt(scene,read().draft,read().frame);
      return from+'-'+to;
    };
    let shot;
    const mismatch=previous?.baseScope?.kind==='selection'&&!sameSelection(previous.baseScope.ids)
      ||previous?.baseScope?.kind==='shot'&&previous.shot!==shotKey();
    function sameSelection(ids){return ids.length===selected.length&&ids.every((v,i)=>v===selected[i]);}
    if(mismatch)clear();
    span.append(field('from',ui('入点（帧）','In frame'),from),field('to',ui('出点（不含）','End, exclusive'),to));
    const baseScope=()=>({kind:scope.value,ids:scope.value==='selection'?selected:[],from:from.valueAsNumber,to:to.valueAsNumber});
    const prompt=el('textarea');prompt.maxLength=8000;prompt.id='aiPrompt';prompt.value=promptText;
    const refs=referencePicker(ctx,prompt,tokens,()=>describe());
    const inputScope=references=>{
      const newTarget=references.some(r=>r.type!=='asset');
      const base=!newTarget&&fresh()&&latest().scope||baseScope();
      return referenceScope(base,references,ctx);
    };
    function describe(){
      shot=scope.value==='shot'?shotKey():undefined;
      span.hidden=scope.value!=='range';summary.title='';
      try{
        const options=inputScope(refs.refs());
        if(options.kind==='selection'&&!options.ids.length){
          summary.textContent=ui('在画布或时间轴选层，也可以用 @ 引用','Select layers or type @ to reference them');
          return;
        }
        const {ids,from,to}=scopeFor(scene,read().draft,options,read().frame);
        const names=ids.map(id=>read().bound.graph.nodes.get(id)?.name);
        const prefix=options.targets||options.kind!==scope.value||options.ids?.length&&!sameSelection(options.ids)?
          ui('引用范围 · ','References · '):'';
        summary.textContent=prefix+ids.length+ui(' 层',' layers')+' · '+from+'–'+(to-1)+ui(' 帧',' f')+' · '+names.slice(0,4).join(' / ')+(names.length>4?' …':'');
        summary.title=names.join(' / ');
      }catch(err){summary.textContent=err.message;}
    }
    function writePrompt(value){
      promptText=value;
      if(prompt.value!==value){prompt.value=value;prompt.dispatchEvent(new Event('input'));}
      describe();
    }
    prompt.oninput=()=>{promptText=prompt.value;};
    const ideas=assistantIdeas({api,read,model,scene,lifetime,append:text=>{
      const next=[prompt.value,text].filter(Boolean).join('\n');
      if(next.length>prompt.maxLength){warn(ui('创作要求最多 8000 字','Maximum brief length is 8,000 characters'));return;}
      writePrompt(next);prompt.focus();
    }});
    const conversation=()=>[...accepted,...steps.filter(s=>s.turn).map(s=>s.turn)].slice(-8);
    function togglePreview(on){
      if(on)assertFresh(latest(),read());
      previewProposal(on?latest().result.next:null);
      for(const button of compareBar.children)button.setAttribute('aria-pressed',String(button.id===(on?'aiAfter':'aiBefore')));
    }
    const before=button(ui('草稿','Draft'),safe(()=>togglePreview(false)));
    const after=button(ui('AI 预览','AI preview'),safe(()=>togglePreview(true)));
    before.id='aiBefore';after.id='aiAfter';compareBar.replaceChildren(before,after);
    lifetime.addEventListener('abort',()=>{
      controller?.abort();previewProposal(null);compareBar.hidden=true;refresh=undefined;
    });
    const accept=button(ui('应用到草稿','Apply to draft'),safe(()=>{
      if(occupied()||controller)return;
      const current=latest();
      assertFresh(current,read());
      if(!current.result.next)return;
      const hits=collisions(current.result.next);
      if(hits.length&&!confirm(ui('确认覆盖以下手调内容？','Overwrite these manual edits?')+'\n\n'+hits.map(conflictText).join('\n\n')))return;
      const history=conversation();
      togglePreview(false);
      change(current.result.next,'ai');
      clear();warn('');
      if(!current.turn){
        accepted=[];lastApply=null;rememberTurns();
        if(current.action==='generate'){
          studio.clear();
          const first=current.result.next.manifest.compositions.find(c=>c.id===scene.id)?.shots?.[0];
          void studio.seek(first?Math.min(Math.floor(first.to/2),Math.round(scene.fps*.75)):0);
        }
        promptText='';close();return;
      }
      if(current.scope?.kind==='selection'&&!sameSelection(current.scope.ids)){
        scope.value='selection';ctx.select(current.scope.ids);
      }
      accepted=history.map(t=>({...t,status:'accepted'}));
      lastApply=read().generation!==current.generation?{master:read().master}:null;rememberTurns();
      render();main.scrollTop=0;prompt.focus();
    }),'primary');
    accept.id='aiAccept';
    function back(){
      if(controller||occupied())return;
      if(steps.length){
        const last=steps.pop();
        writePrompt(last.turn?.prompt??prompt.value);
      }else if(lastApply?.master===read().master&&ctx.canUndo()){
        ctx.undo();writePrompt('');
      }else throw Error(ui('没有可撤回的 AI 修改','No AI edit to undo'));
      warn('');render();prompt.focus();
    }
    const discard=button(ui('放弃方案','Discard'),safe(async()=>{
      const last=latest();
      clear();warn('');
      if(!prompt.value&&last?.turn)writePrompt(last.turn.prompt);
      render();main.scrollTop=0;if(creation.enabled())await creation.open();
    }));
    discard.id='aiDiscard';
    if(!sessions.has(edition))sessions.set(edition,{});
    const chat=aiConversation({api,id:scene.id,store:sessions.get(edition),model,prompt,footer,lifetime,warn,
      change:()=>{
        accepted=[];lastApply=null;log=new WeakMap();rememberTurns();clear();tokens.clear();warn('');return true;
      },
      reuse:(text,switched)=>{
        writePrompt(text);
        if(switched){render();void creation.open().catch(warn);}
        prompt.focus();
      }
    });
    const run=button('',safe(async()=>{
      if(controller){controller.abort();return;}
      if(occupied())return;
      pause();
      await chat.loaded;
      if(lifetime.aborted||controller||chat.busy())return;
      if(mode.value!=='restore'&&chat.hasVideo()&&!Object.keys(read().choice).length&&
        /^(?:请|帮我)?(?:继续生成|继续制作|恢复生成|查看成片|继续上次生成)(?:(?:这个|该|上次的)?(?:视频|影片|成片))?[。！!？?]?$|^(?:resume|continue)(?: generating)?(?: (?:the |this )?video)?$/i.test(prompt.value.trim())){
        if(!creation.enabled()){mode.value='generate';clear();setup(false);}
        await creation.resume();
        if(latest()?.result.next)writePrompt('');
        return;
      }
      if(creation.enabled())return creation.start();
      const base=read(),restore=mode.value==='restore';
      const text=prompt.value.trim();
      if(!restore&&/^(撤回上一步|撤销上一步|撤回上轮|undo)$/i.test(text))return back();
      if(restore&&!snapshots.value)throw Error(ui('请先选择快照','Select a snapshot'));
      if(!restore&&!text)throw Error(ui('请填写创作要求','Enter a brief first'));
      if(steps.length&&!fresh()){clear();render();}
      const references=restore?[]:refs.valid();
      const doc=latest()?.result.next??base.current;
      const params={action:mode.value,prompt:prompt.value,model:model.value,preserve:keep.checked,snapshot:snapshots.value,
        id:scene.id,frame:base.frame,doc,references,...chat.params(),conversation:chat.context(conversation())};
      if(!restore){
        params.scope=inputScope(references);
        scopeFor(doc.manifest.compositions.find(s=>s.id===scene.id),doc.values,params.scope,base.frame);
      }
      ideas.cancel();refs.hide();main.inert=true;
      mode.disabled=prompt.disabled=model.disabled=accept.disabled=discard.disabled=true;
      controller=new AbortController();
      run.textContent=ui('停止','Stop');warn(ui('正在读取草稿并试渲染…','Reading draft and rendering…'));
      try{
        if(!restore){warn('');chat.begin(ui('正在读取草稿','Reading draft'));}
        let result=await api(params,controller.signal,restore?undefined:chat.report);
        if(!restore)result=await chat.follow(result,params,controller.signal);
        if(result.updatedBrief)params.prompt=result.updatedBrief;
        controller.signal.throwIfAborted();
        assertFresh(base,read());
        warn('');
        if(!result.next&&latest()?.turn){
          warn([...(result.conflicts??[]),...(result.outside??[])].join(' / ')||ui('未生成修改，保留上一版','Previous preview retained'));
          return;
        }
        ready(base,result,params);
        if(result.updateError)warn(result.updateError);
      }catch(err){warn(controller.signal.aborted?ui('已停止，草稿未改动','Stopped. Draft unchanged.'):err);}
      finally{
        controller=undefined;main.inert=false;
        mode.disabled=prompt.disabled=model.disabled=discard.disabled=false;
        accept.disabled=!fresh();
        run.textContent=actionLabel();
        if(!restore)chat.end();
      }
    }),'primary');
    run.id='aiRequest';
    const creation=creationTools({ctx,tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,clear:()=>{clear();render();}});
    const actionLabel=()=>mode.value==='restore'?ui('预览快照','Preview snapshot'):
      mode.value==='generate'?ui('生成分镜','Plan shots'):fresh()&&latest()?.turn?ui('继续修改','Revise'):ui('生成提议','Preview change');
    function ready(base,result,params){
      if(lifetime.aborted)return;
      const turn=result.next&&!controls.hidden?{prompt:params.prompt,status:'preview',
        result:JSON.stringify(result.changes?.slice(0,12)??[]).slice(0,1800)}:undefined;
      if(!latest()?.turn)clear();
      const pinned=params?.scope?.kind==='shot'&&result.scope?
        {kind:'range',from:result.scope.from,to:result.scope.to,targets:params.scope.targets}:params?.scope;
      steps.push({action:mode.value,scope:pinned,baseScope:controls.hidden?undefined:baseScope(),shot,result,turn,
        generation:base.generation,version:base.version,revision:base.revision,choice:base.choice});
      if(steps.length>8)steps.shift();
      if(turn){
        writePrompt('');
        if(params.scope.kind==='range'&&(read().frame<params.scope.from||read().frame>=params.scope.to))
          void studio.seek(params.scope.from);
      }
      render();
      main.scrollTop=turn?0:right.offsetTop-main.offsetTop;
    }
    function renderThread(){
      const list=conversation();
      thread.hidden=controls.hidden||!list.length;
      thread.replaceChildren();
      if(thread.hidden)return;
      const bar=el('div','aiThreadBar');
      bar.append(el('strong','',ui('本次对话','Conversation')+' · '+list.length));
      const rollback=button(steps.length?ui('撤回上轮','Undo turn'):ui('撤回应用','Undo apply'),safe(back));
      rollback.id='aiBack';
      rollback.hidden=!steps.length&&lastApply?.master!==read().master;
      bar.append(rollback);
      thread.append(bar);
    }
    function render(){
      const current=latest(),result=current?.result;
      const live=!!result?.next&&fresh();
      compareBar.hidden=!live;conflict.hidden=true;conflict.replaceChildren();
      accept.hidden=!result?.next;accept.disabled=!live;discard.hidden=!result;
      run.classList.toggle('primary',!live);
      if(creation.enabled())creation.label();else run.textContent=actionLabel();
      right.replaceChildren();
      describe();renderThread();
      ideas.box.hidden=!!current?.turn||locks.hidden;
      if(!controls.hidden)prompt.placeholder=conversation().length?
        ui('继续描述，例如“再快一点，保留上一版的颜色”','Continue, e.g. “A little faster, keep the color.”'):
        ui('输入修改要求，键入 @ 引用图层、素材、组件或镜头','Describe an edit. Type @ to reference a layer, asset, component or shot.');
      try{
        togglePreview(live);
        if(live){
          const hits=collisions(result.next);
          if(hits.length){
            conflict.hidden=false;
            conflict.append(el('strong','',ui('将覆盖手调内容','Manual edits will change')+' · '+hits.length));
            for(const hit of hits)conflict.append(el('div','',conflictText(hit)));
          }
        }else if(result?.next)warn(ui('草稿已变化，请重新生成提议','Draft changed. Preview again.'));
      }catch(error){accept.disabled=true;compareBar.hidden=true;warn(error);}
      if(!result) {
        if(mode.value==='restore') {
          right.append(el('h3','',ui('恢复快照','Restore snapshot')),
            el('p','',ui('恢复创建时的工程结构和精修数据。采用后仍需保存，当前草稿将保留副本。','Restore the project structure and edits. A copy of your draft will be kept. Save after accepting.')));
          const list=el('div','turns');right.append(list);
          void api({action:'history'}).then(({snapshots:items})=>{
            snapshots.replaceChildren();
            if(!items.length)list.append(el('small','',ui('尚无快照','No snapshots yet')));
            for(const item of items) {
              const label=new Date(item.date).toLocaleString(document.documentElement.lang)+' · '+item.reason;
              snapshots.add(new Option(label,item.id));
              const show=button(label,()=>{snapshots.value=item.id;run.click();});
              show.title=label;list.append(show);
            }
          }).catch(warn);
          return;
        }
        if(creation.enabled()||conversation().length)return;
        if(mode.value==='rebuild')right.append(el('h3','',ui('重构前将保留快照','A snapshot will be kept')));
        return;
      }
      const {changes=[],outside=[],conflicts=[],affected=[],compare}=result;
      right.append(el('h3','',ui('本轮修改','This turn')+' · '+changes.length+ui(' 项',' edits')));
      if(compare)right.append(comparison(compare));
      if(result.snapshot)right.append(el('small','',ui('已留快照 · ','Snapshot kept · ')+new Date(result.snapshot.date).toLocaleString(document.documentElement.lang)));

      if(result.progress?.report?.sources?.length){
        right.append(el('p','aiSourceNotice',ui('包含可编辑的 TSX 组件。应用后可撤销，保存工程时写入独立源码目录。','Editable TSX components. Apply to the undoable draft, then save to write a separate source folder.')));
        for(const [file,text] of Object.entries(result.drawings??{})){
          const source=el('details','aiSource');
          source.append(el('summary','',file));
          source.ontoggle=()=>source.open?source.append(el('pre','',text)):source.querySelector('pre')?.remove();
          right.append(source);
        }
      }
      const summary=el('small','',ui('影响图层 ','Affected layers ')+affected.length+' · '+ui('范围外 ','Out of scope ')+outside.length+' · '+ui('冲突 ','Conflicts ')+conflicts.length);
      summary.title=affected.join(' / ');right.append(summary);
      for(const text of [...conflicts,...outside.map(id=>ui('范围外 · ','Out of scope · ')+id)])
        right.append(el('p','warning',text));
      for(const {label,before,after} of changes) {
        const item=el('article','difference');
        item.append(el('strong','',label),el('del','',stringify(before)),el('ins','',stringify(after)));
        right.append(item);
      }
    }
    function reset(){clear();warn('');render();}
    function targets(){
      const expanded=locks?.open;
      locks?.remove();
      locks=protectTools({scene,read,ids:selected,commit,changed:reset,warn});
      locks.open=!!expanded;
      locks.hidden=!selected.length||controls.hidden||scope.value!=='selection';
      left.append(locks);
      ideas.update(locks.hidden?[]:selected);
      if(latest()?.turn)ideas.box.hidden=true;
    }
    scope.onchange=()=>{explicitScope=true;targets();reset();};
    model.addEventListener('change',targets);
    for(const n of [from,to,keep])n.onchange=reset;
    controls.append(field('scope',ui('作用范围','Scope'),scope),span,summary,keepRow);
    snapshots.onchange=()=>{if(latest())reset();};
    const snapshotField=field('snapshot',ui('本地工程快照','Local snapshot'),snapshots);
    const modelField=field('model',ui('模型','Model'),model),briefField=field('prompt',ui('创作要求','Brief'),prompt);
    const settings=el('div','twoFields');
    settings.append(field('mode',ui('操作','Action'),mode),chat.level);
    settings.classList.add('aiSettings');
    const composer=el('div','chatComposer'),options=el('details','chatOptions');
    options.append(el('summary','',ui('视频设置与素材','Video settings and media')),creation.setup);
    const strip=el('div','chatSelectors');
    strip.append(modelField,chat.level);
    composer.append(refs.menu,briefField,creation.spec,strip);
    main.before(chat.box);
    left.prepend(settings,controls,snapshotField,thread,refs.bar,ideas.box,options);
    left.append(chat.history,chat.current);
    footer.prepend(composer);
    chat.info.remove();
    briefField.firstChild.remove();
    prompt.onkeydown=e=>{
      if(!e.defaultPrevented&&refs.menu.hidden&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat){e.preventDefault();run.click();}
    };
    creation.proceed.before(run,discard,accept);
    function setup(load=true){
      const restore=mode.value==='restore',rebuild=mode.value==='rebuild';
      controls.hidden=creation.enabled()||restore;refs.bar.hidden=controls.hidden;refs.hide();
      chat.box.hidden=chat.level.hidden=restore;chat.history.classList.toggle('snapshotMode',restore);chat.info.hidden=restore||!chat.info.textContent;
      keepRow.hidden=!rebuild;modelField.hidden=briefField.hidden=restore;snapshotField.hidden=!restore;
      creation.spec.hidden=!creation.enabled();composer.hidden=restore;options.hidden=!creation.enabled();
      creation.setup.hidden=!creation.enabled();creation.proceed.hidden=true;
      if(creation.enabled())prompt.placeholder=ui('描述画面、动作和时长，输入 @ 引用素材','Describe the visuals, motion and duration. Type @ for media.');
      targets();render();
      if(load&&!latest())void creation.open().catch(warn);
    }
    let automaticMode=!previous&&!selected.length&&creation.enabled();
    mode.onchange=()=>{automaticMode=false;clear();warn('');setup();};
    refresh=()=>{
      const state=read();
      if(JSON.stringify(state.choice)!==edition){clear();close();return;}
      const ids=studio.selection(),changed=!sameSelection(ids);
      const edited=generation!==state.generation||revision!==state.revision;
      const moved=!controls.hidden&&frame!==state.frame&&scope.value==='shot'&&shotKey()!==shot;
      frame=state.frame;
      if(!changed&&!edited&&!moved)return;
      selected=[...ids];generation=state.generation;revision=state.revision;
      if(changed&&!explicitScope&&selected.length)scope.value='selection';
      if(changed&&selected.length&&automaticMode&&creation.enabled()&&!mode.disabled&&!latest()){
        automaticMode=false;
        mode.value='refine';
        setup();
      }
      if(edited){from.max=lengthOf(scene)-1;to.max=lengthOf(scene);}
      if(!controls.hidden){
        describe();
        if(changed||edited)targets();
      }
      if(!controls.hidden&&((changed&&scope.value==='selection')||moved&&!studio.playback().playing)){
        controller?.abort();
        if(latest()){reset();warn(ui('范围已变化，请重新生成提议','Scope changed. Preview again.'));}
      }else if(edited&&latest()){
        controller?.abort();render();
      }else if(edited)renderThread();
    };
    setup();refresh();
    if(mismatch)warn(ui('范围已变化，请重新生成提议','Scope changed. Preview again.'));
    prompt.focus({preventScroll:true});
  };
  return ()=>{
    const state=read();
    if(state.master!==lastDoc){
      if(log.has(state.master))({accepted,lastApply}=log.get(state.master));
      else {
        const saved=lastApply&&!state.dirty&&JSON.stringify(state.master)===JSON.stringify(lastDoc);
        lastApply=saved?{master:state.master}:null;
        rememberTurns();
      }
      lastDoc=state.master;
    }
    if(panel.visible())refresh?.();
  };
}
