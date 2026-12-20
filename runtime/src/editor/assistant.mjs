import {sample} from './asset-analysis.mjs';
import {taskSummary,showSuggestions} from './assistant-task.mjs';
import {aiMessage,scopeMessage} from './ai-message.mjs';
import {propertyChanges} from '../manual-edits.mjs';
import {taskIdeas,briefRows,reviewBrief} from './assistant-ideas.mjs';
import {versionPanel,historyDialog} from './version-panel.mjs';
import {requestScope} from '../creation-impact.mjs';
import {icon,decorate} from './icons.mjs';
import {intent,shotScope,chatTitle} from './intent.mjs';
import {aiConversation} from './ai-conversation.mjs';
import {referencePicker,referenceScope} from './assistant-references.mjs';
import {assistantPanel} from './assistant-panel.mjs';
import {chatQueue} from './chat-queue.mjs';
import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {scopeFor,assertFresh} from '../guard.mjs';
import {button,dropdown,el,field} from './forms.mjs';
import {aiService,modelPicker} from './assistant-service.mjs';
import {conflictText,renderReview,renderThread} from './assistant-review.mjs';

export {aiService,modelPicker,chosenModel} from './assistant-service.mjs';
export {comparison,protectTools} from './assistant-review.mjs';

export function mountAssistant(ctx) {
  const {get,read,scene,studio,change,occupied,pause,previewProposal,collisions}=ctx;
  const storageKey='vidbricks.ai.viewer.'+scene.id;
  const previousViewer=sessionStorage.getItem(storageKey);
  const viewer=previousViewer||crypto.randomUUID();
  sessionStorage.setItem(storageKey,viewer);
  const api=aiService(read,viewer),panel=assistantPanel(ctx,()=>running());
  const openHistory=historyDialog(ctx,api,assertFresh);
  const pages=new Map(),sessions=new Map();
  // This editor belongs to one project and composition. Keep detached drafts
  // by edition and session, without serialising frame documents to storage.
  const saved=new Map(),nativeDrafts=new Map();
  let current,edition,stores;
  function draftRow(store,text,running=false){
    if(!store.id||store.deleted)return;
    const title=text?.trim()||store.queue?.[0]?.text||
      (store.attachment||store.files?.length?ui('附件草稿','Attachments'):store.range?ui('时段草稿','Time range'):'');
    if(title)return {composition:scene.id,session:store.id,title:chatTitle(title),draft:true,running,at:store.touched};
  }
  function forget(key){
    const page=pages.get(key);
    if(page){page.store.deleted=true;page.dispose();pages.delete(key);}
    stores.delete(key);
  }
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
    }else{
      const stored=stores.get(key);
      stores.delete(key);
      openChat(stored??{id:key,ignoreSelection:true});
    }
    sessions.set(edition,current.store);
  }
  get('assistant').onclick=()=>{
    if(occupied())return;
    if(panel.visible()){panel.close();return;}
    edition=JSON.stringify(read().choice);
    pages.clear();
    stores=saved.get(edition)??new Map();
    saved.set(edition,stores);
    const store=sessions.get(edition)??{id:initial};
    stores.delete(store.id);
    openChat(store);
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
    const cache=stores;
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
    let observed=[...studio.selection()];
    let selected=store.selection??(store.ignoreSelection?[]:observed),explicitScope=store.explicitScope??false,controller;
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
    function sameSelection(ids){return ids.length===observed.length&&ids.every((v,i)=>v===observed[i]);}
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
    const {task,describeTask}=taskSummary({prompt,read,scene,store,writePrompt,selection:()=>explicitScope?[]:selected});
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
      showSuggestions(ideas,suggestions,text=>{
        if(prompt.value.trim()||busy())return;
        filled=text;writePrompt(text);prompt.focus();
      });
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
      Object.assign(store,{steps,versions,versionNumber,accepted,text:creation.question.draft()??prompt.value,lastApply,selection:selected,explicitScope,
        taskOpen:task.open,...creation.selection()});
      if(store.id&&!store.deleted&&(draftRow(store,store.text)||steps.length||lastApply||accepted.length))cache.set(store.id,store);
      controller?.abort();compareBar.remove();refresh=undefined;
      if(page.isConnected)previewProposal(null);
    });
    const continueVideo=button(ui('继续制作','Continue creating'),safe(()=>{
      if(!fresh()||busy())return;
      mode.value='generate';
      setup(false);
      if(latest().result.progress?.repair)return creation.retry(latest().result.progress.repair);
      if(!prompt.value.trim())writePrompt(ui('基于上次通过检查的版本继续制作，保留已有图层，','Continue from the checked version, keeping existing layers. '));
      prompt.focus();
    }));
    continueVideo.id='aiContinueChecked';
    continueVideo.hidden=true;
    const recheck=button(ui('重新验收','Revalidate'),safe(async()=>{
      if(busy()||occupied()||!fresh())return;
      mode.value='generate';
      recheck.disabled=true;
      try{await creation.revalidate(latest().result);}finally{recheck.disabled=false;}
    }),'primary');
    recheck.id='aiRevalidate';
    recheck.hidden=true;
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
      if(current.result.revalidated&&!confirm(ui('请确认画面、声音和图层符合要求。将恢复版本应用到草稿？','Reviewed the recovered frames, audio and layers? Apply to draft?')))return;
      const hits=collisions(current.result.next,current.result.replacesScene);
      if(hits.length){
        const lines=hits.slice(0,8).map(conflictText);
        if(hits.length>lines.length)lines.push(ui('共 '+hits.length+' 项，完整列表见预览。',hits.length+' changes. See preview for details.'));
        if(!confirm(ui('确认覆盖以下手调内容？','Overwrite these manual edits?')+'\n\n'+lines.join('\n\n')))return;
      }
      const changingSource=prior.current.manifest.art!==current.result.next.manifest.art;
      if(changingSource||current.result.replacesScene||['generate','restore','rebuild'].includes(current.action)||hits.length){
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
    const chat=aiConversation({api,id:scene.id,store,nativeDrafts,switchChat,model,prompt,footer,lifetime,warn,
      confirmUpdate:text=>creation.confirmUpdate(text),clearDraft,onFinish:ok=>queue.finish(ok),restoreFiles:files=>creation.setFiles(files),
      forget,
      drafts:()=>Array.from(pages.values(),p=>p.draft())
        .concat(Array.from(cache.values(),s=>draftRow(s,s.text))).filter(Boolean),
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
          if(latest().result.recoverable&&!text.includes('查看成片')){
            mode.value='generate';
            if(latest().result.progress.repair)return creation.retry(latest().result.progress.repair);
            return creation.start(false,entry);
          }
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
        if(!ticket&&!restore){
          const files=new Map(ctx.updateLibrary.files().map(f=>[f.path,f]));
          const paths=new Set(params.references?.filter(r=>r.type==='asset'&&['image','video'].includes(files.get(r.path)?.kind)).map(r=>r.path));
          if(paths.size>12)throw Error(ui('最多引用 12 个画面素材','Reference at most 12 visual assets'));
          for(const path of paths){
            const {image}=await sample({rows:[],...files.get(path)},true,controller.signal,true);
            if(!image||image.length>380000)throw Error(ui('无法读取引用画面','Cannot sample reference')+' '+path);
            (params.visuals??=[]).push({path,image});
          }
        }
        let result=await api(params,controller.signal,restore?undefined:chat.report,ticket);
        if(!restore)result=await chat.follow(result,params,controller.signal);
        if(result.updatedBrief)params.prompt=result.updatedBrief;
        controller.signal.throwIfAborted();
        assertFresh(base,read());
        warn('');
        if(result.images?.length)ctx.updateLibrary.add(result.images);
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
    const creation=creationTools({ctx,store,tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,
      branch:item=>{
        const key=crypto.randomUUID();
        stores.set(key,{id:key,text:item.prompt,ignoreSelection:true,files:item.files.filter(f=>f.required).map(f=>f.path)});
        switchChat(key);
      },mediaChanged:drawChips,sourceRun:()=>latest()?.result.progress?.run,refreshPreview:render});
    function sendLabel(){
      run.ariaLabel=run.title=mode.value==='restore'?ui('预览快照','Preview snapshot'):ui('发送','Send');
      run.textContent='↑';
    }
    function ready(base,result,params,sentScope){
      if(lifetime.aborted)return;
      // A follow-up refinement can still carry an unapplied scene replacement.
      if(params?.doc===latest()?.result.next&&latest()?.result.replacesScene)result.replacesScene=true;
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
    function render(){
      const current=latest(),result=current?.result;
      const live=!!result?.next&&fresh();
      compareBar.hidden=!live;conflict.hidden=true;conflict.replaceChildren();
      continueVideo.hidden=!live||!result?.recoverable;
      continueVideo.textContent=result?.progress?.repair?ui('继续修复并生成','Repair and resume'):ui('继续制作','Continue creating');
      recheck.hidden=continueVideo.hidden||!!result?.progress?.repair?.stage.ad;
      accept.hidden=!result?.next||!!result.previewOnly;accept.disabled=(!live&&!result?.progress?.scoped)||!!result?.previewOnly;
      accept.textContent=!live&&result?.candidate?ui('重新核对预览','Refresh preview'):ui('应用到草稿','Apply to draft');discard.hidden=!result;
      if(!controller&&!creation.busy())sendLabel();
      right.replaceChildren();card.replaceChildren();card.hidden=!result?.next;
      drawChips();renderThread({thread,conversation,editing,steps,safe,back,lastApply,read});
      if(editing())prompt.placeholder=conversation().length?
        ui('继续描述，例如“再快一点，保留上一版的颜色”','Continue, e.g. “A little faster, keep the color.”'):
        ui('输入修改要求，键入 @ 引用图层、素材、组件或镜头','Describe an edit. Type @ to reference a layer, asset, component or shot.');
      try{
        togglePreview(live);
        if(live){
          const hits=result.previewOnly?[]:collisions(result.next,result.replacesScene);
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
      const quality=result.progress?.report?.quality;
      if(quality){
        const labels={structure:'结构',gameplay:'玩法',art:'美术',motion:'动作',audio:'声音',creative:'广告表达'};
        const info=el('details','aiUsage');
        info.append(el('summary','',ui('广告验收','Ad review')+' · '+Object.values(quality.gates).filter(v=>v==='passed').length+'/6'));
        for(const [key,value] of Object.entries(quality.gates))
          info.append(el('p','',ui(labels[key],key)+' · '+(value==='passed'?ui('通过','Passed'):ui('待处理','Pending'))+' '+(quality.evidence[key]?.finding??'')));
        right.append(info);
      }
      renderReview({current,live,scene,studio,read,versions,card,right,conflict,prompt,task,
        safe,busy,selectVersion,togglePreview,writePrompt,reset});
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
      const current=model.value?model.models?.models.find(m=>m.provider+'/'+m.id===model.value):model.models?.selected;
      if(current){
        status.textContent+=' · '+(current.imageInput?ui('图片输入','Image input'):ui('图片输入未声明','Image input unlisted'));
        status.textContent+=' · '+(current.imageOutput?ui('图片输出','Image output'):ui('图片输出未声明','Image output unlisted'));
      }
      connection.open=!!state&&state!=='ready';
    };
    model.addEventListener('modelsready',syncConnection);
    model.addEventListener('change',syncConnection);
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
    creation.proceed.before(discard,continueVideo,recheck,accept);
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
      if(changed)observed=selected=[...ids];generation=state.generation;revision=state.revision;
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
      }else if(edited)renderThread({thread,conversation,editing,steps,safe,back,lastApply,read});
    };
    task.open=!!store.taskOpen;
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
      retain:()=>!!(creation.question.active()||store.queue?.length||prompt.value||store.attachment||store.range||creation.required().length||steps.length||lastApply||controller||creation.busy()||chat.recorded()),
      hide(){creation.hideStage();chat.pause();store.touched=Date.now();compareBar.remove();previewProposal(null);},
      show(){
        observed=[...studio.selection()];
        attach();creation.showStage();get('studio').append(compareBar);
        chat.resume();refresh();if(latest())render();prompt.focus();
      },
      busy:()=>!!controller||creation.busy(),
      draft:()=>{
        const running=!!controller||creation.busy();
        const text=running?chat.current.textContent:creation.question.draft()??prompt.value;
        return draftRow({...store,files:creation.required()},text,running);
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
