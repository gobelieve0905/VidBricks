import {requireDesign,assertDelivery,noteDelivery,checkOutput} from './design-review.mjs';
import {protectLayers} from './external-edits.mjs';
import {evidenceLedger} from './agent-feedback.mjs';
import {afterWrite,watching} from './author-watch.mjs';
import {authoring,taskMedia,referencePaths,checkList,replacementValues,abandonProposals,profileOnly} from './authoring-session.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {chunkField,receivePart,compositionSummary,proposalPage,auditFields,shotFields,runAudit,validateCandidate} from './production-transport.mjs';
import {saveJson} from './files.mjs';
import path from 'node:path';
const windowEvidence=new WeakMap();
function stateFor(w,stamp){
  const current=windowEvidence.get(w);
  if(current?.stamp===stamp)return current;
  current?.job?.stop.abort();
  const state={stamp,ledger:evidenceLedger(),parts:new Map()};
  windowEvidence.set(w,state);
  return state;
}
export const draftLedger=w=>windowEvidence.get(w)?.ledger;
export function invalidateAudit(w){
  const state=windowEvidence.get(w);
  if(state?.job){
    state.job.stop.abort();
    delete state.job;
  }
  for(const candidate of [w.stage,w.proposal])if(candidate)delete candidate.verified;
}
// Initialize accounting for a context-only Agent turn. This does not bind a
// brief or choose a production route.
export function ensureDraft(w,snap,manifest){
  return stateFor(w,snapshotStamp(snap,snap.manifest??manifest));
}
export function recordPreview(root,w,snap,run){
  const stamp=snapshotStamp(snap,snap.manifest??readProjectManifest(root));
  return stateFor(w,stamp).ledger.capture('studio_preview',run);
}
function discardStage(w,state,keepWork){
  if(!keepWork&&!w.pinned)return releaseDraft(w);
  state.job?.stop.abort();
  delete state.job;
  state.parts.clear();
  abandonProposals(state.ledger);
}
export function draftState(w,id){
  const state=windowEvidence.get(w);
  const plan=state?.ledger.plan(id);
  return {plan,settings:state&&authoring(state.ledger,id).settings,metrics:state?.ledger.summary().counts,
    partial:!!(state?.parts.size||state&&authoring(state.ledger,id).pendingDrawing)};
}
export async function windowEdit(w,id,query,signal){
  const {workspaceEdit,initializeWorkspace}=await import('./author-workspace.mjs');
  const owner=authoring(windowEvidence.get(w)?.ledger,id);
  if(w.workspaceFile)initializeWorkspace({owner,workspaceFile:w.workspaceFile});
  return workspaceEdit(owner,query,signal);
}
export function releaseDraft(w){
  windowEvidence.get(w)?.job?.stop.abort();
  windowEvidence.delete(w);
}
import {z} from 'zod';
import {nativeTools,nativeTool} from './native-tools.mjs';
import {observationTools,observe} from './agent-observe.mjs';
import {hash} from './files.mjs';
import {readProjectManifest} from './content-project.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {resourceQuery,resourceFields} from './resource-query.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {captureApplyCheckpoint} from './apply-checkpoint.mjs';

const page={query:z.string().optional(),kind:z.string().optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().max(80).optional()};
export const liveTools={
  ...nativeTools,
  video_read:['Read staged text or a scene.json/drawings module. Use page, offset, limit and ifRevision for bounded reads. Optional candidate reads the matching draft.',{path:z.string(),page:z.number().int().positive().optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().optional(),ifRevision:z.string().optional()}],
  video_write:['Stage UTF-8 content or replace one unique literal excerpt using the current video_read revision. Does not alter the live project.',{path:z.string(),content:z.string().optional(),chunk:chunkField,replace:z.object({revision:z.string(),before:z.string().min(1),after:z.string()}).optional()}],
  video_assets:['Inspect saved media paths and available metadata without transmitting file contents.',page],
  video_resources:['Search components and effects, or batch motion/audio queries. Optional scene.json resourcePlan accepts each query with target and chosen candidate. Check resourceTrials for actual use.',resourceFields],
  video_verify:['Check the current revision. section:summary for compact results. references accepts external inspection receipts. Sample checks are not full acceptance. After design approval supply review {revision,pass,outcomes:[{frames,finding,pass}]} in approved order using actual video_pick draft or video_audio mix evidence. Check delivery.status. For long renders use background:true and poll with ticket.',auditFields],
  video_check:['Render the proposed composition or preview one shot. render:false only checks structure.',{...shotFields,...auditFields}],
  video_proposal:['Read change summary. Set page:1 or changesOnly:false for full proposal. A write receipt also includes proposalRevision.',{page:z.number().int().positive().optional(),changesOnly:z.boolean().optional()}],
  video_apply:['Apply the current proposal to the window as one undoable edit. Project-local MCP calls save a recoverable version first. The revision is optional when the current proposal is unambiguous.',{revision:z.string().optional()}],
  video_discard:['Discard a proposal. Use keepWork:true to retain the brief, work files and observations for another experiment.',{revision:z.string().optional(),keepWork:z.boolean().optional()}]
};
// A revision-bound precision preview can be examined through the same
// readers, workspace and validation tools as the current whole scene.
for(const name of ['video_task','video_context','video_read','video_run','video_workspace','video_resources','video_check','video_verify']){
  const [description,fields]=liveTools[name];
  liveTools[name]=[description+' Optional candidate reads the matching studio_preview draft.',{...fields,candidate:z.string().optional()}];
}
export const liveRead=name=>['video_image','video_read','video_context','video_task','video_assets','video_resources','video_check','video_verify','video_proposal'].includes(name);
const result=data=>({content:[{type:'text',text:JSON.stringify(data)}],details:data});
const file='vidbricks-project.json';
export const snapshotStamp=(snap,manifest)=>hash(JSON.stringify([snap.base,snap.generation,snap.composition,snap.version,snap.choice,manifest,snap.values]));

export async function applyWindow(root,w,snap,signal,doc,sources,drawing,apply){
  const state=windowEvidence.get(w),stage=w.stage,id=snap.composition;
  if(!stage||!state||state.stamp!==stage.stamp)throw Error('窗口提案已变化');
  const plan=state.ledger.plan(id);
  if(state.parts.size||authoring(state.ledger,id).pendingDrawing)throw Error('请先提交完整绘制模块和场景');
  const {inCopy}=await import('../runtime/trial.mjs');
  const task=authoring(state.ledger,id);
  await inCopy(root,doc,async dir=>{
    await validateCandidate(dir,signal);
    await checkOutput(dir,id,task.delivery?.output,{task,ledger:state.ledger,signal});
  },[],sources,plan?.sounds);
  if(w.stage!==stage)throw Error('检查期间提案已变化');
  const {transferSounds}=await import('../runtime/staged-sound.mjs');
  const packet=transferSounds(root,doc,plan?.sounds);
  try{
    if(packet.tickets&&!snap.soundTransfer)throw Error('请在新版窗口中接收未保存的声音提案');
    signal?.throwIfAborted();
    return await apply({type:'apply',generation:snap.generation,composition:id,base:snap.base,...doc,
      ...drawing?{drawing}:{},...packet.tickets?{sounds:packet.tickets}:{}});
  }finally{packet.release();}
}
export async function watchPrecision(root,w,snap,preview,signal){
  const state=windowEvidence.get(w),id=snap.composition;
  if(!state||state.stamp!==snapshotStamp(snap,snap.manifest??readProjectManifest(root)))return preview;
  const task=authoring(state.ledger,id);
  if(!watching(task))return preview;
  const {next,sources}=w.proposal;
  const view=await afterWrite(task,{content:[],details:{written:preview.affected}},query=>
    state.ledger.capture('video_frames',()=>observe(root,'video_frames',{...query,composition:id},signal,
      {doc:next,sources,allowAudio:true}),query),signal);
  return {...preview,watch:view.details.watch,observations:view.content};
}

// Per-window transactions accept only virtual scene and drawing paths.
// Only the current master composition may be changed. Disk writes are left to Save.
export async function liveProduction(root,w,snap,req,apply,stop,precision){
  const {method,project,windowId,mcpTrusted=false,...input}=req;
  const active=precision??(w.pinned?w.proposal:undefined);
  const id=snap.composition,values=active?.next.values??w.stage?.values??snap.values;
  const original=snap.manifest??readProjectManifest(root);
  const stamp=snapshotStamp(snap,original);
  if(w.stage&&w.stage.stamp!==stamp){
    delete w.stage;
    windowEvidence.get(w)?.job?.stop.abort();windowEvidence.delete(w);
    throw Error('窗口已变化，旧提案已失效，请重新读取');
  }
  const stage=w.stage,manifest=active?.next.manifest??stage?.manifest??original;
  const state=stateFor(w,stamp),{ledger,parts}=state;
  const plan=ledger.plan(id),task=authoring(ledger,id);
  // The open editor may own unsaved TSX that does not exist on disk yet.
  // These bytes are confined to this snapshot and cannot name a write target.
  const draftSources=snap.sources?.length?new Map(snap.sources):undefined;
  const sources=active?.sources??plan?.sources??stage?.sources??draftSources;
  const signal=stop??new AbortController().signal;
  signal.throwIfAborted();
  const capture=(name,{candidate,original:source,...query})=>{
    const before=source||name==='video_pick'&&query.source==='original';
    if(name==='video_pick'&&query.source==='original')query.source='draft';
    if(candidate!==undefined&&(!precision||candidate!==precision.candidate||before))throw Error('请指定一个有效的精修候选或读取原稿');
    const view=before?undefined:precision??(w.pinned?w.proposal:undefined);
    const doc=view?.next??{manifest:before?original:w.stage?.manifest??original,values:before?snap.values:w.stage?.values??snap.values};
    const production=before?undefined:ledger.plan(id);
    const art=before?draftSources:view?.sources??production?.sources??stage?.sources??draftSources;
    return observe(root,name,{...query,composition:id},signal,{doc,previewOnly:!!before,allowAudio:true,sources:art,sounds:production?.sounds});
  };
  if(Object.hasOwn(observationTools,method))
    return ledger.capture(method,()=>capture(method,input),input);
  if(!Object.hasOwn(liveTools,method))throw Error('未知制作工具');
  const args=z.object({...liveTools[method][1],composition:z.string().optional()}).strict().parse(input);
  if(args.composition&&args.composition!==id)throw Error('请指定当前窗口的合成');
  const assertSceneWrite=()=>{
    w.checkAccess?.();
    if(w.readOnly)throw Error('当前为咨询模式，不接收写入');
    if(w.scoped)throw Error('操作范围由用户指定，请用 studio_preview 提交选区修改');
  };
  if(method==='video_write'&&args.path==='scene.json')assertSceneWrite();
  if(method==='video_discard'&&w.proposal?.candidate===args.revision){
    delete w.proposal;
    return result({applied:false,saved:false});
  }
  const scene=m=>m.compositions.find(s=>s.id===id);
  if(method==='video_assets')return result(inspectAssets(root,args));
  if(method==='video_resources')return result(await resourceQuery(root,manifest,args,{signal,brief:effectiveBrief(task),library:task.library,files:()=>taskMedia(root,manifest,task)}));
  const target=active??stage;
  const revision=target?.candidate??target?.revision;
  const verify=async(stop,shot,review,progress,references)=>{
    const {inCopy}=await import('../runtime/trial.mjs');
    const {verifyNative}=await import('../runtime/agent-review.mjs');
    const design=task.design,profile=task.casualAd,requirements=task.requirementRevision;
    const report=await inCopy(root,{manifest,values},dir=>{
      if(plan?.original.checks)saveJson(path.join(dir,'vidbricks-checks.json'),JSON.parse(checkList(null,id,plan.original.checks)));
      return verifyNative(dir,id,stop,ledger,shot,review,progress,references,root);
    },referencePaths(plan,task),sources,plan?.sounds);
    if(task.design!==design)throw Error('设计稿已更新，请重新检查');
    if(profile!==task.casualAd||requirements!==task.requirementRevision)throw Error('复核要求已更新，请重新检查');
    if((active?w.proposal:w.stage)!==target)throw Error('检查期间提案已变化');
    if(target&&!shot)target.verified=noteDelivery(task,revision,report)&&
      ['passed','not_requested'].includes(report.details.validation?.requirements?.status)&&report.details.quality?.passed!==false?revision:undefined;
    return report;
  };
  if(method==='video_check'||method==='video_verify'){
    validateProject(schema(manifest),manifest,values);
    if(method==='video_check'&&args.render===false&&!args.shot&&!args.ticket&&!args.review&&!args.section&&!args.references)return result({composition:id,valid:true,revision});
    return ledger.capture(method,()=>runAudit(state,revision??stamp,args,signal,(s,progress)=>verify(s,args.shot,args.review,progress,args.references)));
  }
  if(method==='video_begin'&&(stage||w.proposal||parts.size)&&!profileOnly(task,args))throw Error('请先应用或丢弃待审提案');
  if(method==='video_write'){
    requireDesign(task);
    const data=receivePart(parts,{...args,composition:id});
    if(data.receipt)return result(data.receipt);
    args.content=data.content;
  }
  const pending=authoring(ledger,id);
  const partial=parts.size||pending.pendingDrawing?hash(JSON.stringify([stamp,[...parts],pending.drawings])):undefined;
  if(!stage&&partial){
    if(method==='video_proposal')return result({pending:true,complete:false,revision:partial});
    if(method==='video_discard'&&args.revision===partial){
      discardStage(w,state,args.keepWork);
      return result({applied:false,saved:false});
    }
  }
  if(method==='video_proposal'){
    if(!stage&&w.previewRevision)return result({pending:true,previewRevision:w.previewRevision,
      next:'当前编辑器预览已载入。使用 video_task、video_read 或 video_pick 查看，用户可直接在编辑器中应用。'});
    if(!stage)return result({pending:false});
    const before=scene(original),after=scene(manifest);
    const prior=new Map(before.objects.map(n=>[n.id,JSON.stringify(n)]));
    const changed=after.objects.filter(n=>prior.get(n.id)!==JSON.stringify(n));
    const ids=new Set(after.objects.map(n=>n.id));
    const removed=before.objects.filter(n=>!ids.has(n.id)).map(n=>n.id);
    const meta=({objects,...rest})=>rest;
    if(!args.page&&args.changesOnly!==false&&(w.pinned||mcpTrusted||args.changesOnly)){
      const summary={revision:stage.revision,proposalRevision:stage.revision,
        ...compositionSummary(before,after),
        drawings:Object.keys(stage.drawing?.files??{}),risks:[plan?.deferred].filter(Boolean),
        full:{page:1}};
      const text=proposalPage(root,JSON.stringify(summary),undefined,{});
      stage.summaryRevision=stage.revision;
      return {content:[{type:'text',text}],details:{revision:stage.revision}};
    }
    const text=JSON.stringify({revision:stage.revision,changed,removed,order:[...ids],composition:meta(after),drawings:stage.drawing?.files,checks:plan?.original.checks,sounds:plan?.original.objects.filter(n=>n.sound)});
    return {content:[{type:'text',text:proposalPage(root,text,args.page,stage)}],details:{revision:stage.revision}};
  }
  if(method==='video_apply'||method==='video_discard'){
    if(!stage||args.revision&&stage.revision!==args.revision)throw Error('请先读取当前提案');
    if(method==='video_apply'){
      assertDelivery(task,plan,stage.revision);
      if(!stage.reviewed&&!mcpTrusted&&!(args.revision&&stage.summaryRevision===args.revision))throw Error('请用 video_proposal 预览后再确认');
      if(mcpTrusted)stage.reviewed=stage.revision;
      const checkpoint=await captureApplyCheckpoint(root,{paths:['vidbricks-project.json','vidbricks-refine.json',...(stage.drawing?.files?Object.keys(stage.drawing.files):[])],signal,name:'画布应用前自动保存',fast:true});
      const ack=await applyWindow(root,w,snap,signal,{manifest,values},sources,stage.drawing,apply);
      if(!ack.applied)throw Error('窗口未接受提案');
      const before=original.compositions.find(item=>item.id===id),after=manifest.compositions.find(item=>item.id===id);
      const previous=new Map((before?.objects??[]).map(item=>[item.id,JSON.stringify(item)]));
      const changed=(after?.objects??[]).filter(item=>previous.get(item.id)!==JSON.stringify(item));
      const present=new Set((after?.objects??[]).map(item=>item.id));
      const removed=(before?.objects??[]).filter(item=>!present.has(item.id)).map(item=>item.id);
      releaseDraft(w);
      delete w.stage;delete w.proposal;
      return result({applied:true,saved:false,revision:stage.revision,checkpoint:ack.checkpoint??checkpoint,
        ...(ack.checkpoint?{backupCheckpoint:checkpoint}:{}),
        affected:[...changed.map(item=>item.id),...removed],changes:{changed,removed}});
    }
    discardStage(w,state,args.keepWork);
    delete w.stage;delete w.proposal;
    return result({applied:false,saved:false});
  }
  return nativeTool(root,{assertSceneWrite,profileChanged:()=>invalidateAudit(w),currentContext:w.currentContext,previewRevision:w.previewRevision,proposalRevision:()=>w.stage?.revision,sources,workspaceFile:w.workspaceFile,values,bound:!!w.pinned,
    context:{selection:snap.selection,frame:snap.frame,choice:snap.choice,scope:active?.scope??w.scope,mentions:w.mentions},
    capture:query=>{
      if(query.asset==='original')query={...query,asset:undefined,original:true};
      return capture('video_frames',query);
    },
    read:key=>key===file?JSON.stringify((precision??(w.pinned?w.proposal:undefined))?.next.manifest??w.stage?.manifest??original):null},(_,text,proposal)=>{
    assertSceneWrite();
    if(stage!==w.stage)throw Error('提案已变化，请重新读取');
    if(!snap.production||Object.keys(snap.choice??{}).length)throw Error('请使用新版编辑器的母版草稿');
    const candidate=JSON.parse(text);
    const refined=stage?values:replacementValues(original,values,proposal);
    protectLayers(original,snap.values,candidate,refined);
    validateProject(schema(candidate),candidate,refined);
    const revision=hash(stamp+text+JSON.stringify([refined,proposal?.drawings,proposal?.original]));
    const drawing=proposal?.sources?.size?{files:proposal.drawings,components:proposal.components??proposal.original?.components}:stage?.drawing;
    state.job?.stop.abort();
    w.stage={stamp,manifest:candidate,revision,values:refined,sources:proposal?.sources??sources,drawing};
    delete w.proposal;
    return {revision,staged:true,saved:false};
  },method,{...args,composition:id},signal,'window',ledger);
}
