import fs from 'node:fs';
import {agentOptions} from '../src/agents.mjs';
import {createWithAgent} from '../src/agent-task.mjs';
import {checkDraftOutput} from '../src/design-review.mjs';
import {bindingPath} from '../src/agent-sessions.mjs';
import {hash,readJson,saveJson} from '../src/files.mjs';
import {checkDocument,sampleDocument,captureBaseline} from './trial.mjs';
import {same} from '../src/changes.mjs';
import {propertyChanges} from './src/manual-edits.mjs';
import {rememberArt,drawingBundle} from './generated-art.mjs';
import {draftSounds,stageSounds} from './staged-sound.mjs';
import {scopeFor} from './src/guard.mjs';

const stateFile=(directory,id,session)=>bindingPath(directory,id,session??'legacy')+'.draft';
const digest=doc=>hash(JSON.stringify([doc.manifest,doc.values]));
const mentionFields=['type','name','path','token','id','from','to','detail','ids','component','kind'];
export function mentionPacket(references=[]){
  return (Array.isArray(references)?references:[]).map(reference=>Object.fromEntries(
    mentionFields.filter(key=>reference?.[key]!==undefined).map(key=>[key,reference[key]])
  ));
}
export function hasAgentDraft(directory,id,session){
  return !!id&&!!session&&fs.existsSync(stateFile(directory,id,session));
}
export function clearAgentDraft(directory,id,session){
  fs.rmSync(stateFile(directory,id,session),{force:true});
}
function identity(directory,id,doc){
  return {revision:digest(doc),resources:captureBaseline(directory,{id,doc}).resources};
}
export function observationLoop(turns){
  if(turns===undefined||turns===null)return;
  if(!Number.isSafeInteger(turns)||turns<1||turns>8)throw Error('多轮观察次数无效');
  return {maxTurns:turns,observe({turn,snapshot}){
    if(!snapshot?.next||snapshot.checked)return {done:true};
    return {prompt:[
      `这是第 ${turn+1} 轮观察与修订。`,
      '读取当前候选、选区和最新工程版本，使用实际预览或检查工具观察结果。',
      '如果发现问题，直接修订候选并重新检查。确认通过后调用相应的验证工具并说明结果。',
      '不要覆盖其他窗口的新修改，也不要凭空重建不可见资源。'
    ].join('\n')};
  }};
}
function checkpoint(directory,file,base,body,snapshot){
  if(!snapshot.next||snapshot.issue){fs.rmSync(file,{force:true});return;}
  // A user-private checkpoint, outside the shared project. Do not serialize
  // the Agent workspace, media samples, native transcript or command stream.
  const {next,scope,changes,affected,sources,metrics,plan,checked,output}=snapshot;
  const sounds=[...draftSounds(directory,next,plan?.sounds)].map(([p,b])=>[p,b.toString('base64')]);
  saveJson(file,{base,frame:body.frame??0,action:body.action,requested:body.scope,next,scope,changes,affected,checked,output,
    warnings:plan?.deferred,metrics,sources:sources&&[...sources],sounds},0);
}
export async function recoverAgentDraft(ctx,body){
  const {directory,state}=ctx;
  checkDocument(directory,state,body.doc,body.id);
  const data=readJson(stateFile(directory,body.id,body.session));
  if(data.base!==digest(body.doc))throw Error('当前草稿已变化，请先回到原版本');
  const sources=data.sources&&new Map(data.sources);
  const sounds=data.sounds&&new Map(data.sounds.map(([p,b])=>[p,Buffer.from(b,'base64')]));
  const draft={...data,sources,plan:{sounds,deferred:data.warnings,assets:[]}};
  await checkDraftOutput(directory,body.id,draft);
  const result=await present(ctx,{...body,frame:data.frame,action:data.action,scope:data.requested},draft);
  return {...result,previewBase:data.base};
}
async function present(ctx,body,draft){
  const {directory,signal,state}=ctx;
  const {id,doc,frame=0}=body;
  const {next,plan,sources,metrics,changes,affected,scope}=draft;
  const base=doc.manifest.compositions.find(c=>c.id===id);
  const range=scopeFor(base,doc.values,body.scope??{kind:'all'},Math.min(frame,(base.timing?.duration??base.duration)-1));
  const at=Math.max(range.from,Math.min(range.to-1,frame));
  const sounds=stageSounds(directory,next,plan?.sounds);
  // Render only for the user's before/after view, at the requested playhead.
  // It is never sent back into the conversation or treated as a review.
  ctx.report?.({phase:'render'});
  const compare=await Promise.all([
    sampleDocument(directory,doc,id,at,signal),
    sampleDocument(directory,next,id,at,signal,{check:!!sources?.size,sources})
  ]);
  signal.throwIfAborted();
  if(sources)rememberArt(directory,next.manifest,sources);
  checkDocument(directory,state,next,id);
  const drawings=sources?.size&&next.manifest.art!==doc.manifest.art?drawingBundle(directory,next.manifest,sources).files:undefined;
  return {native:true,next,compare,drawings,proof:identity(directory,id,next),scope:range,nextScope:scope,changes:changes??[],affected,sounds,
    replacesScene:!affected,agentEvidence:metrics,checked:!!draft.checked,
    warnings:plan?.deferred?[plan.deferred]:[],summary:plan?.deferred??''};
}
// Rebase only independent layer edits over a saved change in another window.
// Never resolve a timing, component, hierarchy or lock conflict by overwriting it.
function mergeIndependent(id,before,current,next){
  const conflict=()=>Error('草稿或轨道已变化，保留本地修改，请重新预览');
  const rows=doc=>doc.manifest.compositions.find(c=>c.id===id).objects;
  const structure=doc=>({...doc.manifest,compositions:doc.manifest.compositions.map(c=>c.id!==id?c:
    {...c,objects:c.objects.map(({id,component,parentId,locked,protect,group})=>({id,component,parentId,locked,protect,group}))})});
  if(!same(structure(before),structure(current))||!same(structure(before),structure(next))||!same(before.values,current.values))throw conflict();
  const touched=new Set(propertyChanges(before,next,id).map(c=>c.layer));
  if(touched.has(null))throw conflict();
  const original=rows(before),proposed=rows(next);
  const objects=rows(current).map((row,i)=>{
    if(same(original[i],row))return proposed[i];
    if(!same(original[i],proposed[i])||touched.has(row.id)||row.group)throw conflict();
    return row;
  });
  return {...next,manifest:{...next.manifest,compositions:next.manifest.compositions.map(c=>c.id===id?{...c,objects}:c)}};
}
export async function verifyAgentDraft(ctx,body){
  const {directory,state,signal}=ctx;
  const {doc,id,before,next,proof}=body;
  signal.throwIfAborted();
  if(!proof||digest(next)!==proof.revision)throw Error('候选已变化，请重新预览');
  checkDocument(directory,state,next,id);
  if(proof.resources!==identity(directory,id,next).resources)throw Error('素材或绘制脚本已变化，请重新预览');
  if(!before)return {verified:true};
  checkDocument(directory,state,doc,id);
  checkDocument(directory,state,before,id);
  const merged=mergeIndependent(id,before,doc,next);
  checkDocument(directory,state,merged,id);
  const frame=Math.min(body.frame??0,(merged.manifest.compositions.find(s=>s.id===id).timing?.duration??1)-1);
  const compare=await Promise.all([doc,merged].map(doc=>sampleDocument(directory,doc,id,frame,signal)));
  return {refreshed:true,next:merged,compare,proof:identity(directory,id,merged)};
}
export async function agentTurn(ctx,body){
  const {directory,state,signal}=ctx;
  const {action,doc,id,prompt,session='legacy',frame=0}=body;
  checkDocument(directory,state,doc,id);
  const projectId=body.projectId??ctx.projectId??ctx.project?.id;
  const attachments=[...(Array.isArray(body.attachments)?body.attachments:[])];
  const loop=observationLoop(body.turns);
  const options={...agentOptions(ctx,body),confirmDesign:ctx.confirm,composition:id,projectId,chat:body.privateNotes?undefined:session,nativeSession:body.nativeSession,
    ...(loop?{turnLoop:loop}:{}),prompt,
    onBound:ctx.onBound};
  if(body.attachment){
    const {at,doc:source}=body.attachment;
    const target=checkDocument(directory,state,source,id);
    if(!Number.isSafeInteger(at)||at<0||at>=(target.duration??target.timing.duration))throw Error('预览帧越界');
    const {src}=await sampleDocument(directory,source,id,at,signal);
    options.images=[{type:'image',mimeType:'image/png',data:src.split(',')[1]}];
    attachments.push({kind:'frame',frame:at,mimeType:'image/png'});
  }
  const references=[...new Set([...(body.library??[]).filter(t=>t.reference).map(t=>t.path),
    ...(body.references??[]).filter(t=>t.type==='asset').map(t=>t.path)])];
  const required=body.files??[];
  const file=stateFile(directory,id,session);
  const base=typeof body.previewBase==='string'&&/^[a-f0-9]{64}$/.test(body.previewBase)?body.previewBase:digest(doc);
  let stale=false;
  const result=await createWithAgent(options,{id,projectId,doc,frame,readOnly:action==='consult',scope:body.scope,
    settings:body.settings,autoSound:body.autoSound,choice:body.choice,selection:body.selection,references,required,
    mentions:mentionPacket(body.references),attachments,permissionProfile:body.permissionProfile,
    workspaceFile:body.privateNotes?undefined:bindingPath(directory,id,session)+'.work',
    onDraft:snapshot=>{
      if(body.privateNotes)return;
      try{checkpoint(directory,file,base,body,snapshot);stale=false;}
      catch{stale=true;ctx.report?.({phase:'checkpointUnavailable'});}
    }});
  signal.throwIfAborted();
  const {answer,draft,turns,turnLoop}=result;
  const response=draft.next?await present(ctx,body,draft):{native:true,answer,agentEvidence:draft.metrics};
  if(!draft.next&&!answer)response.answer=draft.partial?'已收到部分文件，尚未生成可预览的工作稿。':'会话已结束，未收到修改提案。';
  if(draft.next)response.summary=[answer,response.summary].filter(Boolean).join('\n');
  const text=answer||response.answer||'已收到工作稿';
  ctx.record(directory,{action,composition:id,prompt:ctx.brief(),native:true,agent:result.agent??'external',
    nativeSession:result.session,scope:body.scope?.kind,answer:text,result:text,agentEvidence:draft.metrics,
    ...(turns?{turns}:{ }),...(turnLoop?{turnLoop}:{ }),
    ...(result.usage?{nativeUsage:result.usage}:{}),hasProposal:!!draft.next});
  return {...response,previewBase:base,agent:result.agent??'external',nativeSession:result.session,
    ...(turns?{turns}:{ }),...(turnLoop?{turnLoop}:{ }),checkpointUnavailable:stale};
}
