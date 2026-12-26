import {agentAction,agentOptions} from '../src/agents.mjs';
import {binding} from '../src/agent-sessions.mjs';
import {requestAgentText} from '../src/agent-text.mjs';
import {agentTurn,hasAgentDraft,recoverAgentDraft,clearAgentDraft,verifyAgentDraft} from './agent-turn.mjs';
import {adDirection} from '../src/video-guide.mjs';
import {directives,requestedProfile} from './src/turn-directives.mjs';
import {history as readHistory,remember as recordTurn,manageSession,versionAction,restorePreview} from './assistant-history.mjs';
import {ask as request,parseAnswer as parseResponse} from './assistant-request.mjs';
import {editInstructions,editFocus} from './edit-context.mjs';
import {assistantContext,analyzeAssets,extractEffect} from './assistant-context.mjs';
import {modelUsage} from '../src/model-usage.mjs';
import {approvedRegistry,activeChats,creationFile,checkDocument,snapshots} from './trial.mjs';
import {scopeFor,describeScope} from './src/guard.mjs';

// Keep the hotfix entry points and their public signatures stable.
export function history(directory){return readHistory(directory);}
export function remember(directory,turn){return recordTurn(directory,turn);}
export function parseAnswer(text){return parseResponse(text);}
export async function ask(ctx,instructions,payload,validate){return request(ctx,instructions,payload,validate);}

// A portable project can carry display history without the machine-local
// connection. Never send its next message to a preference by accident.
function needsConnection(directory,id,session,saved){
  return !!(id&&session&&!saved&&readHistory(directory).some(t=>
    t.composition===id&&(t.session??'legacy')===session&&(t.native||t.nativeSession||t.piEntry)));
}
export async function assistant(ctx,body) {
  const {session,thinking,action,id,prompt,model}=body;
  if(session!==undefined && (typeof session!=='string'||!/^(legacy|[a-f0-9-]{36})$/.test(session)))throw Error('会话标识无效');
  if(['agents','chooseAgent','inspectAgent','models','agentSessions','configureExternalLauncher'].includes(action)){
    const result=await agentAction(ctx,body);
    if(action==='agents'){
      result.hasAgentDraft=hasAgentDraft(ctx.directory,id,session);
      result.hasPendingDraft=hasAgentDraft(ctx.directory,id,session,true);
      if(needsConnection(ctx.directory,id,session,result.binding)){
        result.needsConnection=true;
        result.preferred='';
      }
    }
    return result;
  }
  if(action==='verifyAgentDraft')return verifyAgentDraft(ctx,body);
  if(action==='recoverAgentDraft')return recoverAgentDraft(ctx,body);
  if(action==='clearAgentDraft'){clearAgentDraft(ctx.directory,id,session);return {cleared:true};}
  const chat=['plan','refine','rebuild','consult'].includes(action);
  const hasImages=!!(body.attachment||Array.isArray(body.chatImages)&&body.chatImages.length);
  const tracked=chat&&typeof prompt==='string'&&!!(prompt.trim()||hasImages);
  if(!ctx.dispatch&&chat&&!tracked)throw Error('请填写要求');
  if(tracked&&!ctx.dispatch&&!body.privateNotes&&!body.nativeSession&&body.agent!=='external'&&
    needsConnection(ctx.directory,id,session,binding(ctx.directory,id,session)))
    throw Error('本机没有这段历史对应的原生会话。请关联原会话、交给原生客户端或新建对话');
  const command=['steer','renameSession','deleteSession','pinSession','archiveSession'].includes(action);
  if(command&&(!session||typeof id!=='string'||!id||id.length>180))throw Error('请选择会话');
  const file=command||tracked?creationFile(ctx.directory,id,session):null;
  if(action==='steer'){
    const task=activeChats.get(file);
    if(!task)return {settled:true};
    if(task.token!==body.task)throw Error('任务已切换，消息未发送');
    if(!task.send)return {settled:true};
    const message=typeof body.message==='string'?body.message.trim():'';
    if(!message)throw Error('补充消息为空');
    const send=task.send;
    task.send=null;
    try{
      await send(message);
      task.updates.push(message);
      return {accepted:true};
    }finally{
      // A receipt consumes exactly one token. Allow another message only
      // while this same native turn is still listening.
      if(task.listener===send)task.listen(send,task.mode);
    }
  }
  if(command)return manageSession(ctx.directory,body,file);
  const updates=[],brief=()=>[prompt,...updates].join('\n');
  const task={updates,brief};
  const started=Date.now();
  const meta={agent:body.agent,session:session??'legacy',model:typeof model==='string'?model.slice(0,300):'',thinking};
  const activity=[],meter=modelUsage();
  const report=event=>{
    meter.observe(event);
    if(tracked&&event.phase==='promptDelivery'){
      // Preserve each send separately on multi-turn tasks. Never persist
      // attachment bytes, client arguments or credentials here.
      const attempts=meta.deliveries??=[];
      if(['not_sent','sent'].includes(event.delivery.status)||!attempts.length)attempts.push(event.delivery);
      else attempts[attempts.length-1]=event.delivery;
    }
    if(tracked&&event.phase==='toolFinished'&&event.tool==='request'&&event.images&&event.status==='returned')
      meta.attachmentImagesReturned=(meta.attachmentImagesReturned??0)+event.images;
    if(tracked&&['brief','commentary','reasoning','receiving','tool','nativeToolEnd','toolFinished','inspect','draftChanged','draftDiscarded','toolFailed','repeatObservation','compare','verified','retry','redirected','validate','render'].includes(event.phase)){
      const {phase,tool,source,call,status,elapsedMs,settings,references,samples,layers,animated,frames,assets,reasoning,characters}=event;
      const text=phase==='commentary'?event.text:phase==='retry'?event.reason:undefined;
      const item={phase,tool,source,call,status,elapsedMs,settings,references,samples,layers,animated,frames,assets,reasoning,characters,
        text:typeof text==='string'?text.replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,600):undefined};
      if(item.text)event={...event,text:item.text};
      if(['receiving','reasoning'].includes(phase)&&activity.at(-1)?.phase===phase)activity.pop();
      if(JSON.stringify(activity.at(-1))!==JSON.stringify(item))activity.push(item);
      while(activity.length>1&&(activity.length>60||Buffer.byteLength(JSON.stringify(activity))>12000))activity.splice(1,1);
    }
    if(event.model){meta.model=event.model;meta.thinking=event.thinking;}
    if(event.phase==='retry')meta.retried=true;
    if(event.characters)meta.characters=event.characters;
    if(event.reasoning)meta.reasoning=event.reasoning;
    ctx.report?.(event);
  };
  const onSteer=tracked?(send,mode='turn')=>{
    const previous=task.listener;
    task.mode=mode;
    task.listen=onSteer;
    task.listener=send;
    task.send=send;
    if(send){
      task.token=crypto.randomUUID();
      report({phase:'interactive',task:task.token,mode});
    }else if(previous)report({phase:'interactive',task:null,mode});
  }:undefined;
  let historyUnavailable=false;
  const record=(directory,turn)=>{
    if(body.privateNotes&&action==='refine')return;
    try{
      return remember(directory,action==='createShot'?{session:meta.session,durationMs:Date.now()-started,...turn}:
        {...meta,activity,metrics:meter.snapshot(),durationMs:Date.now()-started,...turn,...(updates.length?{prompt:brief(),updates}:{})});
    }catch(error){
      // History is secondary to a persisted preview or the original failure.
      if(!turn.status&&action!=='plan'&&action!=='createShot')throw error;
      historyUnavailable=true;
    }
  };
  if(tracked){
    if(activeChats.has(file))throw Error('该会话正在生成，请在当前任务中发送消息');
    activeChats.set(file,task);
  }
  try {
    const context={...ctx,thinking,report,record,onSteer,updates,brief,onBound:connection=>{
      meta.agent=connection.agent;
      meta.nativeSession=connection.session;
    }};
    const invoke=ctx.invoke??(args=>requestAgentText({...args,...agentOptions(context,body),images:args.images},body));
    const service={...context,invoke:meter.wrap(invoke)};
    const result=ctx.dispatch?await ctx.dispatch(service,body,meter):
      tracked?await agentTurn(context,body):await execute(service,body);
    if(historyUnavailable)result.historyUnavailable=true;
    return updates.length?{...result,updatedBrief:brief()}:result;
  } catch(error) {
    if(tracked && typeof id==='string' && id.length<=180){
      const last=meta.deliveries?.at(-1);
      if(last?.status==='acknowledged')last.status='execution_failed';
      const reason=ctx.signal.reason?.message??'';
      const userStopped=ctx.signal.aborted&&/^(已请求停止|已停止(?:任务)?)$/.test(reason);
      const result=String(error?.message??error??'任务失败').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,500);
      record(ctx.directory,{action,composition:id,prompt,sourceRun:body.sourceRun,status:userStopped?'paused':'failed',result:userStopped?reason:result});
    }
    throw error;
  } finally {
    if(tracked)activeChats.delete(file);
  }
}

async function execute(ctx,body) {
  const {action,id,doc,model,frame=0,scope:options,prompt}=body;
  const {directory,record:remember}=ctx;
  if(action==='history'){
    const result={turns:[],snapshots:[]};
    try{
      const rows=history(directory).filter(t=>(!id||t.composition===id)&&
        (!body.session||(t.session??'legacy')===body.session));
      const live=ctx.liveHistory?.(id,body.session)??[];
      const seen=new Set(rows.map(t=>JSON.stringify([t.run,t.at,t.prompt,t.session??'legacy'])));
      result.turns=[...rows,...live.filter(t=>!seen.has(JSON.stringify([t.run,t.at,t.prompt,t.session??'legacy'])))];
      if(hasAgentDraft(directory,id,body.session))result.hasAgentDraft=true;
    }catch{result.historyUnavailable=true;}
    try{result.snapshots=snapshots(directory);}catch{result.snapshotsUnavailable=true;}
    return result;
  }
  if(['versions','editVersion','versionUsage','cleanupVersion','resumeCleanup','compareVersions','checkpoint'].includes(action))
    return versionAction(ctx,body);
  if(action==='organize')return analyzeAssets(ctx,body,ask);
  const scene=checkDocument(directory,ctx.state,doc,id);
  const state={...ctx.state,registry:approvedRegistry(directory,ctx.state,doc.manifest)};
  ctx={...ctx,state};
  if(action==='extractEffect')return extractEffect(ctx,body,scene,ask);
  if(action==='translate') {
    const {translate}=await import('./translation.mjs');
    return translate({...ctx,model,ask},body);
  }
  if(action==='previews') {
    const {previews}=await import('./variants.mjs');
    return previews(ctx,body);
  }
  if(action==='restore')return restorePreview(ctx,body,scene);
  if(!Number.isSafeInteger(frame)||frame<0||frame>=(scene.duration??scene.timing.duration))throw Error('预览帧越界');
  if(action==='suggest') {
    if(options?.kind!=='selection')throw Error('请先选择要分析的图层');
    const scope=scopeFor(scene,doc.values,options,frame);
    const objects=describeScope(scene,doc.values,scope,frame);
    const instructions=[
      '针对用户选中的图层，给出 1–3 条可独立执行的精修要求，每条直接写成用户可以发送的指令。使用'+(body.language==='en'?'英文':'简体中文')+'。',
      '结合当前文字、尺寸、可编辑属性、动画、声音和时间范围，点名目标，给出具体改法。只依据结构化数据，不推测未提供的画面。避开锁定图层和受保护属性，不改变选区之外的内容。',
      '返回 {"suggestions":["..."]}，每条最多 160 字。不要输出编辑操作或解释。'
    ].join('\n');
    return ask({...ctx,model},instructions,{frame,width:scene.width,height:scene.height,fps:scene.fps,objects},answer=>{
      const items=answer?.suggestions;
      if(!Array.isArray(items)||!items.length||items.length>3||items.some(t=>typeof t!=='string'||!t.trim()||t.length>160))
        throw Error('请返回 1–3 条有效的图层修改建议');
      return {suggestions:[...new Set(items.map(t=>t.trim()))]};
    });
  }
  if(typeof prompt!=='string'||!prompt.trim())throw Error('请填写要求');
  const context={...ctx,model};
  if(action==='framing') {
    const {framing}=await import('./framing.mjs');
    return framing({...context,ask},body);
  }
  const scope=scopeFor(scene,doc.values,options,frame);
  const at=Math.max(scope.from,Math.min(scope.to-1,frame));
  if(action!=='variants')throw Error('未知的创作请求，请使用当前版本的 Agent 入口');
  const focus=editFocus(body,scope,scene);
  let readScope=scope;
  if(focus){
    context.invoke=args=>ctx.invoke({...args,scopedHistory:true});
    const ids=focus.group?scopeFor(scene,doc.values,{kind:'selection',ids:focus.ids},at).ids:focus.ids;
    const allowed=new Set(ids);
    readScope={...scope,ids:scope.ids.filter(id=>allowed.has(id))};
  }
  const objects=describeScope(scene,doc.values,readScope,at);
  const {conversation,references}=assistantContext(directory,body,scene,scope,objects);
  if(body.visuals!==undefined){
    if(!Array.isArray(body.visuals))throw Error('画面引用无效');
    context.images=[...context.images??[]];
    const seen=new Set();
    for(const {path,image} of body.visuals){
      const ref=references.find(r=>r.type==='asset'&&r.path===path&&['image','video'].includes(r.kind));
      if(!ref||seen.has(path)||typeof image!=='string'||image.length>380000||!/^\/9j\/[A-Za-z0-9+/]+=*$/.test(image))throw Error('请重新选择引用画面');
      seen.add(path);
      ref.image=context.images.push({type:'image',mimeType:'image/jpeg',data:image});
    }
  }
  const effects=(doc.manifest.resources?.portable??[]).filter(t=>t.effect)
    .sort((a,b)=>Number(prompt.includes(b.name))-Number(prompt.includes(a.name))).slice(0,24)
    .map(t=>({id:t.hash,name:t.name,type:t.effect.type,duration:t.effect.duration}));
  const payload={instruction:prompt,effects,conversation,references,attachedFrame:body.attachment?.at,frame:at,composition:id,scope:readScope,
    width:scene.width,height:scene.height,fps:scene.fps,objects};
  const direction=adDirection(prompt,{local:true,active:requestedProfile(directives(prompt),body.reviewProfile)==='game-ad'});
  const operations=(direction?direction+'\n':'')+editInstructions(payload,{author:false});
  const {variants}=await import('./variants.mjs');
  return variants({...context,ask,remember},body,payload,operations);
}
