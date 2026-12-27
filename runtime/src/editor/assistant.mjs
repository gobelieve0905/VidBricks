import {taskSummary,showSuggestions,offerText} from './assistant-task.mjs';
import {aiMessage,scopeMessage} from './ai-message.mjs';
import {propertyChanges} from '../manual-edits.mjs';
import {taskIdeas,briefRows,reviewBrief} from './assistant-ideas.mjs';
import {versionPanel,historyDialog} from './version-panel.mjs';
import {icon,decorate} from './icons.mjs';
import {messageAction,chatTitle} from './intent.mjs';
import {aiConversation} from './ai-conversation.mjs';
import {referencePicker,referenceScope,checkReferences,candidateBrief,forkCandidate} from './assistant-references.mjs';
import {layerGraph} from '../../../src/layers.mjs';
import {assistantPanel} from './assistant-panel.mjs';
import {chatQueue,inlineImageOption} from './chat-queue.mjs';
import {chatImages,imagePayload} from './chat-images.mjs';
import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {scopeFor,assertFresh} from '../guard.mjs';
import {button,dropdown,el,field,imeKey,submitKey} from './forms.mjs';
import {aiService,modelPicker,recoverJobs} from './assistant-service.mjs';
import {editionKey,editionTitle} from '../editions.mjs';
import {conflictText,renderReview,renderThread} from './assistant-review.mjs';

export {aiService,modelPicker} from './assistant-service.mjs';
export {comparison,protectTools} from './assistant-review.mjs';

export function mountAssistant(ctx) {
  const {get,read,scene,studio,change,occupied,pause,previewProposal,collisions}=ctx;
  const storageKey='vidbricks.ai.viewer.'+scene.id;
  const previousViewer=sessionStorage.getItem(storageKey);
  const viewer=previousViewer||crypto.randomUUID();
  sessionStorage.setItem(storageKey,viewer);
  const panel=assistantPanel(ctx,collapse);
  const openHistory=historyDialog(ctx,aiService(read,viewer),assertFresh);
  // Each edition owns its live chats and drafts. A hidden job can finish or
  // request input, but can never attach its controls to another edition.
  const editions=new Map();
  const parked=recoverJobs(viewer,scene.id,activity);
  let shown,activeEdition;
  function* views(group){
    if(group.current)yield group.current;
    yield* group.pages.values();
  }
  function running(){
    for(const ticket of parked.values())if(ticket.state!=='updated')return true;
    for(const group of editions.values())for(const page of views(group))if(page.busy())return true;
    return false;
  }
  function activity(){
    const {master,choice}=read();
    activeEdition=editionKey(choice);
    let state='',away='';
    const rank={'':0,updated:1,running:2,waiting:3};
    function consider(next,owner){
      if(!next||rank[state]>rank[next])return;
      const other=editionKey(owner)!==activeEdition;
      if(state===next&&other)return;
      state=next;away='';
      if(other){
        try{away=editionTitle(master,scene.id,owner,ui('母版','Master'));}
        catch{away=ui('其他版本','Another edition');}
      }
    }
    for(const group of editions.values())for(const page of views(group)){
      consider(page.waiting()?'waiting':page.busy()?'running':page.unread()?'updated':'',group.choice);
    }
    for(const ticket of parked.values())consider(ticket.state??'running',ticket.choice);
    panel.activity(state,away);
  }
  function collapse(){
    const group=shown;
    shown=undefined;
    if(!group?.current)return;
    group.current.hide();
    // Idle views can release listeners and retain just their in-memory drafts.
    if(![...views(group)].some(page=>page.pending())){
      for(const page of views(group))page.dispose();
      group.pages.clear();group.current=undefined;
    }
    activity();
  }
  function draftRow(store,text,running=false){
    if(!store.id||store.deleted)return;
    const reply=store.unsavedTurns?.at(-1),returned=store.returnedUpdates?.length;
    const title=text?.trim()||store.queue?.[0]?.text?.trim()||
      (store.attachment||store.chatImages?.length||store.files?.length||store.queue?.length?ui('附件草稿','Attachments'):'')||
      (store.whole&&ui('整片草稿','Whole video'))||(store.range&&ui('时段草稿','Time range'))||
      (reply&&(reply.prompt.trim()||ui('图片消息','Image message')))||(returned&&ui('待核对的补充','Check updates'))||
      (text&&ui('未发送的草稿','Unsent draft'));
    if(title)return {composition:scene.id,session:store.id,title:chatTitle(title),draft:true,temporary:!!(reply||returned),running,at:store.touched};
  }
  const jump=new URL(location.href).searchParams.get('chat');
  let initial=/^(legacy|[a-f0-9-]{36})$/.test(jump)?jump:undefined;
  function switchTo(group,key,newChat=false){
    if(group!==shown||!key||key===group.current?.id())return;
    const {pages,stores}=group;
    const prior=group.current;
    if(prior){
      prior.hide();
      if(prior.id()&&!prior.store.deleted&&prior.retain())pages.set(prior.id(),prior);
      else prior.dispose();
    }
    const existing=pages.get(key);
    pages.delete(key);
    if(existing){
      group.current=existing;
      existing.show();
    }else{
      const stored=stores.get(key);
      stores.delete(key);
      // A fresh chat starts at the user's visible selection. Reopening an
      // older thread must not silently retarget it to another chat's layer.
      openChat(group,stored??{id:key,ignoreSelection:!newChat});
    }
    group.store=group.current.store;
    activity();
  }
  get('assistant').onclick=()=>{
    if(occupied())return;
    if(panel.visible()){panel.close();return;}
    const choice=read().choice,edition=editionKey(choice);
    const pending=parked.rows(edition);
    shown=editions.get(edition)??{edition,choice,stores:new Map(),pages:new Map(),
      store:{id:initial??pending[0]?.session??(running()?crypto.randomUUID():undefined)}};
    editions.set(edition,shown);
    if(shown.current)shown.current.show();
    else {
      shown.stores.delete(shown.store.id);
      openChat(shown,shown.store);
    }
    initial=undefined;
    resumePending(pending);
    activity();
  };
  function resumePending(tickets){
    for(const ticket of tickets){
      if(!shown||shown.edition!==editionKey(ticket.choice))continue;
      switchTo(shown,ticket.session);
      const current=shown.current;
      if(current?.id()!==ticket.session||current.busy())continue;
      parked.take(ticket);
      current.reconnect(ticket);
    }
  }
  async function reconnect(){
    if(previousViewer){
      await parked.discover();
      const pending=parked.rows(editionKey(read().choice));
      if(panel.visible())resumePending(pending);
      else if(pending.length)get('assistant').click();
      activity();
    }
    if(initial&&!panel.visible())get('assistant').click();
  }
  function openChat(group,store){
    const {stores:cache,pages,edition}=group;
    const api=aiService(read,viewer);
    const switchChat=(key,fresh)=>switchTo(group,key,fresh);
    function forget(key){
      const page=pages.get(key);
      if(page){page.store.deleted=true;page.dispose();pages.delete(key);}
      cache.delete(key);
    }
    let unread=false;
    const tokens=store.tokens??=new Map();

    const compareBar=el('div','aiCompare');
    compareBar.hidden=true;get('studio').append(compareBar);
    let steps=store.steps??[],accepted=store.acceptedCount??0,refresh,lastApply=store.lastApply;
    let versions=store.versions??[],versionNumber=store.versionNumber??0;
    // Native clients own their transcripts. Undo/Redo needs only the turn
    // count and the last applied document, never a copy of a reply.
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
    // A new chat has no session ID yet. Probe the available native agents in
    // parallel with history loading, then bind the discovered chat below.
    if(!store.id)void model.linkChat(undefined);
    const snapshots=dropdown([]);snapshots.id='snapshots';
    const editing=()=>!creation.enabled()&&mode.value!=='restore';
    function sameSelection(ids){return ids.length===observed.length&&ids.every((v,i)=>v===observed[i]);}
    const baseScope=()=>{
      const ids=explicitScope?[]:[...selected];
      if(store.range)return {kind:'range',...store.range,...(ids.length?{targets:ids}:{})};
      return ids.length?{kind:'selection',ids}:{kind:'all'};
    };
    const prompt=el('textarea');prompt.id='aiPrompt';prompt.value=store.text??'';
    prompt.ariaLabel=ui('消息，可粘贴或拖入图片','Message, paste or drop images');
    function restoreCursor(focus=true){
      const cursor=store.cursor;
      delete store.cursor;
      if(focus)prompt.focus({preventScroll:true});
      if(cursor&&cursor.text===prompt.value){
        prompt.setSelectionRange(...cursor.selection);
        prompt.scrollTop=cursor.scrollTop;
      }
    }
    const refs=referencePicker(ctx,prompt,tokens);
    let draftSelection=store.draftSelection??false,inFlight;
    const latestScope=()=>latest()?.result.nextScope??latest()?.scope;
    // Scope follows the controls and the latest working copy. Wording may
    // quote an earlier request and is never permission to widen a target.
    function targetOf(mentions){
      if(store.whole)return {scope:{kind:'all'}};
      const prior=inFlight&&(store.queue?.findLast(item=>item.outcome.edit)?.outcome??inFlight);
      const previous=prior?.scope??latestScope();
      if(store.range||explicitScope||draftSelection)return {scope:baseScope(),previous};
      const retarget=mentions.some(r=>r.type!=='asset'&&!r.referenceOnly);
      return {scope:previous??baseScope(),parent:prior?.edit&&!retarget?prior:undefined};
    }
    prompt.addEventListener('referencerange',e=>{
      delete store.whole;
      store.range=e.detail;draftSelection=true;drawChips();prompt.focus();
    });
    const chips=el('div','aiChips'),ideas=el('div','taskIdeas');
    const {task,describeTask}=taskSummary({prompt,read,scene,writePrompt,target:()=>{
      const mentions=refs.refs(),scope=targetOf(mentions).scope;
      try{return referenceScope(scope,mentions,ctx);}catch{return scope;}
    }});
    let filled,ideaContext;
    const ideaShot=()=> (scene.shots??[]).findIndex(s=>s.from<=read().frame&&s.to>read().frame)+1;
    let shownShot=ideaShot();
    function drawIdeas(){
      ideas.replaceChildren();
      ideas.hidden=!!(prompt.value||store.chatImages?.length||latest()||busy()||chat.recorded()||mode.value==='restore');
      if(ideas.hidden)return;
      const state=read();
      const rows=explicitScope?[]:selected.map(id=>state.bound.graph.nodes.get(id)).filter(Boolean);
      const shot=shownShot=ideaShot();
      const suggestions=taskIdeas(rows,{master:!Object.keys(state.choice).length,files:creation.required().length,shot});
      showSuggestions(ideas,suggestions,text=>{
        if(prompt.value||busy())return;
        filled=text;writePrompt(text);prompt.focus();
      });
    }
    prompt.addEventListener('input',()=>{
      delete store.cursor;
      if(prompt.value!==filled)filled=undefined;
      drawChips();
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
      const media=refs.refs(),mentioned=media.some(r=>r.type!=='asset');
      if(mentioned)delete store.whole;
      const target=targetOf(media);
      const targets=target.scope.ids??target.scope.targets??[];
      if(targets.length&&mode.value!=='restore'&&!media.some(ref=>!ref.referenceOnly&&(ref.type==='layer'||ref.type==='component'))){
        const name=read().bound.graph.nodes.get(targets[0])?.name||targets[0];
        add(name+(targets.length>1?' +'+(targets.length-1):''),()=>{
          if(target.scope.kind==='range')store.range={from:target.scope.from,to:target.scope.to};
          explicitScope=true;drawChips();
        });
      }
      if(target.scope.kind==='range'&&!media.some(r=>r.type==='shot')){
        const {from,to}=target.scope;
        add((from/scene.fps).toFixed(2)+'–'+(to/scene.fps).toFixed(2)+' s',()=>{
          delete store.range;draftSelection=true;selected=targets.slice();drawChips();
        });
      }
      if(!mentioned&&mode.value!=='restore'&&(store.whole||target.scope.kind!=='all')){
        const whole=button(store.whole?ui('整片 ×','Whole video ×'):ui('改为整片','Use whole video'),()=>{
          store.whole=!store.whole;
          drawChips();prompt.focus();
        });
        whole.dataset.wholeScope='';
        whole.ariaLabel=ui('整片','Whole video');
        whole.ariaPressed=String(!!store.whole);
        whole.title=store.whole?ui('恢复原范围','Restore previous scope'):
          ui('这条消息的目标改为当前合成的全部图层和时段','Target all layers and frames in this composition for this message');
        chips.append(whole);
      }
      if(!mentioned&&mode.value!=='restore'&&target.previous&&target.previous.kind!=='all'&&
         JSON.stringify(target.previous)!==JSON.stringify(target.scope)){
        const resume=button(ui('沿用前稿范围','Use previous scope'),()=>{
          draftSelection=explicitScope=false;
          delete store.range;drawChips();prompt.focus();
        });
        resume.dataset.previousScope='';
        chips.append(resume);
      }
      photos.draw();
      if(store.attachment)add(ui('附加帧 ','Frame ')+store.attachment.at,()=>{
        delete store.attachment;
        if(!store.chatImages?.length)delete store.requireInline;
        drawChips();
      });
      if(store.attachment||store.chatImages?.length)chips.append(inlineImageOption(store,drawChips));
      const required=creation.required();
      const nameCounts=new Map();
      for(const ref of media)if(ref.type==='asset')
        nameCounts.set(ref.name,(nameCounts.get(ref.name)??0)+1);
      for(const ref of media){
        if(ref.type==='asset'){
          const purpose=dropdown([['reference',ui('参考','Reference')],['reference-only',ui('仅参考','Reference only')],
            ['required',ui('必用','Required')],['excluded',ui('排除','Exclude')]],
            required.includes(ref.path)?'required':ref.purpose??'reference');
          purpose.dataset.mediaPurpose=ref.path;
          purpose.ariaLabel=purpose.title=ui('素材用途 · ','Media use · ')+ref.path;
          purpose.onchange=()=>{
            const selected=purpose.value;
            setAssetPurpose(ref.path,selected);
            creation.setFiles(selected==='required'?[...required,ref.path]:required.filter(p=>p!==ref.path));
            creation.showFiles();
          };
          chips.append(purpose);
        }
        if(['layer','component'].includes(ref.type)){
          const role=button(ref.referenceOnly?ui('仅参考','Reference only'):ui('修改目标','Edit target'),()=>{
            tokens.set(ref.token,{...tokens.get(ref.token),referenceOnly:!ref.referenceOnly});
            drawChips();
          });
          role.title=ui('切换用途 · ','Switch role · ')+ref.name;
          role.dataset.mentionRole=ref.referenceOnly?'reference':'target';
          chips.append(role);
        }
        const duplicate=ref.type==='asset'&&nameCounts.get(ref.name)>1;
        add(duplicate?ref.path:ref.name,()=>refs.remove(ref.token));
        if(ref.type==='asset')chips.lastChild.title+=' · '+ref.path;
      }
      if(required.length){
        const names=new Map(ctx.updateLibrary.files().map(f=>[f.path,f.name]));
        for(const path of required){
          add(ui('必用 · ','Required · ')+(names.get(path)||path.split('/').pop()),()=>creation.removeRequired(path));
          chips.lastChild.title+=' · '+path;
        }
      }
      if(mode.value==='restore')add(ui('恢复快照','Restore snapshot'),auto);
      chips.hidden=!chips.childElementCount;describeTask();drawIdeas();
    }
    function writePrompt(value){
      if(prompt.value!==value){prompt.value=value;prompt.dispatchEvent(new Event('input'));}
      else drawChips();
    }
    function reuse(text,prepare){
      if(busy()||chat.busy())return;
      const draft=prompt.value,step=latest();
      offerText(draft,text,lifetime,value=>{
        if(!visible())return;
        if(busy()||chat.busy()||latest()!==step||prompt.value!==draft){
          warn(ui('草稿或会话已更新，请重新选择。','Draft or chat changed. Select the text again.'));
          return;
        }
        prepare?.();
        writePrompt(value);prompt.focus();
      });
    }
    const turnCount=()=>accepted+steps.filter(s=>s.turn).length;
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
      Object.assign(store,{steps,versions,versionNumber,acceptedCount:accepted,text:prompt.value,lastApply,selection:selected,explicitScope,draftSelection,
        taskOpen:task.open,...creation.selection()});
      if(store.id&&!store.deleted&&(draftRow(store,store.text)||steps.length||lastApply||accepted||store.replyFiles?.size||store.exchangeHistory?.size))cache.set(store.id,store);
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
      const total=turnCount();
      togglePreview(false);
      change(current.result.next,'ai',current.action==='restore'?current.result:undefined);
      if(current.result.native){
        if(current.result.sounds?.length)ctx.updateLibrary.add(current.result.sounds);
        releaseDraft();
      }
      clear();warn('');
      if(!current.turn){
        accepted=0;lastApply=null;rememberTurns();
        if(current.action==='generate'){
          studio.clear();
          const first=current.result.next.manifest.compositions.find(c=>c.id===scene.id)?.shots?.[0];
          void studio.seek(first?Math.min(Math.floor(first.to/2),Math.round(scene.fps*.75)):0);
        }
        if(!hasDraft()&&![...pages.values()].some(p=>p.busy()))close();else render();return;
      }
      if(!draftSelection&&current.scope?.kind==='selection'&&!sameSelection(current.scope.ids)){
        ctx.select(current.scope.ids);
      }
      accepted=total;
      lastApply=read().generation!==current.generation?{master:read().master}:null;rememberTurns();
      render();main.scrollTop=0;prompt.focus();
    }),'primary');
    accept.id='aiAccept';
    function hasInput(){
      return !!(prompt.value||store.whole||store.range||store.attachment||store.chatImages?.length||
        creation.required().length||creation.importing());
    }
    const hasDraft=()=>hasInput()||draftSelection;
    function back(){
      if(controller||occupied())return;
      const refill=!hasDraft();
      if(steps.length){
        const last=latest();
        if(steps.length>1)selectVersion(steps.slice(0,-1));
        else steps=[];
        if(refill)writePrompt(last.turn?.prompt??last.result.progress?.prompt??'');
      }else if(lastApply?.master===read().master&&ctx.canUndo()){
        ctx.undo();
      }else throw Error(ui('没有可撤回的 AI 修改','No AI edit to undo'));
      warn('');render();prompt.focus();
    }
    const discard=button(ui('放弃方案','Discard'),safe(async()=>{
      if(controller)return;
      const last=latest();
      if(last?.result.native)releaseDraft();
      clear();warn('');
      if(!hasDraft()&&last?.turn)writePrompt(last.turn.prompt);
      render();main.scrollTop=0;
    }));
    discard.id='aiDiscard';
    const chat=aiConversation({api,id:scene.id,store,switchChat,model,prompt,footer,lifetime,warn,onHistory:drawIdeas,
      showReplyImages:meta=>photos.gallery(meta),
      restoreUpdate(text){
        if(prompt.value||store.attachment||store.chatImages?.length||creation.required().length||creation.importing()||mode.value==='restore')return false;
        writePrompt(text);return true;
      },
      syncSteer:()=>queue.sync(),clearDraft,onFinish:ok=>queue.finish(ok),
      forget,onActivity(){
        activity();
        if(!visible()&&group===shown)group.current?.updateList();
      },
      drafts:()=>Array.from(pages.values(),p=>p.draft())
        .concat(Array.from(cache.values(),s=>draftRow(s,s.text)),
          (store.unsavedTurns?.length||store.returnedUpdates?.length)&&draftRow(store,prompt.value,!!controller)).filter(Boolean),
      change:()=>{
        accepted=0;lastApply=null;log=new WeakMap();rememberTurns();clear();tokens.clear();warn('');return true;
      },
      reuse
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
    function draftTargets(){
      const mentions=refs.refs(),files=creation.required();
      const {scope,parent}=targetOf(mentions);
      return {scope:referenceScope(scope,mentions,ctx),parent,files,action:automaticMode?undefined:mode.value,
        mediaPurposes:mentions.filter(r=>r.type==='asset').map(r=>({path:r.path,
          purpose:files.includes(r.path)?'required':r.purpose??'reference'})),
        referenceOnly:mentions.filter(r=>r.referenceOnly).map(r=>r.token)};
    }
    function snapshot(){
      if(creation.importing())throw Error(ui('素材还在导入，请稍后发送。','Media import in progress. Send when it finishes.'));
      const options=draftTargets(),{scope,parent}=options;
      const {generation,version,revision,choice}=read();
      const consult=automaticMode?messageAction(prompt.value,{selected:scope.kind!=='all'})==='consult':mode.value==='consult';
      return {...options,text:prompt.value,parent:consult?undefined:parent,base:{generation,version,revision,choice},
        targetChanged:!!inFlight&&JSON.stringify(scope)!==JSON.stringify(inFlight.scope),
        outcome:{edit:!consult,scope},frame:studio.playback().frame,attachment:store.attachment,
        chatImages:store.chatImages,requireInline:store.requireInline};
    }
    function clearDraft(){
      draftSelection=false;delete store.whole;
      delete store.range;delete store.attachment;delete store.chatImages;delete store.requireInline;
      creation.setFiles([]);writePrompt('');
    }
    function restoreFailed(entry){
      // Never mix a failed turn's private attachments with a new message.
      if(hasDraft()){
        store.queue.unshift({...entry,failed:true});
        queue.draw();return;
      }
      const {kind,from,to,targets,ids}=entry.scope;
      if(kind==='range')store.range={from,to};
      selected=[...(targets??ids??[])];explicitScope=false;
      draftSelection=true;
      store.attachment=entry.attachment;store.chatImages=entry.chatImages;store.requireInline=entry.requireInline;
      for(const {path,purpose} of entry.mediaPurposes??[])setAssetPurpose(path,purpose);
      creation.setFiles(entry.files);
      writePrompt(entry.text);
    }
    const run=button('',safe(async()=>{
      if(controller){controller.abort();return;}
      await sendTurn(snapshot());
    }),'primary');
    let preparing=false;
    function describeFork(){
      if(!store.fromProject)return;
      const {withheld,temporary,unlinked}=store.fromProject;
      delete store.fromProject;
      connection.open=true;
      warn([
        unlinked?ui('当前预览无法跨会话接续，已从工程草稿开始。','This preview cannot be transferred. Starting with the project draft.'):
          ui('新会话未带入聊天记录和待发消息。请核对草稿并选择 Agent。','History and unsent messages stay in the previous chat. Review the draft and choose an agent.'),
        withheld&&ui('原要求可能包含私密信息，未复制。','The previous request may contain private information and was left out.'),
        temporary&&ui('临时附图或画面未带入，需要时请重新添加。','Temporary images and frames were left out. Attach them again if needed.')
      ].filter(Boolean).join(' '));
    }
    async function sendTurn(entry){
      if(occupied()||busy()||preparing)return;
      if(edition!==editionKey(read().choice))throw Error(ui('请切回原版本，核对后发送','Return to the original edition to review and send.'));
      const text=entry.text;
      pause();
      const sent=read();
      preparing=true;
      try{
        await chat.loaded;
        await model.linkChat(store.id);
      }finally{preparing=false;}
      describeFork();
      if(lifetime.aborted||controller||chat.busy())return;
      if(!text.trim()&&!entry.attachment&&!entry.chatImages?.length&&mode.value!=='restore')
        throw Error(ui('请输入消息或附加图片','Enter a message or attach an image'));
      if(!entry.preserve){
        if(creation.importing()||prompt.value!==text||store.chatImages!==entry.chatImages||store.attachment!==entry.attachment||
          store.requireInline!==entry.requireInline)throw Error(ui('消息已变更，请核对后发送','Message changed. Review before sending.'));
        const current=draftTargets();
        if(['scope','files','action','mediaPurposes','referenceOnly'].some(key=>JSON.stringify(current[key])!==JSON.stringify(entry[key])))
          throw Error(ui('任务范围已变化，请核对目标和素材后发送','Task changed. Review targets and media before sending.'));
      }
      if(entry.preserve){
        try{assertFresh(entry.base,sent);}catch(error){entry.stale=true;throw error;}
        if(entry.parent?.ready){
          if(entry.parent.version!==latest()?.number||!fresh()){
            entry.stale=true;
            throw Error(ui('前稿已切换，请核对目标后重试','Previous draft changed. Review the target before retrying.'));
          }
          entry.scope=entry.parent.scope;
        }
      }
      if(entry.preserve&&mode.value==='restore'&&entry.action!=='restore')throw Error(ui('请先退出恢复快照','Leave snapshot mode before resuming.'));
      if(entry.preserve&&entry.action&&mode.value!==entry.action){
        mode.value=entry.action;setup(false);
      }
      if(!entry.action&&mode.value!=='restore'){
        let action=messageAction(text,{master:!Object.keys(read().choice).length,selected:!!(entry.scope.targets??entry.scope.ids)?.length,
          video:latest()?.action==='generate'||!latest()&&chat.hasVideo(),empty:!scene.objects?.length});
        if(entry.scope.kind==='range'||entry.scope.ids?.length){
          if(action==='generate')action='refine';
        }
        if(action!==mode.value){
          mode.value=action;setup(false);
        }
      }
      closeMenu();
      if(steps.length&&!fresh()){
        // Keep stale branches available for comparison and manual recovery.
        if(entry.preserve&&!entry.rebased){entry.stale=true;throw Error(ui('草稿有新修改，请核对后继续','Draft edited. Review before continuing.'));}
        steps=[];render();
      }
      const base=read(),restore=mode.value==='restore';
      assertFresh(sent,base);
      if(restore&&!snapshots.value)throw Error(ui('请先选择快照','Select a snapshot'));
      const references=restore?[]:refs.valid(text);
      // Queued messages retain their original choices even if a later
      // draft uses the same file differently.
      for(const r of references)if(r.type==='asset'){
        const saved=entry.mediaPurposes?.find(item=>item.path===r.path);
        r.purpose=saved?.purpose??(entry.files.includes(r.path)?'required':'reference');
      }
      if(entry.referenceOnly)for(const r of references){
        if(entry.referenceOnly.includes(r.token))r.referenceOnly=true;
        else delete r.referenceOnly;
      }
      const doc=latest()?.result.previewOnly?base.current:latest()?.result.next??base.current;
      const params={action:creation.enabled()?'plan':mode.value,prompt:text,model:model.value,preserve:true,snapshot:snapshots.value,
        files:entry.files,choice:read().choice,previewBase:latest()?.result.previewBase,
        id:scene.id,frame:entry.frame,doc,references,...chat.params()};
      if(!restore){
        if(entry.attachment)params.attachment={...entry.attachment,requireInline:entry.requireInline};
        if(entry.chatImages?.length)params.requireInline=entry.requireInline;
        const target=doc.manifest.compositions.find(s=>s.id===scene.id);
        params.scope=referenceScope(entry.scope,references,ctx);
        if(JSON.stringify(entry.scope)!==JSON.stringify(params.scope))
          throw Error(ui('引用的范围已变化，请重新核对目标','Referenced scope changed. Review targets.'));
        const scope=scopeFor(target,doc.values,params.scope,entry.frame);
        if(references.some(r=>r.referenceOnly))checkReferences(references,scope,layerGraph(target,doc.values));
      }
      return execute(entry,params,base);
    }
    async function execute(entry,params,base,ticket){
      const restore=params.action==='restore';
      inFlight=entry.outcome??{};
      Object.assign(inFlight,{edit:params.action!=='consult',scope:params.scope,ready:false});
      let completed=false;
      refs.hide();
      // Lock editing controls while keeping the live progress details collapsible.
      left.inert=right.inert=true;
      mode.disabled=prompt.disabled=model.disabled=accept.disabled=discard.disabled=true;
      controller=new AbortController();
      activity();
      run.textContent='■';run.ariaLabel=run.title=ui('停止','Stop');warn(ui('正在读取草稿并试渲染…','Reading draft and rendering…'));
      try{
        if(!restore){
          warn('');chat.begin(ui('正在读取草稿','Reading draft'),entry);
          if(entry.chatImages?.length)params.chatImages=await imagePayload(entry.chatImages,controller.signal);
          controller.signal.throwIfAborted();
        }
        let result=await api(params,controller.signal,restore?undefined:creation.report,ticket,chat.questions);
        if(!restore)result=await chat.follow(result);
        if(result.replyImages){
          photos.receive(result.replyImages);
          delete result.replyImages;
        }
        if(result.unsavedTurn)chat.keepUnsaved(result.unsavedTurn);
        if(result.updatedBrief)params.prompt=result.updatedBrief;
        controller.signal.throwIfAborted();
        // A late result can be inspected against its original draft. It must
        // pass a new local comparison before it can ever become applicable.
        if(!canRefresh({...base,base:base.current,result}))assertFresh(base,read());
        warn('');
        if(result.images?.length)ctx.updateLibrary.add(result.images);
        if(!result.native&&result.sounds?.length)ctx.updateLibrary.add(result.sounds);
        if(result.answer&&!result.next){
          accepted++;rememberTurns();
          completed=true;return;
        }
        if(!result.next&&latest()){
          warn([...(result.conflicts??[]).map(aiMessage),...(result.outside??[]).map(id=>scopeMessage(id,studio.sequences()))].join(' / ')||ui('未生成修改，保留上一版','Previous preview retained'));
          return;
        }
        ready(base,result,params);completed=!!result.next;
        if(completed&&!result.previewOnly){
          Object.assign(inFlight,{ready:true,version:latest().number,scope:latestScope()});
        }
        if(result.updateError)warn(result.updateError);
      }catch(err){warn(controller.signal.aborted?ui('已停止，草稿未改动','Stopped. Draft unchanged.'):err);}
      finally{
        entry.completed=completed;
        inFlight=undefined;
        controller=undefined;left.inert=right.inert=false;
        creation.clearStage();
        if(!restore)void model.refreshConnection();
        mode.disabled=prompt.disabled=model.disabled=discard.disabled=false;
        accept.disabled=!fresh()&&!canRefresh(latest());
        sendLabel();
        if(!restore&&!completed&&!entry.preserve)restoreFailed(entry);
        if(!restore)chat.end(completed);
        unread=!visible();
        activity();
        drawChips();
      }
    }
    run.id='aiRequest';
    function setAssetPurpose(path,purpose){
      for(const [token,ref] of tokens)if(ref.type==='asset'&&ref.path===path)
        tokens.set(token,{...ref,purpose:purpose==='required'?'reference':purpose});
    }
    const creation=creationTools({ctx,store,chat,footer,prompt,mode,lifetime,warn,safe,mediaChanged:path=>{
      if(path)setAssetPurpose(path,'reference');
      drawChips();
    }});
    function sendLabel(){
      run.ariaLabel=run.title=mode.value==='restore'?ui('预览快照','Preview snapshot'):ui('发送','Send');
      run.textContent='↑';
    }
    function ready(base,result,params){
      if(lifetime.aborted)return;
      const follow=!controller||chat.following();
      // A follow-up refinement can still carry an unapplied scene replacement.
      if(params?.doc===latest()?.result.next&&latest()?.result.replacesScene)result.replacesScene=true;
      const turn=result.next&&editing()?{prompt:params.prompt}:undefined;
      if(latest()&&!fresh())clear();
      const pinned=params?.scope?.kind==='shot'&&result.scope?
        {kind:'range',from:result.scope.from,to:result.scope.to,targets:params.scope.targets}:params?.scope;
      const brief=params?.prompt??result.progress?.prompt??'';
      const rows=result.next?briefRows(brief):[];
      let assessment=[];
      if(rows.length>1){
        try{assessment=reviewBrief(rows,params?.references??[],()=>propertyChanges(params?.doc??base.current,result.next,scene.id));}
        catch{assessment=rows.map(row=>({...row,actual:[],unavailable:true}));}
      }
      steps.push({brief,request:result.next?candidateBrief(params):undefined,assessment,base:base.current,number:++versionNumber,action:mode.value,scope:pinned,result,turn,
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
      if(follow)main.scrollTop=main.scrollHeight;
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
      drawChips();renderThread({thread,turnCount,editing,steps,safe,back,lastApply,read});
      if(editing())prompt.placeholder=turnCount()?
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
        const turn={prompt:current.turn?.prompt??current.brief};
        steps=[...steps.slice(0,-1),{...current,number:++versionNumber,assessment:[],turn,brief:summary,request:undefined,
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
        if(creation.enabled()||turnCount())return;
        if(mode.value==='rebuild')right.append(el('h3','',ui('重构前将保留快照','A snapshot will be kept')));
        return;
      }
      renderReview({current,live,scene,studio,read,versions,card,right,conflict,prompt,task,review,split,
        safe,selectVersion,togglePreview,reuse,reset});
    }
    function reset(){clear();warn('');render();}
    snapshots.onchange=()=>{if(latest())reset();};
    const snapshotField=field('snapshot',ui('本地工程快照','Local snapshot'),snapshots);
    const modelField=field('model',ui('模型','Model'),model),briefField=field('prompt',ui('创作要求','Brief'),prompt);
    let automaticMode=true;
    const composer=el('div','chatComposer'),options=el('div','chatOptions');
    const photos=chatImages({store,prompt,composer,warn,lifetime,change:drawChips,importReferences:creation.importReferences});
    const queue=chatQueue({store,prompt,lifetime,snapshot,clear:clearDraft,send:sendTurn,steer:chat.steer,canSteer:chat.canSteer,steerMode:chat.steerMode,busy,warn,
      waiting:()=>false,
      rebase:entry=>{
        const {generation,version,revision,choice}=read();
        Object.assign(entry,{base:{generation,version,revision,choice},parent:undefined,rebased:true,stale:false});
      }});
    const more=button('＋',()=>{
      if(!options.hidden)return closeMenu();
      refs.hide();tools.hidden=false;creation.media.hidden=true;
      undo.hidden=busy()||!steps.length&&!(lastApply?.master===read().master&&ctx.canUndo());
      undo.textContent=steps.length?ui('撤回上轮','Undo turn'):ui('撤回应用','Undo apply');
      decorate(undo,'undo');
      options.hidden=false;more.ariaExpanded='true';
      photo.focus();
    });
    more.id='aiMore';more.ariaLabel=more.title=ui('添加附件或操作版本','Attachments and versions');
    function closeMenu(){options.hidden=true;more.ariaExpanded='false';}
    closeMenu();
    document.addEventListener('pointerdown',e=>{
      if(!options.hidden&&!options.contains(e.target)&&!more.contains(e.target))closeMenu();
    },{signal:lifetime});
    prompt.addEventListener('focus',closeMenu);
    page.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented||imeKey(e))return;
      if(!options.hidden){e.preventDefault();closeMenu();prompt.focus();}
    });
    function auto(){
      automaticMode=true;
      mode.value=selected.length||Object.keys(read().choice).length?'refine':'generate';
      setup(false);closeMenu();prompt.focus();
    }
    const tools=el('div','aiQuick');
    const photo=button(ui('附加图片到消息','Attach images to message'),()=>{closeMenu();photos.choose();});
    photo.id='aiAttachImage';
    const upload=button(ui('导入工程素材','Import project media'),()=>{closeMenu();creation.upload();});
    const library=button(ui('从素材库添加','Add from library'),()=>{
      tools.hidden=true;creation.media.hidden=false;creation.showFiles();creation.media.querySelector('input').focus();
    });
    const capture=button(ui('附加当前帧','Attach current frame'),()=>{store.attachment=ctx.captureFrame();closeMenu();drawChips();prompt.focus();});
    capture.id='aiAttachFrame';library.id='aiAttachMedia';
    decorate(photo,'image');decorate(upload,'folder');decorate(library,'library');decorate(capture,'frame');
    const history=button(ui('版本历史','Version history'),()=>{closeMenu();more.focus();openHistory();});
    const undo=button('',safe(()=>{closeMenu();back();}));
    history.id='aiLocalHistory';undo.id='aiLocalUndo';
    decorate(history,'clock');
    tools.append(photo,library,upload,capture,el('hr'),history,undo);
    options.append(tools,creation.media);
    const strip=el('div','chatSelectors');
    strip.append(more,modelField,chat.level,queue.actions,run);
    const connection=model.connection;
    const fork=button(ui('从当前稿新开会话','Start a chat from this draft'),safe(async()=>{
      if(busy()||occupied()||chat.busy())return;
      const step=latest();
      if(step?.result.next)assertFresh(step,read());
      const id=crypto.randomUUID();
      cache.set(id,{id,...forkCandidate(step,studio.selection())});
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
      describeFork();
      if(!latest())recover.hidden=!(model.hasAgentDraft||store.hasAgentDraft);
    });
    const summary=el('div','chatSummary'),contextArea=el('div','chatContext');
    summary.append(task,connection);
    contextArea.append(refs.menu,summary,card,queue.list,ideas,photos.picker,photos.list,chips);
    composer.append(contextArea,briefField,strip);
    main.before(chat.box);
    attach();
    main.after(options);
    mode.hidden=true;
    left.prepend(mode,snapshotField,thread);
    // Editing controls become inert during a run. Keep the conversation
    // interactive so tool details, questions and replies remain accessible.
    const messageStream=el('div','aiConversation');
    messageStream.append(chat.history,chat.current,chat.trace,chat.designs,chat.recovery);
    left.after(messageStream);
    footer.prepend(composer);
    briefField.firstChild.remove();
    prompt.onkeydown=e=>{
      if(refs.menu.hidden&&!e.shiftKey&&submitKey(e)){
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
      if(editionKey(state.choice)!==edition){close();return;}
      const ids=studio.selection(),changed=!sameSelection(ids);
      const edited=generation!==state.generation||revision!==state.revision;
      if(!changed&&!edited){
        if(!ideas.hidden&&shownShot!==ideaShot())drawIdeas();
        return;
      }
      if(changed)observed=selected=[...ids];generation=state.generation;revision=state.revision;
      if(changed){
        if(filled&&prompt.value===filled)writePrompt('');
        explicitScope=false;delete store.whole;
        draftSelection=!!selected.length;
      }
      if(changed&&selected.length&&automaticMode&&creation.enabled()&&!creation.required().length&&!mode.disabled&&!latest()){
        mode.value='refine';
        setup();
      }
      drawChips();
      // Navigating the editor must not discard the preview or abort the active turn.
      if(edited&&latest()){
        if(!controller)render();
      }else if(edited)renderThread({thread,turnCount,editing,steps,safe,back,lastApply,read});
    };
    task.open=!!store.taskOpen;
    setup();refresh();
    group.current={store,id:chat.session,dispose,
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
        steps=[...steps,{...step,number:++versionNumber,brief:summary,assessment:[],turn:undefined,request:undefined,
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
        return execute(entry,{...ticket},read(),ticket);
      }),
      retain:()=>!!(store.queue?.length||hasInput()||steps.length||lastApply||controller||chat.recorded()),
      hide(){
        if(prompt.value)store.cursor={text:prompt.value,scrollTop:prompt.scrollTop,
          selection:[prompt.selectionStart,prompt.selectionEnd,prompt.selectionDirection]};
        creation.hideStage();chat.pause();store.touched=Date.now();compareBar.remove();previewProposal(null);
      },
      show(){
        unread=false;
        observed=[...studio.selection()];
        attach();creation.showStage();get('studio').append(compareBar);
        chat.resume();refresh();if(latest())render();
        restoreCursor(!chat.revealQuestion());
      },
      busy:()=>!!controller,
      pending:()=>!!(controller||preparing||store.queue?.length||creation.importing()||chat.busy()||chat.awaitingReceipt()),
      waiting:()=>!!controller&&chat.waiting(),
      unread:()=>unread,
      updateList:chat.updateList,
      draft:()=>{
        const running=!!controller;
        const text=running?chat.current.textContent:prompt.value;
        const row=draftRow({...store,files:creation.required()},text,running);
        if(row&&running&&chat.waiting())row.waiting=true;
        return row;
      },
      update};
    restoreCursor();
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
  return Object.assign(()=>{
    if(panel.visible())shown?.current?.update();
    if(get('assistant').dataset.activity&&activeEdition!==editionKey(read().choice))activity();
  },{running,reconnect,
    revisePreview(...args){
      if(!shown?.current)throw Error(ui('请先打开候选','Open a candidate first'));
      return shown.current.revisePreview(...args);
    }});
}
