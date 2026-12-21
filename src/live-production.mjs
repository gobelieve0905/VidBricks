import {evidenceLedger} from './agent-feedback.mjs';
const windowEvidence=new WeakMap();
import {z} from 'zod';
import {nativeTools,nativeTool} from './native-tools.mjs';
import {observationTools,observe} from './agent-observe.mjs';
import {hash} from './files.mjs';
import {readProjectManifest} from './content-project.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {searchResources} from './resources.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';

const page={offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().max(80).optional()};
export const liveTools={
  ...nativeTools,
  video_assets:['Inspect the open project media index.',page],
  video_resources:['Find available components and effects.',{...page,query:z.string().optional(),kind:z.enum(['component','effect']).optional()}],
  video_verify:['Check the complete proposal and return rendered frames.',{}],
  video_check:['Check the proposed composition, render:true verifies actual output.',{render:z.boolean().optional()}],
  video_proposal:['Review all pending changes before confirmation. Returns the exact proposal revision.',{page:z.number().int().positive().optional()}],
  video_apply:['Apply only a reviewed, user-confirmed proposal to the window as one undoable edit. Never saves.',{revision:z.string()}],
  video_discard:['Discard the staged proposal only.',{revision:z.string()}]
};
export const liveRead=name=>['video_context','video_task','video_assets','video_resources','video_check','video_verify','video_proposal'].includes(name);
const result=data=>({content:[{type:'text',text:JSON.stringify(data)}],details:data});
const file='vidbricks-project.json';

// Per-window optimistic transactions. No path or source text is accepted here.
// Only the current master composition may be changed. Disk writes are left to Save.
export async function liveProduction(root,w,snap,req,apply,stop){
  const {method,project,windowId,...input}=req;
  const id=snap.composition,values=snap.values;
  const original=snap.manifest??readProjectManifest(root);
  const stamp=hash(JSON.stringify([snap.base,snap.generation,id,snap.version,snap.choice,original,values]));
  if(w.stage&&w.stage.stamp!==stamp){
    delete w.stage;
    throw Error('窗口已变化，旧提案已失效，请重新读取');
  }
  const stage=w.stage,manifest=stage?.manifest??original;
  if(!windowEvidence.has(w))windowEvidence.set(w,evidenceLedger());
  const ledger=windowEvidence.get(w);
  const signal=method==='video_verify'||method==='video_check'&&input.render===true?(stop??new AbortController().signal):
    stop?AbortSignal.any([stop,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000);
  signal.throwIfAborted();
  if(Object.hasOwn(observationTools,method))
    return ledger.capture(method,()=>observe(root,method,{...input,composition:id},signal,{doc:{manifest,values},allowAudio:true}));
  if(!Object.hasOwn(liveTools,method))throw Error('未知制作工具');
  const args=z.object({...liveTools[method][1],composition:z.string().optional()}).strict().parse(input);
  const scene=m=>m.compositions.find(s=>s.id===id);
  if(method==='video_assets')return result(inspectAssets(root,args));
  if(method==='video_resources')return result(searchResources(manifest,args));
  if(method==='video_check'||method==='video_verify'){
    validateProject(schema(manifest),manifest,values);
    if(method==='video_check'&&!args.render)return result({composition:id,valid:true,revision:stage?.revision});
    const {inCopy}=await import('../runtime/trial.mjs');
    const {verifyNative}=await import('../runtime/agent-review.mjs');
    return ledger.capture(method,()=>inCopy(root,{manifest,values},dir=>verifyNative(dir,id,signal,ledger)));
  }
  if(method==='video_proposal'){
    if(!stage)return result({pending:false});
    const {scopedPage}=await import('./creation-query.mjs');
    const before=scene(original),after=scene(manifest);
    const prior=new Map(before.objects.map(n=>[n.id,JSON.stringify(n)]));
    const changed=after.objects.filter(n=>prior.get(n.id)!==JSON.stringify(n));
    const ids=new Set(after.objects.map(n=>n.id));
    const removed=before.objects.filter(n=>!ids.has(n.id)).map(n=>n.id);
    const meta=({objects,...rest})=>rest;
    const text=JSON.stringify({revision:stage.revision,changed,removed,order:[...ids],composition:meta(after)});
    stage.reviewed=true;
    return {content:[{type:'text',text:scopedPage(root,text,args.page)}],details:{revision:stage.revision}};
  }
  if(method==='video_apply'||method==='video_discard'){
    if(!stage||stage.revision!==args.revision)throw Error('请先读取当前提案');
    if(method==='video_apply'){
      if(!stage.reviewed)throw Error('请用 video_proposal 预览后再确认');
      const ack=await apply({type:'apply',generation:snap.generation,composition:id,base:snap.base,values,manifest});
      if(!ack.applied)throw Error('窗口未接受提案');
    }
    delete w.stage;
    return result({applied:method==='video_apply',saved:false});
  }
  return nativeTool(root,{read:key=>key===file?JSON.stringify(manifest):null},(_,text)=>{
    if(stage!==w.stage)throw Error('提案已变化，请重新读取');
    if(!snap.production||Object.keys(snap.choice??{}).length)throw Error('请使用新版编辑器的母版草稿');
    const guarded=row=>row.locked||row.protect?.length;
    if(scene(original).translationLocks?.length||scene(original).objects.some(guarded)||
        Object.values(values.layers?.[id]?.edits??{}).some(guarded))
      throw Error('合成含锁定项，请改用 studio_preview 进行受保护的局部操作');
    const candidate=JSON.parse(text);
    validateProject(schema(candidate),candidate,values);
    const revision=hash(stamp+text);
    w.stage={stamp,manifest:candidate,revision};
    return {revision,staged:true,saved:false};
  },method,{...args,composition:id},signal,'window',ledger);
}
