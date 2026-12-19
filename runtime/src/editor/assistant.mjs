import {aiMessage,scopeMessage} from './ai-message.mjs';
import {propertyChanges} from '../manual-edits.mjs';
import {taskIdeas,briefRows,reviewBrief} from './assistant-ideas.mjs';
import {versionPanel,historyDialog} from './version-panel.mjs';
import {creationSteps} from './creation-steps.mjs';
import {requestScope} from '../creation-impact.mjs';
import {lengthOf} from '../insert.mjs';
import {icon,decorate} from './icons.mjs';
import {intent,shotScope,chatTitle} from './intent.mjs';
import {aiConversation} from './ai-conversation.mjs';
import {referencePicker,referenceScope} from './assistant-references.mjs';
import {assistantPanel} from './assistant-panel.mjs';
import {chatQueue} from './chat-queue.mjs';
import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {formatModel} from '../../../src/models.mjs';
import {properties,scopeFor,protection,assertFresh} from '../guard.mjs';
import {button,dropdown,el,field,input} from './forms.mjs';

// The tab key survives a reload. Only the local editor service owns the
// request, progress events and result. Reconnecting never sends a new prompt.
async function draftKey(state){
  if(!state.dirty)return '';
  const bytes=new TextEncoder().encode(JSON.stringify(state.current));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
}
export function aiService(read,viewer) {
  async function watch(job,signal,onEvent,resuming=false){
    let after=0,disconnectedAt;
    const poll=command=>fetch('/ai-job',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job,after,command}),signal:AbortSignal.timeout(10000)});
    const stop=()=>{void poll('stop').catch(()=>{});};
    signal?.addEventListener('abort',stop,{once:true});
    try{
      if(signal?.aborted)stop();
      for(;;){
        signal?.throwIfAborted();
        let result;
        try{
          const response=await poll();
          if(response.status===410)throw new RangeError(await response.text());
          if(!response.ok)throw Error(await response.text());
          result=await response.json();
          disconnectedAt=undefined;
        }catch(error){
          disconnectedAt??=Date.now();
          if(error instanceof RangeError||Date.now()-disconnectedAt>180000)throw error;
          onEvent({phase:'reconnecting'});
          await new Promise(resolve=>setTimeout(resolve,1000));
          continue;
        }
        signal?.throwIfAborted();
        if(resuming){
          onEvent({phase:ui('已重新连接原任务','Reconnected to the original task')});
          resuming=false;
        }
        for(const item of result.events)onEvent(item.event);
        after=result.cursor;
        if(result.terminal){
          void poll('release').catch(()=>{});
          if(result.terminal.error)throw Error(result.terminal.error);
          return result.terminal.result;
        }
        await new Promise(resolve=>setTimeout(resolve,350));
      }
    }finally{signal?.removeEventListener('abort',stop);}
  }
  return async (payload,signal,onEvent,reconnect)=>{
    const state=read(),{version,revision}=state;
    if(reconnect){
      const result=await watch(reconnect.job,signal,onEvent,true);
      if(version!==reconnect.version||revision!==reconnect.revision||await draftKey(state)!==reconnect.draftKey)
        throw Error(ui('工程已变化，未加载旧任务的结果。','Project changed. Previous result not loaded.'));
      return result;
    }
    const ticket=viewer&&onEvent?{viewer,draftKey:await draftKey(state)}:{};
    const res=await fetch('/ai',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...payload,...ticket,version,revision,live:!!onEvent,detached:!!onEvent}),signal});
    if(!res.ok)throw Error(await res.text());
    if(!res.headers.get('content-type')?.includes('application/x-ndjson')){
      const data=await res.json();
      return onEvent&&data.job?watch(data.job,signal,onEvent):data;
    }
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
export function modelPicker(api,warn,compact=false) {
  const select=dropdown([['',ui('Pi 默认模型','Default Pi model')]]);
  select.id=document.getElementById('aiModel')?'editionModel':'aiModel';
  const previous=chosenModel();
  if(previous){select.add(new Option(previous,previous));select.value=previous;}
  select.onchange=()=>sessionStorage.setItem(modelKey,select.value);
  select.reloadModels=()=>api({action:'models'}).then(({selected,models,thinking,status,source})=>{
    const initial=select.value;
    select.replaceChildren(new Option(ui('默认','Default')+(selected?' · '+selected.id:''),''));
    for (const model of models){
      const unique=compact&&!models.some(m=>m!==model&&m.id===model.id);
      const option=new Option(unique?model.id:formatModel(model),model.provider+'/'+model.id);
      option.title=formatModel(model);select.add(option);
    }
    if(initial&&[...select.options].some(o=>o.value===initial))select.value=initial;
    select.models={models,selected,thinking,status:status??(models.length?'ready':'empty'),source};
    select.dispatchEvent(new Event('modelsready'));
    if(!models.length&&!compact)warn(ui('未发现可用模型，请在 Pi 中配置。手动编辑仍可使用。','Configure a model in Pi. Manual editing is available.'));
  }).catch(error=>{
    select.models={models:[],status:/not logged in|未登录|login required/i.test(error.message)?'login':'failed'};
    select.dispatchEvent(new Event('modelsready'));
    if(!compact)warn(error);
  });
  void select.reloadModels();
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
export function protectTools({scene,read,ids,commit,warn,box}) {
  box.classList.add('protectTools');
  const row=el('div','protectList');
  row.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px';
  box.append(row);
  for(const [key,label] of Object.entries(properties)) {
    const locks=ids.filter(id=>read().bound.graph.nodes.get(id)?.protect?.includes(key));
    const check=input(locks.length===ids.length,'checkbox');
    check.indeterminate=!!locks.length&&locks.length<ids.length;
    check.dataset.lock=key;
    const wrapper=el('label');
    wrapper.append(check,ui(label,key));row.append(wrapper);
    check.onchange=()=>{
      try {
        commit(protection(scene,read().draft,ids,[key],check.checked));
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
  const {get,read,scene,studio,change,occupied,pause,previewProposal,collisions}=ctx;
  const storageKey='vidbricks.ai.viewer.'+scene.id;
  const previousViewer=sessionStorage.getItem(storageKey);
  const viewer=previousViewer||crypto.randomUUID();
  sessionStorage.setItem(storageKey,viewer);
  const api=aiService(read,viewer),panel=assistantPanel(ctx,()=>running());
  const openHistory=historyDialog(ctx,api,assertFresh);
  const pages=new Map(),sessions=new Map();
  let current,edition;
  const running=()=>current?.busy()||[...pages.values()].some(page=>page.busy());
  const jump=new URL(location.href).searchParams.get('chat');
  let initial=/^(legacy|[a-f0-9-]{36})$/.test(jump)?jump:undefined;
  function switchChat(key){
    if(!key||key===current?.id())return;
    const prior=current;
    if(prior){
      prior.hide();
      if(prior.id()&&!prior.store.deleted&&prior.retain())pages.set(prior.id(),prior);
      else prior.dispose();
    }
    const existing=pages.get(key);
    pages.delete(key);
    if(existing){
      current=existing;
      existing.show();
    }else openChat({id:key,thinking:prior?.store.thinking,collapsed:prior?.store.collapsed});
    sessions.set(edition,current.store);
  }
  get('assistant').onclick=()=>{
    if(occupied())return;
    if(panel.visible()){panel.close();return;}
    edition=JSON.stringify(read().choice);
    pages.clear();
    openChat(sessions.get(edition)??{id:initial});
    initial=undefined;
    sessions.set(edition,current.store);
  };
  async function reconnect(){
    if(previousViewer){
      let pending;
      for(let attempt=0;attempt<3;attempt++){
        try{
          const res=await fetch('/ai-job',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({command:'pending',viewer,id:scene.id}),signal:AbortSignal.timeout(3000)});
          if(res.status===410)break; // Earlier editor services have no discovery endpoint.
          if(!res.ok)throw Error(await res.text());
          pending=(await res.json()).pending;
          if(!Array.isArray(pending))throw Error(ui('无法恢复任务','Cannot recover tasks'));
          break;
        }catch(err){
          if(attempt>=2)throw err;
          await new Promise(resolve=>setTimeout(resolve,350));
        }
      }
      for(const ticket of pending??[]){
        if(!panel.visible()){
          initial=ticket.session;get('assistant').click();
        }else switchChat(ticket.session);
        if(current?.id()===ticket.session&&!current.busy())current.reconnect(ticket);
      }
    }
    if(initial&&!panel.visible())get('assistant').click();
  }
  function openChat(store){
    const tokens=store.tokens??=new Map();

    const compareBar=el('div','aiCompare');
    compareBar.hidden=true;get('studio').append(compareBar);
    let steps=store.steps??[],accepted=store.accepted??[],refresh,lastApply=store.lastApply;
    let versions=store.versions??[],versionNumber=store.versionNumber??0;
    // Associate accepted turns with the same immutable documents as Undo/Redo.
    // Manual edits inherit context, but never become the target of Undo AI.
    let log=new WeakMap(),lastDoc=read().master;
    function rememberTurns(){
      lastDoc=read().master;
      log.set(lastDoc,{accepted,lastApply});
    }
    function clear(){
      steps=[];versions=[];compareBar.hidden=true;if(visible())previewProposal(null);
    }
    pause();
    const {page,attach,main,footer,warn,safe,lifetime,close,dispose}=panel.open();
    const visible=()=>page.isConnected&&!lifetime.aborted;
    const left=el('div','aiForm'),right=el('div','aiResult');
    const thread=el('section','aiThread'),conflict=el('section','aiConflict');
    const card=el('section','aiVersions');
    conflict.setAttribute('role','alert');
    main.append(left,right);main.after(conflict);
    let selected=[...studio.selection()],explicitScope=false,controller;
    let generation=read().generation,revision=read().revision;
    const latest=()=>steps.at(-1);
    const fresh=()=>{
      if(!latest())return false;
      try{assertFresh(latest(),read());return true;}catch{return false;}
    };
    const previous=latest();
    const mode=dropdown([['refine',ui('精修草稿','Refine draft')],['rebuild',ui('重构画面','Rebuild')],['generate',ui('制作视频','Create video')],['consult',ui('只提建议','Ask only')],['restore',ui('恢复快照','Restore snapshot')]],previous?.action??(selected.length||Object.keys(read().choice).length?'refine':'generate'));
    mode.id='aiMode';
    if(Object.keys(read().choice).length)for(const option of mode.options)
      if(['generate','restore'].includes(option.value)){option.disabled=true;option.textContent+=ui('（切回母版）',' (master only)');}
    const model=modelPicker(api,warn,true);
    const snapshots=dropdown([]);snapshots.id='snapshots';
    const editing=()=>!creation.enabled()&&mode.value!=='restore';
    function sameSelection(ids){return ids.length===selected.length&&ids.every((v,i)=>v===selected[i]);}
    const baseScope=()=>{
      const ids=explicitScope?[]:[...selected];
      if(store.range)return {kind:'range',...store.range,...(ids.length?{targets:ids}:{})};
      return ids.length?{kind:'selection',ids}:{kind:'all',ids:[]};
    };
    const prompt=el('textarea');prompt.maxLength=8000;prompt.id='aiPrompt';prompt.value=store.text??'';
    const refs=referencePicker(ctx,prompt,tokens,()=>drawChips());
    let draftSelection=false;
    prompt.addEventListener('referencerange',e=>{
      store.range=e.detail;draftSelection=true;drawChips();prompt.focus();
    });
    prompt.addEventListener('input',()=>{
      if(!prompt.value.trim())draftSelection=false;
      else if(mode.disabled&&selected.length&&!explicitScope)draftSelection=true;
    });
    const inputScope=references=>{
      const newTarget=store.range||explicitScope||references.some(r=>r.type!=='asset')||draftSelection;
      const base=!newTarget&&fresh()&&latest().scope||baseScope();
      return referenceScope(base,references,ctx);
    };
    const chips=el('div','aiChips'),ideas=el('div','taskIdeas');
    const task=el('details','taskScope');
    const taskTitle=el('summary'),taskBody=el('small');
    const clauses=el('div','briefRows');
    task.append(taskTitle,taskBody,clauses);
    const kinds={edit:ui('准备修改','Change'),keep:ui('保持不变','Preserve'),confirm:ui('需要确认','Confirm')};
    function showClauses(){
      clauses.replaceChildren();
      if(!task.open)return;
      const text=prompt.value,rows=briefRows(text);
      if(rows.length<2)return;
      for(const row of rows){
        const line=el('div');
        const change=button('#'+row.number+' · '+kinds[row.kind]+' · '+row.value,()=>{
          prompt.focus();prompt.setSelectionRange(row.start,row.end);
        });
        change.title=ui('在输入框中修改对象或范围','Edit target or range in the brief');
        const remove=button(ui('撤回','Remove'),()=>{
          if(text!==prompt.value)return;
          writePrompt(text.slice(0,row.start)+text.slice(row.end+1));
          prompt.focus();
        });
        line.append(change,remove);clauses.append(line);
      }
    }
    function describeTask(){
      const text=prompt.value.trim();
      const state=read(),ids=explicitScope?[]:selected;
      task.hidden=!text;showClauses();
      if(!text)return;

      let scope=ids.map(id=>state.bound.graph.nodes.get(id)?.name??id).join(', ')||ui('当前合成','Composition');
      if(task.open){
        try{
          const impact=requestScope(scene,{prompt:text,selection:ids,frame:state.frame},state.current.values);
          if(impact.kind==='rule')scope=ui('长期规则 · 检查后续关卡与锁定副本','Rule · check subsequent levels and locked copies');
          if(impact.kind==='operation')scope=ui('仅本次操作 · ','Single operation · ')+impact.event;
        }catch(error){scope=error.message;}
      }
      if(store.range)scope+=ui(' · 所选时段',' · Selected range');
      taskBody.textContent=ui('发送前可移除上方引用，修改将先预览。','Remove references before sending. Preview edits before applying.');
      taskTitle.textContent=ui('上下文 · ','Context · ')+scope;
      taskTitle.title=scope;
    }
    task.ontoggle=describeTask;
    let filled,ideaContext;
    const ideaShot=()=> (scene.shots??[]).findIndex(s=>s.from<=read().frame&&s.to>read().frame)+1;
    let shownShot=ideaShot();
    function drawIdeas(){
      describeTask();
      ideas.replaceChildren();
      ideas.hidden=!!(prompt.value.trim()||latest()||busy()||chat.recorded()||mode.value==='restore'||creation.question.active());
      if(ideas.hidden)return;
      const state=read();
      const rows=explicitScope?[]:selected.map(id=>state.bound.graph.nodes.get(id)).filter(Boolean);
      const shot=shownShot=ideaShot();
      const suggestions=taskIdeas(rows,{master:!Object.keys(state.choice).length,files:creation.required().length,shot});
      const more=el('details');
      more.append(el('summary','',ui('更多操作','More actions')));
      suggestions.forEach(([title,text],i)=>{
        const choice=button(title,()=>{
          if(prompt.value.trim()||busy())return;
          filled=text;writePrompt(text);prompt.focus();
        });
        choice.title=text;
        (i<4?ideas:more).append(choice);
      });
      if(suggestions.length>4)ideas.append(more);
    }
    prompt.addEventListener('input',()=>{
      if(prompt.value!==filled)filled=undefined;
      drawIdeas();
    });
    function drawChips(){
      const contextKey=JSON.stringify([explicitScope,selected,creation.required()]);
      if(contextKey!==ideaContext&&filled&&prompt.value===filled){
        filled=undefined;
        writePrompt('');
      }
      ideaContext=contextKey;
      chips.replaceChildren();
      const add=(label,fn)=>{
        const chip=button(label+' ×',fn);
        chip.title=ui('移除 ','Remove ')+label;chips.append(chip);
      };
      if(!explicitScope&&selected.length&&mode.value!=='restore'&&!refs.refs().some(ref=>ref.type==='layer'||ref.type==='component')){
        const name=read().bound.graph.nodes.get(selected[0])?.name||ui('图层','Layer');
        add(name+(selected.length>1?' +'+(selected.length-1):''),()=>{
          explicitScope=true;drawChips();
        });
      }
      if(store.range){
        const {from,to}=store.range;
        add((from/scene.fps).toFixed(2)+'–'+(to/scene.fps).toFixed(2)+' s',()=>{
          delete store.range;draftSelection=true;drawChips();
        });
      }
      if(store.attachment)add(ui('附加帧 ','Frame ')+store.attachment.at,()=>{delete store.attachment;drawChips();});
      for(const ref of refs.refs())add(ref.name,()=>writePrompt(prompt.value.replaceAll(ref.token,'').trim()));
      const required=creation.required();
      if(required.length){
        const names=new Map(ctx.updateLibrary.files().map(f=>[f.path,f.name]));
        for(const path of required){
          add(ui('必用 · ','Required · ')+(names.get(path)||path.split('/').pop()),()=>creation.removeRequired(path));
          chips.lastChild.title+=' · '+path;
        }
      }
      if(mode.value==='restore')add(ui('恢复快照','Restore snapshot'),auto);
      chips.hidden=!chips.childElementCount;drawIdeas();
    }
    function writePrompt(value){
      if(prompt.value!==value){prompt.value=value;prompt.dispatchEvent(new Event('input'));}
      drawChips();
    }
    const conversation=()=>[...accepted,...steps.filter(s=>s.turn).map(s=>s.turn)].slice(-8);
    function togglePreview(on){
      if(!visible())return;
      if(on)assertFresh(latest(),read());
      previewProposal(on?latest().result.next:null);
      for(const button of compareBar.children)button.setAttribute('aria-pressed',String(button.id===(on?'aiAfter':'aiBefore')));
    }
    const before=button(ui('草稿','Draft'),safe(()=>togglePreview(false)));
    const after=button(ui('AI 预览','AI preview'),safe(()=>togglePreview(true)));
    before.id='aiBefore';after.id='aiAfter';compareBar.replaceChildren(before,after);
    lifetime.addEventListener('abort',()=>{
      Object.assign(store,{steps,versions,versionNumber,accepted,text:prompt.value,lastApply});
      controller?.abort();compareBar.remove();refresh=undefined;
      if(page.isConnected){previewProposal(null);pages.clear();}
    });
    const accept=button(ui('应用到草稿','Apply to draft'),safe(async()=>{
      if(occupied()||controller||creation.busy())return;
      const current=latest();
      if(!current?.result.next||current.result.previewOnly)return;
      const prior=read();
      if(!current.result.candidate)assertFresh(current,prior);
      if(current.result.candidate){
        const {next,candidate,progress}=current.result;
        const bytes=new TextEncoder().encode(JSON.stringify(next));
        const resultDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
        const checked=await api({action:'verifyCreation',allowRebase:true,dirty:prior.dirty,id:scene.id,session:chat.session(),doc:prior.current,
          run:progress.run,candidate,resultDigest,intentRevision:progress.intent.revision},lifetime);
        if(!visible()||current!==latest()||occupied()||controller||creation.busy())return;
        assertFresh(prior,read());
        if(checked.refreshed){
          togglePreview(false);
          if(checked.savedBase)ctx.syncSavedBase(checked.savedBase);
          const {generation,version,revision,choice}=read();
          Object.assign(current,{result:checked,generation,version,revision,choice});
          render();
          warn(ui('已合并最新草稿并刷新预览，请核对后再次应用。','Preview refreshed with current edits. Review and apply again.'));
          return;
        }
        if(!checked.verified||read().conflict)throw Error(ui('草稿已变化，请重新预览','Draft changed. Refresh preview.'));
      }
      const hits=collisions(current.result.next);
      if(hits.length&&!confirm(ui('确认覆盖以下手调内容？','Overwrite these manual edits?')+'\n\n'+hits.map(conflictText).join('\n\n')))return;
      const changingSource=prior.current.manifest.art!==current.result.next.manifest.art;
      if(changingSource||['generate','restore','rebuild'].includes(current.action)||hits.length){
        await api({action:'checkpoint',protect:true,restoredFrom:current.result.restoredFrom,id:scene.id,doc:prior.master,manual:prior.manual},lifetime);
        if(!visible()||current!==latest()||occupied()||controller||creation.busy())return;
        assertFresh(prior,read());
      }
      const history=conversation();
      togglePreview(false);
      change(current.result.next,'ai',current.action==='restore'?current.result:undefined);
      clear();warn('');
      if(!current.turn){
        accepted=[];lastApply=null;rememberTurns();
        if(current.action==='generate'){
          studio.clear();
          const first=current.result.next.manifest.compositions.find(c=>c.id===scene.id)?.shots?.[0];
          void studio.seek(first?Math.min(Math.floor(first.to/2),Math.round(scene.fps*.75)):0);
        }
        if(!prompt.value.trim()&&![...pages.values()].some(p=>p.busy()))close();else render();return;
      }
      if(!draftSelection&&current.scope?.kind==='selection'&&!sameSelection(current.scope.ids)){
        ctx.select(current.scope.ids);
      }
      accepted=history.map(t=>({...t,status:'accepted'}));
      lastApply=read().generation!==current.generation?{master:read().master}:null;rememberTurns();
      render();main.scrollTop=0;prompt.focus();
    }),'primary');
    accept.id='aiAccept';
    function back(){
      if(controller||creation.busy()||occupied())return;
      if(steps.length){
        const last=steps.pop();
        if(latest())selectVersion(steps);
        writePrompt(last.turn?.prompt??last.result.progress?.prompt??'');
      }else if(lastApply?.master===read().master&&ctx.canUndo()){
        ctx.undo();writePrompt('');
      }else throw Error(ui('没有可撤回的 AI 修改','No AI edit to undo'));
      warn('');render();prompt.focus();
    }
    const discard=button(ui('放弃方案','Discard'),safe(async()=>{
      if(controller||creation.busy())return;
      const last=latest();
      clear();warn('');
      if(!prompt.value&&last?.turn)writePrompt(last.turn.prompt);
      render();main.scrollTop=0;if(creation.enabled())await creation.open();
    }));
    discard.id='aiDiscard';
    const chat=aiConversation({api,id:scene.id,store,switchChat,model,prompt,footer,lifetime,warn,
      confirmUpdate:text=>creation.confirmUpdate(text),clearDraft,onFinish:ok=>queue.finish(ok),restoreFiles:files=>creation.setFiles(files),
      drafts:()=>[...pages.values()].map(p=>p.draft()).filter(Boolean),
      change:()=>{
        accepted=[];lastApply=null;log=new WeakMap();rememberTurns();clear();tokens.clear();warn('');return true;
      },
      reuse:text=>{writePrompt(text);prompt.focus();}
    });
    function selectVersion(branch){
      if(controller||creation.busy())return;
      const step=branch.at(-1);
      assertFresh(step,read());
      steps=branch.slice();
      mode.value=step.action;
      if(step.result.progress?.settings)creation.applySettings(step.result.progress.settings);
      warn('');setup(false);prompt.focus();
    }
    const busy=()=>!!controller||creation.busy();
    function snapshot(){
      return {text:prompt.value,scope:baseScope(),explicitScope,frame:read().frame,attachment:store.attachment,...creation.selection()};
    }
    function clearDraft(){
      delete store.range;delete store.attachment;creation.setFiles([]);writePrompt('');
    }
    const run=button('',safe(async()=>{
      if(creation.busy())return creation.start();
      if(controller){controller.abort();return;}
      if(creation.question.active())return creation.question.reply();
      await sendTurn(snapshot());
    }),'primary');
    async function sendTurn(entry){
      if(occupied()||busy()||creation.question.active())return;
      const text=entry.text;
      pause();
      await chat.loaded;
      if(lifetime.aborted||controller||chat.busy())return;
      if(entry.scope.kind!=='range'&&mode.value!=='restore'&&chat.hasVideo()&&!Object.keys(read().choice).length&&
        /^(?:请|帮我)?(?:继续生成|继续制作|恢复生成|查看成片|继续上次生成)(?:(?:这个|该|上次的)?(?:视频|影片|成片))?[。！!？?]?$|^(?:resume|continue)(?: generating)?(?: (?:the |this )?video)?$/i.test(text.trim())){
        if(latest()?.result.progress?.run&&fresh()){
          entry.handled=true;if(!entry.preserve)writePrompt('');togglePreview(true);return;
        }
        if(!creation.enabled()){mode.value='generate';clear();setup(false);}
        await creation.resume(entry);
        return;
      }
      if(!text.trim()&&mode.value!=='restore')throw Error(ui('请填写创作要求','Enter a brief first'));
      if(automaticMode&&mode.value!=='restore'){
        let action=intent(text,{master:!Object.keys(read().choice).length,selected:entry.scope.kind==='selection'&&!!entry.scope.ids.length,
          video:latest()?.action==='generate'||!latest()&&chat.hasVideo(),preview:!!steps.length,empty:!scene.objects?.length});
        if(entry.scope.kind==='range'){
          if(action==='generate')action='refine';
          if(refs.refs().some(ref=>ref.type==='shot'))throw Error(ui('请移除时段或镜头引用，保留一个时间范围','Keep one time range or shot reference'));
        }
        if(entry.scope.kind!=='range'&&!entry.scope.ids?.length&&!Object.keys(read().choice).length&&['refine','rebuild'].includes(action)&&scene.objects?.length){
          const kind=requestScope(scene,{prompt:text,frame:entry.frame,selection:entry.scope.ids},read().current.values).kind;
          if(['operation','new','rule','structure','feedback'].includes(kind)||kind==='visual'&&(/第\s*\d+|\d+\s*帧/.test(text)||scene.trackIds?.length))action='generate';
        }
        if(action==='previous'||action==='undo'){
          entry.handled=true;
          if(steps.length>1&&action==='previous'){writePrompt('');return selectVersion(steps.slice(0,-1));}
          return back();
        }
        if(action!=='generate'&&entry.files.length){
          warn(ui('必用素材用于制作整片。请明确说“制作视频”，或移除必用标记。','Specify “create video” or remove required media.'));
          return;
        }
        if(action!==mode.value){
          if(action==='restore'){entry.handled=true;openHistory();return;}
          mode.value=action;setup(false);
        }
      }
      closeMenu();
      if(steps.length&&!fresh()){clear();render();}
      if(creation.enabled())return creation.start(false,entry);
      const base=read(),restore=mode.value==='restore';
      if(restore&&!snapshots.value)throw Error(ui('请先选择快照','Select a snapshot'));
      const references=restore?[]:refs.valid(text);
      const doc=latest()?.result.previewOnly?base.current:latest()?.result.next??base.current;
      const params={action:mode.value,prompt:text,model:model.value,preserve:true,snapshot:snapshots.value,
        id:scene.id,frame:entry.frame,doc,references,...chat.params(),attachment:entry.attachment,conversation:chat.context(conversation())};
      if(!restore){
        const target=doc.manifest.compositions.find(s=>s.id===scene.id);
        params.scope=entry.preserve||entry.scope.kind==='range'?referenceScope(entry.scope,references,ctx):inputScope(references);
        if(automaticMode&&entry.scope.kind!=='range'&&!entry.explicitScope&&!references.some(r=>r.type==='shot')){
          const range=shotScope(text,target.shots);
          if(range)params.scope={...range,targets:params.scope.kind==='selection'?params.scope.ids:params.scope.targets};
        }
        scopeFor(target,doc.values,params.scope,entry.frame);
      }
      return execute(entry,params,base);
    }
    async function execute(entry,params,base,ticket){
      const restore=params.action==='restore';
      const sentScope={baseScope:entry.scope};
      let completed=false;
      refs.hide();main.inert=true;
      mode.disabled=prompt.disabled=model.disabled=accept.disabled=discard.disabled=true;
      controller=new AbortController();
      run.textContent='■';run.ariaLabel=run.title=ui('停止','Stop');warn(ui('正在读取草稿并试渲染…','Reading draft and rendering…'));
      try{
        if(!restore){warn('');chat.begin(ui('正在读取草稿','Reading draft'),entry);}
        let result=await api(params,controller.signal,restore?undefined:chat.report,ticket);
        if(!restore)result=await chat.follow(result,params,controller.signal);
        if(result.updatedBrief)params.prompt=result.updatedBrief;
        controller.signal.throwIfAborted();
        assertFresh(base,read());
        warn('');
        if(result.answer){
          accepted.push({prompt:params.prompt,result:result.answer.slice(0,1800),status:'accepted'});
          completed=true;return;
        }
        if(!result.next&&latest()){
          warn([...(result.conflicts??[]).map(aiMessage),...(result.outside??[]).map(id=>scopeMessage(id,studio.sequences()))].join(' / ')||ui('未生成修改，保留上一版','Previous preview retained'));
          return;
        }
        ready(base,result,params,sentScope);completed=!!result.next;
        if(result.updateError)warn(result.updateError);
      }catch(err){warn(controller.signal.aborted?ui('已停止，草稿未改动','Stopped. Draft unchanged.'):err);}
      finally{
        controller=undefined;main.inert=false;
        mode.disabled=prompt.disabled=model.disabled=discard.disabled=false;
        accept.disabled=!fresh();
        sendLabel();
        if(!restore)chat.end(false,completed);
        drawChips();
      }
    }
    run.id='aiRequest';
    const creation=creationTools({ctx,tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,
      mediaChanged:drawChips,sourceRun:()=>latest()?.result.progress?.run,refreshPreview:render});
    function sendLabel(){
      run.ariaLabel=run.title=mode.value==='restore'?ui('预览快照','Preview snapshot'):ui('发送','Send');
      run.textContent='↑';
    }
    function ready(base,result,params,sentScope){
      if(lifetime.aborted)return;
      const turn=result.next&&editing()?{prompt:params.prompt,status:'preview',
        result:JSON.stringify(result.changes?.slice(0,12)??[]).slice(0,1800)}:undefined;
      if(latest()&&!fresh())clear();
      const pinned=params?.scope?.kind==='shot'&&result.scope?
        {kind:'range',from:result.scope.from,to:result.scope.to,targets:params.scope.targets}:params?.scope;
      const brief=params?.prompt??result.progress?.prompt??'';
      const rows=briefRows(brief);
      let assessment=[];
      if(result.next&&rows.length>1){
        try{assessment=reviewBrief(rows,propertyChanges(params?.doc??base.current,result.next,scene.id));}
        catch{assessment=reviewBrief(rows,[]);}
      }
      steps.push({brief,assessment,number:++versionNumber,action:mode.value,scope:pinned,...sentScope,result,turn,
        generation:base.generation,version:base.version,revision:base.revision,choice:base.choice});
      if(steps.length>8)steps.shift();
      if(result.next){
        versions.push(steps.slice());if(versions.length>8)versions.shift();
      }
      if(turn){
        if(visible()&&params.scope.kind==='range'&&(read().frame<params.scope.from||read().frame>=params.scope.to))
          void studio.seek(params.scope.from);
      }
      render();
      main.scrollTop=main.scrollHeight;
    }
    function renderThread(){
      const list=conversation();
      thread.hidden=!editing()||!list.length;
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
      accept.hidden=!result?.next||!!result.previewOnly;accept.disabled=(!live&&!result?.progress?.scoped)||!!result?.previewOnly;
      accept.textContent=!live&&result?.candidate?ui('重新核对预览','Refresh preview'):ui('应用到草稿','Apply to draft');discard.hidden=!result;
      if(!controller&&!creation.busy())sendLabel();
      right.replaceChildren();card.replaceChildren();card.hidden=!result?.next;
      drawChips();renderThread();
      if(editing())prompt.placeholder=conversation().length?
        ui('继续描述，例如“再快一点，保留上一版的颜色”','Continue, e.g. “A little faster, keep the color.”'):
        ui('输入修改要求，键入 @ 引用图层、素材、组件或镜头','Describe an edit. Type @ to reference a layer, asset, component or shot.');
      try{
        togglePreview(live);
        if(live){
          const hits=result.previewOnly?[]:collisions(result.next);
          if(hits.length){
            conflict.hidden=false;
            conflict.append(el('strong','',ui('将覆盖手调内容','Manual edits will change')+' · '+hits.length));
            for(const hit of hits)conflict.append(el('div','',conflictText(hit)));
          }
        }else if(result?.next)warn(ui('草稿已变化，请重新核对预览','Draft changed. Preview again.'));
      }catch(error){accept.disabled=true;compareBar.hidden=true;warn(error);}
      if(!result) {
        if(mode.value==='restore') {
          void versionPanel({api,read,snapshots,right,run,safe,signal:lifetime}).catch(warn);
          return;
        }
        if(creation.enabled()||conversation().length)return;
        if(mode.value==='rebuild')right.append(el('h3','',ui('重构前将保留快照','A snapshot will be kept')));
        return;
      }
      const {changes=[],outside=[],conflicts=[],affected=[],compare}=result;
      if(result.next){
        const composition=result.next.manifest.compositions.find(c=>c.id===scene.id);
        card.append(el('strong','',ui('预览 ','Preview ')+'V'+current.number+' · '+composition.width+' × '+composition.height+' · '+
          +(lengthOf(composition)/composition.fps).toFixed(2)+' s · '+composition.fps+' fps'));
        if(versions.length>1){
          const list=el('div','versionList');
          for(const branch of versions){
            const step=branch.at(-1),version=button('V'+step.number,safe(()=>selectVersion(branch)));
            version.ariaPressed=String(step===current);
            version.title=step.turn?.prompt||step.result.progress?.prompt||version.textContent;
            list.append(version);
          }
          card.append(list);
        }

      }
      if(result.previewOnly&&!result.conflict)right.append(el('p','',ui('独立方案，仅预览。原稿保持不变。','Independent preview. Your draft is unchanged.')));
      if(result.conflict){
        conflict.hidden=false;
        conflict.append(el('p','',result.conflict.reason));
        for(const option of result.conflict.options)conflict.append(button(option.label,()=>{
          togglePreview(false);
          writePrompt(option.prompt);
          prompt.focus();
        }));
      }
      if(result.progress?.report?.reuseNotice)right.append(el('p','warning',result.progress.report.reuseNotice));
      if(result.summary)right.append(el('p','',result.summary));
      if(result.visual&&!result.visual.changed)right.append(el('small','',ui('此抽检帧未见画面差异，请查看事件前后。','No difference at this frame. Check adjacent frames.')));
      const details=el('details','aiDiff');
      details.append(el('summary','',ui('查看修改','Changes')+' · '+changes.length));
      if(current.assessment?.length){
        const review=el('details','briefReview');
        review.append(el('summary','',ui('逐条核对','Review requirements')));
        const states={changed:ui('有变化，待核对','Changed · check'),conflict:ui('保留项冲突','Conflict'),
          unverified:ui('未核实落实情况','Unverified'),review:ui('需要确认','Confirm')};
        for(const row of current.assessment){
          review.append(el('p','', '#'+row.number+' · '+row.value+' · '+states[row.state]));
          for(const c of row.actual.slice(0,8))review.append(el('small','',c.layer+' · '+c.path.join('.')+' · '+c.from+'–'+(c.to-1)+'f'));
        }
        review.append(button(ui('修订要求并放弃旧预览','Revise and discard preview'),()=>{
          if(busy()||prompt.value.trim()&&prompt.value!==current.brief&&!confirm(ui('替换输入框中的要求？','Replace the current brief?')))return;
          reset();writePrompt(current.brief);task.open=true;prompt.focus();
        }));
        right.append(review);
      }
      const validation=result.progress?.report?.validation;
      if(validation){
        const status=validation.gameplay==='passed'?ui('已发生事件通过','Observed events passed'):ui('玩法未验证','Gameplay unverified');
        details.append(el('p','',ui('结构通过','Structure passed')+' · '+status+' · '+ui('视觉待审','Visual review needed')));
        for(const note of [...validation.missing,...validation.warnings])details.append(el('p','warning',note));
      }
      if(live&&result.progress?.agent&&result.progress.report?.frames?.length){
        right.append(creationSteps({scene:result.next.manifest.compositions.find(c=>c.id===scene.id),
          values:result.next.values,report:result.progress.report,studio,safe,show:()=>togglePreview(true),details,prompt}));
      }
      if(changes.length||validation)right.append(details);
      if(compare)(result.summary?details:right).append(comparison(compare));
      for(const pair of result.adjacent??[])details.append(comparison(pair));
      if(result.snapshot)right.append(el('small','',ui('已留快照 · ','Snapshot kept · ')+new Date(result.snapshot.date).toLocaleString(document.documentElement.lang)));

      if(result.progress?.report?.sources?.length){
        right.append(el('p','aiSourceNotice',ui('含可编辑 TSX 组件，保存时写入独立目录。','Editable TSX components are saved in a separate folder.')));
        for(const [file,text] of Object.entries(result.drawings??{})){
          const source=el('details','aiSource');
          source.append(el('summary','',file));
          source.ontoggle=()=>source.open?source.append(el('pre','',text)):source.querySelector('pre')?.remove();
          right.append(source);
        }
      }
      const summary=el('small','',ui('影响图层 ','Affected layers ')+affected.length+' · '+ui('范围外 ','Out of scope ')+outside.length+' · '+ui('冲突 ','Conflicts ')+conflicts.length);
      const rows=read().bound.graph.nodes;
      summary.title=affected.map(id=>rows.get(id)?.name).filter(Boolean).join(' / ');
      (result.summary?details:right).append(summary);
      for(const text of [...conflicts.map(aiMessage),...outside.map(id=>scopeMessage(id,studio.sequences()))])
        (result.summary?details:right).append(el('p','warning',text));
      for(const {label,before,after,frame} of changes) {
        const item=el('article','difference');
        item.append(el('strong','',label),el('del','',stringify(before)),el('ins','',stringify(after)));
        if(result.candidate&&Number.isInteger(frame)){
          for(const f of [frame-1,frame,frame+1].filter(f=>f>=0&&f<lengthOf(scene)))
            item.append(button(ui('第 ','Frame ')+f+ui(' 帧',''),safe(async()=>{
              assertFresh(current,read());await studio.seek(f);
            })));
        }
        details.append(item);
      }
    }
    function reset(){clear();warn('');render();}
    snapshots.onchange=()=>{if(latest())reset();};
    const snapshotField=field('snapshot',ui('本地工程快照','Local snapshot'),snapshots);
    const modelField=field('model',ui('模型','Model'),model),briefField=field('prompt',ui('创作要求','Brief'),prompt);
    let automaticMode=true;
    const composer=el('div','chatComposer'),options=el('div','chatOptions');
    const queue=chatQueue({store,prompt,lifetime,snapshot,clear:clearDraft,send:sendTurn,steer:chat.steer,busy,warn,
      waiting:creation.question.active});
    const more=button('＋',()=>{
      if(!options.hidden)return closeMenu();
      refs.hide();queue.close();tools.hidden=false;creation.media.hidden=true;
      options.hidden=false;more.ariaExpanded='true';
    });
    more.id='aiMore';more.ariaLabel=more.title=ui('添加附件','Add attachment');
    function closeMenu(){options.hidden=true;more.ariaExpanded='false';}
    closeMenu();
    document.addEventListener('pointerdown',e=>{
      if(!options.hidden&&!options.contains(e.target)&&!more.contains(e.target))closeMenu();
    },{signal:lifetime});
    prompt.addEventListener('focus',closeMenu);
    page.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented)return;
      if(!options.hidden){e.preventDefault();closeMenu();prompt.focus();}
      else if(creation.question.active()){e.preventDefault();creation.question.cancel();}
    });
    function auto(){
      automaticMode=true;
      mode.value=selected.length||Object.keys(read().choice).length?'refine':'generate';
      setup(false);closeMenu();prompt.focus();
    }
    const tools=el('div','aiQuick');
    const upload=button(ui('上传文件','Upload files'),()=>{closeMenu();creation.upload();});
    const library=button(ui('从素材库添加','Add from library'),()=>{
      tools.hidden=true;creation.media.hidden=false;creation.showFiles();creation.media.querySelector('input').focus();
    });
    const capture=button(ui('附加当前帧','Attach current frame'),()=>{store.attachment=ctx.captureFrame();closeMenu();drawChips();prompt.focus();});
    decorate(upload,'folder');decorate(library,'image');decorate(capture,'frame');
    tools.append(upload,library,capture);
    options.append(tools,creation.media);
    const strip=el('div','chatSelectors');
    strip.append(more,modelField,chat.level,queue.actions,run);
    const connection=el('details','piConnection'),status=el('summary');
    const retry=button(ui('检测 Pi','Check Pi'),async()=>{
      retry.disabled=true;
      try{await model.reloadModels();}finally{retry.disabled=false;}
    });
    retry.id='checkPi';
    const guidance=el('small','',ui('在工程库的工具中查看 Pi。已安装时打开 Pi 终端，输入 /login 登录，使用 /model 选模，再点检测 Pi。仅检测连接状态，不发送创作要求。',
      'Open Tools in the project library. In the Pi terminal use /login and /model, then check Pi again. Your brief stays local.'));
    connection.append(status,guidance,retry,button(ui('继续手动编辑','Continue manually'),()=>{connection.open=false;prompt.focus();}));
    const syncConnection=()=>{
      const state=model.models?.status;
      const labels={ready:ui('可用模型','Models available'),empty:ui('无可选模型，请检查登录和配置','No models. Check login and configuration'),
        login:ui('未登录','Login required'),missing:ui('未检测到安装','Installation not found'),disabled:ui('未启用','Disabled'),
        failed:ui('检测失败，请检查版本和终端','Check failed. Check version and terminal')};
      status.textContent='Pi · '+(labels[state]??ui('检测中','Checking'));
      connection.open=!!state&&state!=='ready';
    };
    model.addEventListener('modelsready',syncConnection);
    syncConnection();
    composer.append(refs.menu,ideas,task,chips,briefField,strip,connection);
    main.before(chat.box);
    attach();
    main.after(options);
    mode.hidden=true;
    left.prepend(mode,snapshotField,thread);
    left.append(chat.history,chat.current,chat.trace);
    footer.prepend(card,queue.list,composer);
    briefField.firstChild.remove();
    prompt.onkeydown=e=>{
      if(!e.defaultPrevented&&refs.menu.hidden&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat){
        e.preventDefault();
        if(creation.question.active())creation.question.reply();
        else if(busy())queue.enqueue.click();
        else run.click();
      }
    };
    creation.proceed.before(discard,accept);
    function setup(load=true){
      const restore=mode.value==='restore';
      refs.hide();
      chat.level.hidden=restore;chat.history.classList.toggle('snapshotMode',restore);
      modelField.hidden=briefField.hidden=restore;snapshotField.hidden=!restore;
      creation.proceed.hidden=true;
      if(creation.enabled())prompt.placeholder=ui('描述想做的视频，或提出修改要求…','Describe a video or ask for changes…');
      render();
      if(load&&!latest())void creation.open().catch(warn);
    }
    mode.onchange=()=>{
      automaticMode=false;
      if(mode.value==='restore'||latest()?.action==='restore')clear();
      warn('');setup();
    };
    refresh=()=>{
      const state=read();
      if(JSON.stringify(state.choice)!==edition){clear();close();return;}
      const ids=studio.selection(),changed=!sameSelection(ids);
      const edited=generation!==state.generation||revision!==state.revision;
      if(!changed&&!edited){
        if(!ideas.hidden&&shownShot!==ideaShot())drawIdeas();
        return;
      }
      selected=[...ids];generation=state.generation;revision=state.revision;
      if(changed){
        if(filled&&prompt.value===filled)writePrompt('');
        explicitScope=false;
        if(!mode.disabled||prompt.value.trim())draftSelection=!!selected.length;
      }
      if(changed&&selected.length&&automaticMode&&creation.enabled()&&!creation.required().length&&!mode.disabled&&!latest()&&!creation.question.active()){
        mode.value='refine';
        setup();
      }
      drawChips();
      // Navigating the editor must not discard the preview or abort the active turn.
      if(edited&&latest()){
        if(!controller&&!creation.busy())render();
      }else if(edited)renderThread();
    };
    setup();refresh();
    current={store,id:chat.session,dispose,
      reconnect:safe(async ticket=>{
        const generate=['plan','createShot'].includes(ticket.action);
        mode.value=generate?'generate':ticket.action;
        setup(false);
        const entry={text:ticket.prompt||ui('继续生成','Continue video'),scope:ticket.scope,
          started:ticket.started,files:[],preserve:true};
        if(generate)return creation.reconnect(entry,ticket);
        return execute(entry,{...ticket,conversation:[]},read(),ticket);
      }),
      retain:()=>!!(creation.question.active()||store.queue?.length||prompt.value||store.attachment||steps.length||lastApply||controller||creation.busy()||chat.recorded()),
      hide(){creation.hideStage();chat.pause();store.touched=Date.now();compareBar.remove();previewProposal(null);},
      show(){attach();creation.showStage();get('studio').append(compareBar);chat.resume();refresh();if(latest())render();prompt.focus();},
      busy:()=>!!controller||creation.busy(),
      draft:()=>{
        const running=!!controller||creation.busy();
        const text=running?chat.current.textContent:prompt.value;
        return text.trim()&&store.id?{composition:scene.id,session:store.id,title:chatTitle(text),
          draft:true,running,at:store.touched}:null;
      },
      update};
    prompt.focus({preventScroll:true});
    function update(){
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
    }
  }
  return Object.assign(()=>{if(panel.visible())current?.update();},{running,reconnect});
}
