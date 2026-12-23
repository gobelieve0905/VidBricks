import {taskSummary,showSuggestions} from './assistant-task.mjs';
import {aiMessage,scopeMessage} from './ai-message.mjs';
import {propertyChanges} from '../manual-edits.mjs';
import {taskIdeas,briefRows,reviewBrief} from './assistant-ideas.mjs';
import {versionPanel,historyDialog} from './version-panel.mjs';
import {icon,decorate} from './icons.mjs';
import {messageAction,chatTitle} from './intent.mjs';
import {aiConversation} from './ai-conversation.mjs';
import {referencePicker,referenceScope,checkReferences} from './assistant-references.mjs';
import {layerGraph} from '../../../src/layers.mjs';
import {assistantPanel} from './assistant-panel.mjs';
import {chatQueue} from './chat-queue.mjs';
import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {scopeFor,assertFresh} from '../guard.mjs';
import {button,dropdown,el,field} from './forms.mjs';
import {aiService,modelPicker} from './assistant-service.mjs';
import {conflictText,renderReview,renderThread} from './assistant-review.mjs';

export {aiService,modelPicker} from './assistant-service.mjs';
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
  const saved=new Map();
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
  function switchChat(key,newChat=false){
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
      // A fresh chat starts at the user's visible selection. Reopening an
      // older thread must not silently retarget it to another chat's layer.
      openChat(stored??{id:key,ignoreSelection:!newChat});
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
    const canRefresh=step=>!!(step?.result.native&&step.result.proof&&step.result.next&&!step.result.previewOnly&&
      step.base&&!read().conflict&&JSON.stringify(step.choice)===JSON.stringify(read().choice));
    const previous=latest();
    const mode=dropdown([['refine',ui('精修草稿','Refine draft')],['rebuild',ui('重构画面','Rebuild')],['generate',ui('制作视频','Create video')],['consult',ui('只提建议','Ask only')],['restore',ui('恢复快照','Restore snapshot')]],previous?.action??(selected.length||Object.keys(read().choice).length?'refine':'generate'));
    mode.id='aiMode';
    if(Object.keys(read().choice).length)for(const option of mode.options)
      if(['generate','restore'].includes(option.value)){option.disabled=true;option.textContent+=ui('（切回母版）',' (master only)');}
    const model=modelPicker(api,warn,true,{id:scene.id,session:store.id},store);
    const snapshots=dropdown([]);snapshots.id='snapshots';
    const editing=()=>!creation.enabled()&&mode.value!=='restore';
    function sameSelection(ids){return ids.length===observed.length&&ids.every((v,i)=>v===observed[i]);}
    const baseScope=()=>{
      const ids=explicitScope?[]:[...selected];
      if(store.range)return {kind:'range',...store.range,...(ids.length?{targets:ids}:{})};
      return ids.length?{kind:'selection',ids}:{kind:'all'};
    };
    const prompt=el('textarea');prompt.id='aiPrompt';prompt.value=store.text??'';
    const refs=referencePicker(ctx,prompt,tokens,()=>drawChips());
    let draftSelection=false;
    prompt.addEventListener('referencerange',e=>{
      store.range=e.detail;draftSelection=true;drawChips();prompt.focus();
    });
    prompt.addEventListener('input',()=>{
      if(!prompt.value.trim())draftSelection=false;
      else if(mode.disabled&&selected.length&&!explicitScope)draftSelection=true;
    });
    const chips=el('div','aiChips'),ideas=el('div','taskIdeas');
    const {task,describeTask}=taskSummary({prompt,read,scene,store,writePrompt,selection:()=>explicitScope?[]:selected});
    let filled,ideaContext;
    const ideaShot=()=> (scene.shots??[]).findIndex(s=>s.from<=read().frame&&s.to>read().frame)+1;
    let shownShot=ideaShot();
    function drawIdeas(){
      describeTask();
      ideas.replaceChildren();
      ideas.hidden=!!(prompt.value.trim()||latest()||busy()||chat.recorded()||mode.value==='restore');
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
      if(!explicitScope&&selected.length&&mode.value!=='restore'&&!refs.refs().some(ref=>!ref.referenceOnly&&(ref.type==='layer'||ref.type==='component'))){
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
      for(const ref of refs.refs()){
        if(['layer','component'].includes(ref.type)){
          const role=button(ref.referenceOnly?ui('仅参考','Reference only'):ui('修改目标','Edit target'),()=>{
            tokens.set(ref.token,{...tokens.get(ref.token),referenceOnly:!ref.referenceOnly});
            drawChips();
          });
          role.title=ui('切换用途 · ','Switch role · ')+ref.name;
          role.dataset.mentionRole=ref.referenceOnly?'reference':'target';
          chips.append(role);
        }
        add(ref.name,()=>writePrompt(prompt.value.replaceAll(ref.token,'').trim()));
      }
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
      previewProposal(on?latest().result.next:null,on?latest().number:undefined);
      for(const button of compareBar.children)button.setAttribute('aria-pressed',String(button.id===(on?'aiAfter':'aiBefore')));
    }
    const before=button(ui('草稿','Draft'),safe(()=>togglePreview(false)));
    const after=button(ui('AI 预览','AI preview'),safe(()=>togglePreview(true)));
    before.id='aiBefore';after.id='aiAfter';compareBar.replaceChildren(before,after);
    lifetime.addEventListener('abort',()=>{
      Object.assign(store,{steps,versions,versionNumber,accepted,text:prompt.value,lastApply,selection:selected,explicitScope,
        taskOpen:task.open,...creation.selection()});
      if(store.id&&!store.deleted&&(draftRow(store,store.text)||steps.length||lastApply||accepted.length||store.designHistory?.size))cache.set(store.id,store);
      controller?.abort();compareBar.remove();refresh=undefined;
      if(page.isConnected)previewProposal(null);
    });
    const restoreDraft=pending=>safe(async()=>{
      if(busy()||occupied())return;
      const base=read();
      const result=await api({action:'recoverAgentDraft',pending,session:store.id,id:scene.id,doc:base.current},lifetime);
      assertFresh(base,read());
      ready(base,result,{prompt:'',scope:result.nextScope,doc:base.current});
      (pending?incomplete:recover).hidden=true;
    });
    const recover=button(ui('恢复工作稿','Recover draft'),restoreDraft(false));
    const incomplete=button(ui('查看未完成稿','Inspect unfinished draft'),restoreDraft(true));
    incomplete.hidden=true;
    recover.id='recoverAgentDraft';recover.hidden=true;
    function releaseDraft(){
      model.hasAgentDraft=store.hasAgentDraft=false;
      model.hasPendingDraft=false;
      incomplete.hidden=true;
      recover.hidden=true;
      void api({action:'clearAgentDraft',id:scene.id,session:store.id}).catch(warn);
    }
    const accept=button(ui('应用到草稿','Apply to draft'),safe(async()=>{
      if(occupied()||controller||read().editingField)return;
      const current=latest();
      if(!current?.result.next||current.result.previewOnly)return;
      const prior=read();
      const refresh=!fresh()&&canRefresh(current);
      if(!refresh)assertFresh(current,prior);
      if(current.result.native){
        const {next,proof}=current.result;
        const checked=await api({action:'verifyAgentDraft',allowRebase:true,dirty:prior.dirty,id:scene.id,session:chat.session(),
          frame:prior.frame,doc:prior.current,next,proof,...refresh?{before:current.base}:{}},lifetime);
        if(!visible()||current!==latest()||occupied()||controller||read().editingField||current.result.next!==next)return;
        assertFresh(prior,read());
        if(checked.refreshed){
          togglePreview(false);
          if(checked.savedBase)ctx.syncSavedBase(checked.savedBase);
          const {generation,version,revision,choice}=read();
          Object.assign(current,{result:{...current.result,...checked,previewBase:undefined,checked:false,coverage:undefined,
            progress:undefined,changes:[],warnings:[],adjacent:undefined,visual:undefined,summary:ui('已合并最新手调，请重新核对。','Latest edits merged. Review again.')},
            assessment:[],base:read().current,generation,version,revision,choice});
          render();
          warn(ui('已合并最新草稿并刷新预览，请核对后再次应用。','Preview refreshed with current edits. Review and apply again.'));
          return;
        }
        if(refresh||!checked.verified||read().conflict)throw Error(ui('草稿已变化，请重新预览','Draft changed. Refresh preview.'));
      }
      if(current.result.revalidated&&!confirm(ui('请确认画面、声音和图层符合要求。将此版本应用到草稿？','Reviewed the recovered frames, audio and layers? Apply to draft?')))return;
      const hits=collisions(current.result.next,current.result.replacesScene);
      if(hits.length){
        const lines=hits.slice(0,8).map(conflictText);
        if(hits.length>lines.length)lines.push(ui('共 '+hits.length+' 项，完整列表见预览。',hits.length+' changes. See preview for details.'));
        if(!confirm(ui('确认覆盖以下手调内容？','Overwrite these manual edits?')+'\n\n'+lines.join('\n\n')))return;
      }
      const changingSource=prior.current.manifest.art!==current.result.next.manifest.art;
      if(changingSource||current.result.replacesScene||['generate','restore','rebuild'].includes(current.action)||hits.length){
        await api({action:'checkpoint',protect:true,restoredFrom:current.result.restoredFrom,id:scene.id,doc:prior.master,manual:prior.manual},lifetime);
        if(!visible()||current!==latest()||occupied()||controller||read().editingField)return;
        assertFresh(prior,read());
      }
      const history=conversation();
      togglePreview(false);
      change(current.result.next,'ai',current.action==='restore'?current.result:undefined);
      if(current.result.native){
        if(current.result.sounds?.length)ctx.updateLibrary.add(current.result.sounds);
        releaseDraft();
      }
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
      if(controller||occupied())return;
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
      if(controller)return;
      const last=latest();
      if(last?.result.native)releaseDraft();
      clear();warn('');
      if(!prompt.value&&last?.turn)writePrompt(last.turn.prompt);
      render();main.scrollTop=0;
    }));
    discard.id='aiDiscard';
    const chat=aiConversation({api,id:scene.id,store,switchChat,model,prompt,footer,lifetime,warn,
      confirmUpdate:text=>text,clearDraft,onFinish:ok=>queue.finish(ok),restoreFiles:files=>creation.setFiles(files),
      forget,
      drafts:()=>Array.from(pages.values(),p=>p.draft())
        .concat(Array.from(cache.values(),s=>draftRow(s,s.text))).filter(Boolean),
      change:()=>{
        accepted=[];lastApply=null;log=new WeakMap();rememberTurns();clear();tokens.clear();warn('');return true;
      },
      reuse:text=>{writePrompt(text);prompt.focus();}
    });
    function selectVersion(branch){
      if(controller)return;
      const step=branch.at(-1);
      if(!canRefresh(step))assertFresh(step,read());
      steps=branch.slice();
      mode.value=step.action;
      warn('');setup(false);prompt.focus();
    }
    const busy=()=>!!controller;
    function snapshot(){
      const mentions=refs.refs();
      const newTarget=store.range||explicitScope||mentions.some(r=>r.type!=='asset')||draftSelection;
      const inherited=!newTarget&&fresh()&&(latest().result.nextScope??latest().scope);
      return {text:prompt.value,scope:baseScope(),inherited,explicitScope,frame:studio.playback().frame,attachment:store.attachment,
        referenceOnly:mentions.filter(r=>r.referenceOnly).map(r=>r.token),...creation.selection()};
    }
    function clearDraft(){
      delete store.range;delete store.attachment;creation.setFiles([]);writePrompt('');
    }
    const run=button('',safe(async()=>{
      if(controller){controller.abort();return;}
      await sendTurn(snapshot());
    }),'primary');
    async function sendTurn(entry){
      if(occupied()||busy())return;
      const text=entry.text;
      pause();
      const sent=read();
      await chat.loaded;
      await model.linkChat(store.id);
      if(store.fromProject){
        delete store.fromProject;
        connection.open=true;
        warn(ui('新会话仅沿用当前稿和可修改的要求。请核对内容并选择 Agent 后发送。','New chat with the draft and an editable brief. Review and choose an agent before sending.'));
      }
      if(lifetime.aborted||controller||chat.busy())return;
      if(!text.trim()&&mode.value!=='restore')throw Error(ui('请填写创作要求','Enter a brief first'));
      if(automaticMode&&mode.value!=='restore'){
        let action=messageAction(text,{master:!Object.keys(read().choice).length,selected:!!(entry.scope.targets??entry.scope.ids)?.length,
          video:latest()?.action==='generate'||!latest()&&chat.hasVideo(),preview:!!steps.length,empty:!scene.objects?.length});
        if(entry.scope.kind==='range'||entry.scope.ids?.length){
          if(action==='generate')action='refine';
        }
        if(action==='previous'||action==='undo'){
          entry.handled=true;
          if(steps.length>1&&action==='previous'){writePrompt('');return selectVersion(steps.slice(0,-1));}
          return back();
        }
        if(action!==mode.value){
          if(action==='restore'){entry.handled=true;openHistory();return;}
          mode.value=action;setup(false);
        }
      }
      closeMenu();
      if(steps.length&&!fresh()){clear();render();}
      const base=read(),restore=mode.value==='restore';
      assertFresh(sent,base);
      if(restore&&!snapshots.value)throw Error(ui('请先选择快照','Select a snapshot'));
      const references=restore?[]:refs.valid(text);
      if(entry.referenceOnly)for(const r of references){
        if(entry.referenceOnly.includes(r.token))r.referenceOnly=true;
        else delete r.referenceOnly;
      }
      const doc=latest()?.result.previewOnly?base.current:latest()?.result.next??base.current;
      const params={action:creation.enabled()?'plan':mode.value,prompt:text,model:model.value,preserve:true,snapshot:snapshots.value,
        files:entry.files,choice:read().choice,previewBase:latest()?.result.previewBase,
        id:scene.id,frame:entry.frame,doc,references,...chat.params(),attachment:entry.attachment,conversation:chat.context(conversation())};
      if(!restore){
        const target=doc.manifest.compositions.find(s=>s.id===scene.id);
        const scopeBase=entry.preserve||!entry.inherited?entry.scope:entry.inherited;
        params.scope=referenceScope(scopeBase,references,ctx);
        if(entry.scope.kind==='range'&&latest()?.result.nextScope&&!references.some(r=>r.type!=='asset')&&
          JSON.stringify(entry.scope)===JSON.stringify(latest().baseScope))params.scope=latest().result.nextScope;
        const scope=scopeFor(target,doc.values,params.scope,entry.frame);
        if(references.some(r=>r.referenceOnly))checkReferences(references,scope,layerGraph(target,doc.values));
      }
      return execute(entry,params,base);
    }
    async function execute(entry,params,base,ticket){
      const restore=params.action==='restore';
      const sentScope={baseScope:entry.scope};
      let completed=false;
      refs.hide();
      // Lock editing controls while keeping the live progress details collapsible.
      left.inert=right.inert=true;
      mode.disabled=prompt.disabled=model.disabled=accept.disabled=discard.disabled=true;
      controller=new AbortController();
      run.textContent='■';run.ariaLabel=run.title=ui('停止','Stop');warn(ui('正在读取草稿并试渲染…','Reading draft and rendering…'));
      try{
        if(!restore){warn('');chat.begin(ui('正在读取草稿','Reading draft'),entry);}
        let result=await api(params,controller.signal,restore?undefined:creation.report,ticket,chat.reviewDesign);
        if(!restore)result=await chat.follow(result,params,controller.signal);
        if(result.updatedBrief)params.prompt=result.updatedBrief;
        controller.signal.throwIfAborted();
        // A late result can be inspected against its original draft. It must
        // pass a new local comparison before it can ever become applicable.
        if(!canRefresh({...base,base:base.current,result}))assertFresh(base,read());
        warn('');
        if(result.images?.length)ctx.updateLibrary.add(result.images);
        if(!result.native&&result.sounds?.length)ctx.updateLibrary.add(result.sounds);
        if(result.answer&&!result.next){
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
        controller=undefined;left.inert=right.inert=false;
        creation.clearStage();
        if(!restore)void model.refreshConnection();
        mode.disabled=prompt.disabled=model.disabled=discard.disabled=false;
        accept.disabled=!fresh()&&!canRefresh(latest());
        sendLabel();
        if(!restore)chat.end(creation.enabled(),completed);
        drawChips();
      }
    }
    run.id='aiRequest';
    const creation=creationTools({ctx,store,chat,footer,prompt,mode,lifetime,warn,safe,mediaChanged:drawChips});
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
      steps.push({brief,assessment,base:base.current,number:++versionNumber,action:mode.value,scope:pinned,...sentScope,result,turn,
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
      accept.hidden=!result?.next||!!result.previewOnly;
      accept.disabled=(!live&&!canRefresh(current))||!!result?.previewOnly;
      accept.textContent=!live&&canRefresh(current)?ui('重新核对预览','Refresh preview'):ui('应用到草稿','Apply to draft');discard.hidden=!result;
      if(!controller)sendLabel();
      right.replaceChildren();card.replaceChildren();card.hidden=!result?.next;
      drawChips();renderThread({thread,conversation,editing,steps,safe,back,lastApply,read});
      if(editing())prompt.placeholder=conversation().length?
        ui('继续描述，例如“再快一点，保留上一版的颜色”','Continue, e.g. “A little faster, keep the color.”'):
        ui('输入修改要求，键入 @ 引用图层、素材、组件或镜头','Describe an edit. Type @ to reference a layer, asset, component or shot.');
      let review;
      const split=async (rows,keep=false)=>{
        if(!live||occupied()||controller||current!==latest()||current.result!==result)return;
        const prior=read();
        assertFresh(current,prior);
        const fields=rows.map(({layer,path,from,to})=>({layer,path,from,to}));
        const checked=await api({action:'verifyAgentDraft',id:scene.id,session:chat.session(),
          frame:prior.frame,doc:prior.current,next:result.next,proof:result.proof,
          [keep?'preserveManual':'selectionChanges']:fields},lifetime);
        if(!visible()||current!==latest()||current.result!==result||occupied()||controller||read().editingField)return;
        assertFresh(prior,read());
        if(!checked.refreshed||keep&&collisions(checked.next,result.replacesScene).length)
          throw Error(ui('仍有手调冲突，请重新预览','Manual conflicts remain. Refresh preview.'));
        const summary=keep?ui('已保留手调，请核对实际保留的修改。','Manual edits kept. Check the remaining changes.'):
          ui('已按勾选内容生成新预览，请核对后应用。','Selected changes previewed. Review before applying.');
        togglePreview(false);
        // Keep the complete version. Its review evidence belongs only to it.
        const changes=propertyChanges(prior.current,checked.next,scene.id);
        const turn={prompt:current.turn?.prompt||current.brief,status:'preview',
          result:JSON.stringify(changes.slice(0,12).map(({layer,path,from,to,value})=>({layer,path,from,to,value}))).slice(0,1800)};
        steps=[...steps.slice(0,-1),{...current,number:++versionNumber,assessment:[],turn,brief:summary,
          result:{...result,...checked,checked:false,revalidated:true,changes:[],summary,
            previewBase:undefined,progress:undefined,coverage:undefined,drawings:undefined,
            adjacent:undefined,visual:undefined,warnings:[]}}].slice(-8);
        versions.push(steps.slice());if(versions.length>8)versions.shift();
        warn('');render();
      };
      try{
        // Never replace an inspector input or end a drag as a late turn arrives.
        togglePreview(live&&!read().editingField&&!occupied());
        if(live){
          review=ctx.review(result.next,result.replacesScene);
          const hits=result.previewOnly?[]:review.hits;
          if(hits.length){
            conflict.hidden=false;
            conflict.append(el('strong','',ui('将影响手调内容','Manual edits affected')+' · '+hits.length));
            for(const hit of hits)conflict.append(el('div','',conflictText(hit)));
            if(result.native&&result.proof)conflict.append(button(ui('保留手调，预览其余修改','Keep manual edits and preview other changes'),safe(()=>split(hits,true))));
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
      renderReview({current,live,scene,studio,read,versions,card,right,conflict,prompt,task,review,split,
        safe,busy,selectVersion,togglePreview,writePrompt,reset});
    }
    function reset(){clear();warn('');render();}
    snapshots.onchange=()=>{if(latest())reset();};
    const snapshotField=field('snapshot',ui('本地工程快照','Local snapshot'),snapshots);
    const modelField=field('model',ui('模型','Model'),model),briefField=field('prompt',ui('创作要求','Brief'),prompt);
    let automaticMode=true;
    const composer=el('div','chatComposer'),options=el('div','chatOptions');
    const queue=chatQueue({store,prompt,lifetime,snapshot,clear:clearDraft,send:sendTurn,steer:chat.steer,busy,warn,
      waiting:()=>false});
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
    const connection=model.connection;
    const fork=button(ui('从当前稿新开会话','Start a chat from this draft'),safe(async()=>{
      if(busy()||occupied()||chat.busy())return;
      const step=latest();
      if(step?.result.next)assertFresh(step,read());
      if(step?.result.previewOnly)throw Error(ui('请先回到可编辑的草稿','Return to an editable draft first'));
      const id=crypto.randomUUID();
      // Keep the project and editable brief. Do not copy native history,
      // credentials, agent identity, queued sends or approval decisions.
      const previous=step?.brief||conversation().at(-1)?.prompt||chat.context().at(-1)?.prompt;
      const text=[previous,prompt.value].filter((s,i,rows)=>s&&rows.indexOf(s)===i).join('\n');
      const carry=step?.result.native&&step.result.next?[{...step,turn:undefined,
        result:{...step.result,checked:false,revalidated:true},number:1}]:[];
      cache.set(id,{id,text,tokens:new Map(tokens),selection:selected.slice(),explicitScope,
        range:store.range&&{...store.range},steps:carry,versionNumber:carry.length,fromProject:true});
      switchChat(id,true);
    }));
    fork.id='aiForkDraft';
    connection.append(fork);
    model.addEventListener('draftstate',()=>{
      store.hasAgentDraft=model.hasAgentDraft;
      incomplete.hidden=!model.hasPendingDraft;
      if(!latest())recover.hidden=!store.hasAgentDraft;
    });
    function connectionFields(){
      const protocol=model.models?.protocol;
      // External handoff has no transport through which VidBricks can apply a
      // model or reasoning choice. ACP exposes negotiated config options and
      // must keep the same selectors as the other native protocols.
      const inherit=mode.value==='restore'||!protocol||protocol==='external';
      chat.level.hidden=inherit;
      modelField.hidden=inherit;
      connection.hidden=mode.value==='restore';
    }
    model.addEventListener('modelsready',connectionFields);
    chat.loaded.then(async()=>{
      if(lifetime.aborted)return;
      await model.linkChat(store.id);
      if(store.fromProject){
        delete store.fromProject;
        connection.open=true;
        warn(ui('新会话仅沿用当前稿和可修改的要求。请核对内容并选择 Agent 后发送。','New chat with the draft and an editable brief. Review and choose an agent before sending.'));
      }
      if(!latest())recover.hidden=!(model.hasAgentDraft||store.hasAgentDraft);
    });
    composer.append(refs.menu,ideas,task,chips,briefField,strip,connection);
    main.before(chat.box);
    attach();
    main.after(options);
    mode.hidden=true;
    left.prepend(mode,snapshotField,thread);
    // Keep the submitted user bubble before the live Agent trace. The old
    // placement put the trace before the current message, which made the
    // conversation read upside down while a task was running.
    left.append(chat.history,chat.current,chat.trace);
    // Keep the active message in the chat scroll area but outside the
    // temporarily inert editing controls and collapsed progress details.
    left.after(chat.designs);
    footer.prepend(card,queue.list,composer);
    briefField.firstChild.remove();
    prompt.onkeydown=e=>{
      if(!e.defaultPrevented&&refs.menu.hidden&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat){
        e.preventDefault();
        if(busy())queue.enqueue.click();
        else run.click();
      }
    };
    footer.append(recover,incomplete,discard,accept);
    function setup(load=true){
      const restore=mode.value==='restore';
      refs.hide();
      connectionFields();
      chat.history.classList.toggle('snapshotMode',restore);
      briefField.hidden=restore;snapshotField.hidden=!restore;
      if(creation.enabled())prompt.placeholder=ui('描述想做的视频，或提出修改要求…','Describe a video or ask for changes…');
      render();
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
      if(changed&&selected.length&&automaticMode&&creation.enabled()&&!creation.required().length&&!mode.disabled&&!latest()){
        mode.value='refine';
        setup();
      }
      drawChips();
      // Navigating the editor must not discard the preview or abort the active turn.
      if(edited&&latest()){
        if(!controller)render();
      }else if(edited)renderThread({thread,conversation,editing,steps,safe,back,lastApply,read});
    };
    task.open=!!store.taskOpen;
    setup();refresh();
    current={store,id:chat.session,dispose,
      async revisePreview(origin,next,valid,groups){
        const step=latest(),result=step?.result;
        const check=()=>{
          if(!valid()||!visible()||controller||latest()!==step||step?.result!==result||result?.next!==origin||
             !result.proof||result.previewOnly||!fresh())throw Error(ui('候选已切换或尚未完成，请重新预览。','Candidate changed or incomplete. Preview again.'));
        };
        check();
        const prior=read();
        const verified=await api({action:'verifyAgentDraft',id:scene.id,session:chat.session(),frame:prior.frame,
          doc:prior.current,next:origin,proof:result.proof,noteTrial:next,noteGroups:groups},lifetime);
        check();
        if(!verified.refreshed)throw Error(ui('请重新预览','Preview again'));
        const summary=ui('已将批注修改保留为新候选，请核对后应用。','Note edits saved as a candidate. Review before applying.');
        steps=[...steps,{...step,number:++versionNumber,brief:summary,assessment:[],turn:undefined,
          result:{...result,...verified,changes:[],summary,checked:false,revalidated:true}}];
        versions.push(steps.slice());
        render();
      },
      reconnect:safe(async ticket=>{
        const generate=ticket.action==='plan';
        mode.value=generate?'generate':ticket.action;
        setup(false);
        const entry={text:ticket.prompt||ui('继续生成','Continue video'),scope:ticket.scope,
          started:ticket.started,files:[],preserve:true};
        return execute(entry,{...ticket,conversation:[]},read(),ticket);
      }),
      retain:()=>!!(store.queue?.length||prompt.value||store.attachment||store.range||creation.required().length||steps.length||lastApply||controller||chat.recorded()),
      hide(){creation.hideStage();chat.pause();store.touched=Date.now();compareBar.remove();previewProposal(null);},
      show(){
        observed=[...studio.selection()];
        attach();creation.showStage();get('studio').append(compareBar);
        chat.resume();refresh();if(latest())render();prompt.focus();
      },
      busy:()=>!!controller,
      draft:()=>{
        const running=!!controller;
        const text=running?chat.current.textContent:prompt.value;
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
  return Object.assign(()=>{if(panel.visible())current?.update();},{running,reconnect,
    revisePreview(...args){
      if(!current)throw Error(ui('请先打开候选','Open a candidate first'));
      return current.revisePreview(...args);
    }});
}
