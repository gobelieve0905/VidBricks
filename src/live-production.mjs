import {evidenceLedger} from './agent-feedback.mjs';
import {authoring,referencePaths,checkList} from './authoring-session.mjs';
import {chunkField,receivePart,proposalPage,auditFields,shotFields,runAudit} from './production-transport.mjs';
import {saveJson} from './files.mjs';
import path from 'node:path';
const windowEvidence=new WeakMap();
import {z} from 'zod';
import {nativeTools,nativeTool} from './native-tools.mjs';
import {observationTools,observe} from './agent-observe.mjs';
import {hash} from './files.mjs';
import {readProjectManifest} from './content-project.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {resourceQuery,resourceFields} from './resource-query.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';

const page={offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().max(80).optional()};
export const liveTools={
  ...nativeTools,
  video_read:['Read the current scene.json or staged drawings/ module.',{path:z.string(),page:z.number().int().positive().optional()}],
  video_write:['Stage a Studio scene.json or a drawings/ module. Submit drawing modules before the scene.',{path:z.string(),content:z.string(),chunk:chunkField}],
  video_assets:['Inspect the open project media index.',page],
  video_resources:['Find registered component schemas, resource IDs and batch motion/audio suggestions.',resourceFields],
  video_verify:['Check the complete proposal. For long renders use background:true and poll with ticket.',auditFields],
  video_check:['Render the proposed composition or preview one shot. render:false only checks structure.',{...shotFields,...auditFields}],
  video_proposal:['Review all pending changes before confirmation. Returns the exact proposal revision.',{page:z.number().int().positive().optional()}],
  video_apply:['Apply only a reviewed, user-confirmed proposal to the window as one undoable edit. Never saves.',{revision:z.string()}],
  video_discard:['Discard the staged proposal only.',{revision:z.string()}]
};
export const liveRead=name=>['video_image','video_read','video_context','video_task','video_assets','video_resources','video_check','video_verify','video_proposal'].includes(name);
const result=data=>({content:[{type:'text',text:JSON.stringify(data)}],details:data});
const file='vidbricks-project.json';

// Per-window transactions accept only virtual scene and drawing paths.
// Only the current master composition may be changed. Disk writes are left to Save.
export async function liveProduction(root,w,snap,req,apply,stop){
  const {method,project,windowId,...input}=req;
  const id=snap.composition,values=snap.values;
  const original=snap.manifest??readProjectManifest(root);
  const stamp=hash(JSON.stringify([snap.base,snap.generation,id,snap.version,snap.choice,original,values]));
  if(w.stage&&w.stage.stamp!==stamp){
    delete w.stage;
    windowEvidence.get(w)?.job?.stop.abort();windowEvidence.delete(w);
    throw Error('窗口已变化，旧提案已失效，请重新读取');
  }
  const stage=w.stage,manifest=stage?.manifest??original;
  if(!windowEvidence.has(w)||windowEvidence.get(w).stamp!==stamp)
    windowEvidence.set(w,{stamp,ledger:evidenceLedger(),parts:new Map()});
  const state=windowEvidence.get(w),{ledger,parts}=state;
  const plan=ledger.plan(id);
  // The open editor may own unsaved TSX that does not exist on disk yet.
  // These bytes are confined to this snapshot and cannot name a write target.
  const sources=plan?.sources??(snap.sources?.length?new Map(snap.sources):undefined);
  const signal=stop??new AbortController().signal;
  signal.throwIfAborted();
  if(Object.hasOwn(observationTools,method))
    return ledger.capture(method,()=>observe(root,method,{...input,composition:id},signal,{doc:{manifest,values},allowAudio:true,sources,sounds:plan?.sounds}),input);
  if(!Object.hasOwn(liveTools,method))throw Error('未知制作工具');
  const args=z.object({...liveTools[method][1],composition:z.string().optional()}).strict().parse(input);
  if(args.composition&&args.composition!==id)throw Error('请指定当前窗口的合成');
  const scene=m=>m.compositions.find(s=>s.id===id);
  if(method==='video_assets')return result(inspectAssets(root,args));
  if(method==='video_resources')return result(await resourceQuery(root,manifest,args,{signal,brief:authoring(ledger,id).prompt}));
  const verify=async(stop,shot,review,progress)=>{
    const {inCopy}=await import('../runtime/trial.mjs');
    const {verifyNative}=await import('../runtime/agent-review.mjs');
    const report=await inCopy(root,{manifest,values},dir=>{
      if(plan?.original.checks)saveJson(path.join(dir,'vidbricks-checks.json'),JSON.parse(checkList(null,id,plan.original.checks)));
      return verifyNative(dir,id,stop,ledger,shot,review,progress);
    },referencePaths(plan),sources,plan?.sounds);
    if(w.stage!==stage)throw Error('检查期间提案已变化');
    if(stage&&!shot&&!report.isError)stage.verified=report.details.quality?.passed===false?undefined:stage.revision;
    return report;
  };
  if(method==='video_check'||method==='video_verify'){
    validateProject(schema(manifest),manifest,values);
    if(method==='video_check'&&args.render===false&&!args.shot&&!args.ticket&&!args.review)return result({composition:id,valid:true,revision:stage?.revision});
    return runAudit(state,stage?.revision??stamp,args,signal,(s,progress)=>ledger.capture(method,()=>verify(s,args.shot,args.review,progress)));
  }
  if(method==='video_begin'&&(stage||parts.size))throw Error('请先应用或丢弃待审提案');
  if(method==='video_write'){
    const data=receivePart(parts,{...args,composition:id});
    if(data.receipt)return result(data.receipt);
    args.content=data.content;
  }
  const pending=authoring(ledger,id);
  const partial=parts.size||pending.pendingDrawing?hash(JSON.stringify([stamp,[...parts],pending.drawings])):undefined;
  if(!stage&&partial){
    if(method==='video_proposal')return result({pending:true,complete:false,revision:partial});
    if(method==='video_discard'&&args.revision===partial){
      state.job?.stop.abort();windowEvidence.delete(w);
      return result({applied:false,saved:false});
    }
  }
  if(method==='video_proposal'){
    if(!stage)return result({pending:false});
    const before=scene(original),after=scene(manifest);
    const prior=new Map(before.objects.map(n=>[n.id,JSON.stringify(n)]));
    const changed=after.objects.filter(n=>prior.get(n.id)!==JSON.stringify(n));
    const ids=new Set(after.objects.map(n=>n.id));
    const removed=before.objects.filter(n=>!ids.has(n.id)).map(n=>n.id);
    const meta=({objects,...rest})=>rest;
    const text=JSON.stringify({revision:stage.revision,changed,removed,order:[...ids],composition:meta(after),drawings:plan?.drawings,checks:plan?.original.checks,sounds:plan?.original.objects.filter(n=>n.sound)});
    return {content:[{type:'text',text:proposalPage(root,text,args.page,stage)}],details:{revision:stage.revision}};
  }
  if(method==='video_apply'||method==='video_discard'){
    if(!stage||stage.revision!==args.revision)throw Error('请先读取当前提案');
    if(method==='video_apply'){
      if(!stage.reviewed)throw Error('请用 video_proposal 预览后再确认');
      if(parts.size||authoring(ledger,id).pendingDrawing)throw Error('请先提交完整绘制模块和场景');
      if(stage.verified!==stage.revision){
        const audit=await verify(signal);
        if(audit.isError)return audit;
        if(audit.details.quality?.passed===false)throw Error('本次广告视觉复核尚未完成，请用 video_verify 对照当前画面提交 review');
      }
      if(plan?.sounds?.size){
        const {publishSounds}=await import('../runtime/agent-sound.mjs');
        const files=await publishSounds(root,manifest,plan.sounds,scene(manifest),plan.assets);
        if(files.some((f,i)=>f.path!==[...plan.sounds.keys()][i]))throw Error('音频文件名冲突，请重新确认素材');
      }
      const drawing=plan?.sources?.size?{files:plan.drawings,components:plan.original.components}:undefined;
      const ack=await apply({type:'apply',generation:snap.generation,composition:id,base:snap.base,values,manifest,drawing});
      if(!ack.applied)throw Error('窗口未接受提案');
    }
    state.job?.stop.abort();windowEvidence.delete(w);
    delete w.stage;
    return result({applied:method==='video_apply',saved:false});
  }
  return nativeTool(root,{sources,
    capture:query=>observe(root,'video_frames',query,signal,{doc:{manifest,values},allowAudio:true,sources,sounds:plan?.sounds}),
    read:key=>key===file?JSON.stringify(manifest):null},(_,text,proposal)=>{
    if(stage!==w.stage)throw Error('提案已变化，请重新读取');
    if(!snap.production||Object.keys(snap.choice??{}).length)throw Error('请使用新版编辑器的母版草稿');
    const guarded=row=>row.locked||row.protect?.length;
    if(scene(original).translationLocks?.length||scene(original).objects.some(guarded)||
        Object.values(values.layers?.[id]?.edits??{}).some(guarded))
      throw Error('合成含锁定项，请改用 studio_preview 进行受保护的局部操作');
    const candidate=JSON.parse(text);
    validateProject(schema(candidate),candidate,values);
    const revision=hash(stamp+text+JSON.stringify([proposal?.drawings,proposal?.original]));
    state.job?.stop.abort();w.stage={stamp,manifest:candidate,revision};
    return {revision,staged:true,saved:false};
  },method,{...args,composition:id},signal,'window',ledger);
}
