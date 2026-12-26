import {checkTaskMedia} from '../runtime/src/delivery-check.mjs';
import {motionRequested} from '../runtime/motion-requirements.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {requireDesign,assertDelivery,checkOutput} from './design-review.mjs';
import {readProjectManifest} from './content-project.mjs';
import {authoring} from './authoring-session.mjs';
import {randomUUID} from 'node:crypto';
import {readRefinement} from './refine-store.mjs';
import {layerSnapshot,layerProposal,layerView} from './layer-api.mjs';
import {isDeepStrictEqual} from 'node:util';
import {hash} from './files.mjs';
import {layerGraph} from './layers.mjs';
import {createProjectWorkspaceView,projectViewDefinitions} from './agent-workspace-view.mjs';
import {captureApplyCheckpoint} from './apply-checkpoint.mjs';

function selectedContext({scene,doc},ids=[]){
  const {width,height,fps}=scene;
  const graph=layerGraph(scene,doc.values);
  const selectedLayers=ids.flatMap(id=>{
    const n=graph.nodes.get(id);
    if(!n||n.removed)return [];
    return [{id,name:n.name,component:n.component,family:n.family,parentId:n.parentId,
      from:n.cutIn,to:n.cutOut,locked:n.disabled,protect:n.protect,source:n.source,
      props:n.props,content:n.content,keyframes:n.keys,frames:n.keys?.map(key=>key.f),
      assets:n.content?.asset?[{...n.content.asset}]:[]}];
  });
  return {canvas:{width,height,fps,duration:graph.duration},selectedLayers};
}
function editSignature(q){
  return hash(JSON.stringify([q.revision,q.composition,q.frame,q.operations,q.action,q.ids,q.target,
    q.inheritTime,q.scope,q.layers,q.components,q.drawings]));
}

function preview(w,snap,root,base,query,current){
  if(current&&query.scope&&![current.requested,current.scope].some(scope=>isDeepStrictEqual(query.scope,scope)))
    throw Error('追改不能更换选区或时段，请从原稿重新预览');
  const scope=current?.scope??query.scope;
  if((query.layers||query.drawings)&&(!snap.production||Object.keys(snap.choice??{}).length))
    throw Error('新增组件请使用新版编辑器的母版草稿');
  const doc=current?.next??base.doc;
  const priorSources=current?.sources??w.stage?.sources??(snap.sources?.length?new Map(snap.sources):undefined);
  const change=layerProposal(doc,snap.composition,query.frame,{...query,scope},root,priorSources);
  const drawing=current?.drawing?.slice()??(w.stage?.drawing?[w.stage.drawing]:[]);
  if(change.drawings)drawing.push({files:change.drawings,components:change.components});
  const result=layerView({...base,doc},query,snap.selection,change);
  const affected=[...new Set([...(current?.affected??[]),...change.affected])];
  const signature=editSignature(query);
  const candidate=hash(JSON.stringify([base.revision,current?.candidate,signature,change.next]));
  w.proposal={candidate,revision:base.revision,frame:result.frame,requested:current?.requested??query.scope,
    scope:change.pinned,next:change.next,drawing,sources:change.sources??priorSources,affected,
    changes:[...(current?.changes??[]),...change.changes??[]],signature:current?undefined:signature};
  return {...result,candidate,affected};
}

// One mailbox per editor, never choose a target from focus or window order.
export function createHub(studios){
  const windows=new Map(),owners=new WeakMap();
  const fresh=()=>[...windows.values()].filter(w=>Date.now()-w.last<8000&&studios.get(w.binding.token)===w.binding);
  function poll(binding,body){
    const {windowId,composition,reply}=body;
    if(!/^[a-f0-9-]{36}$/.test(windowId)||typeof composition!=='string')throw Error('无效编辑窗口');
    const key=binding.token+windowId;
    // A reloaded editor replaces its old mailbox immediately. A delayed poll
    // cannot revive that mailbox or receive work for the new page.
    const owner=owners.get(binding),epoch=body.editorEpoch;
    if(owner||epoch!==undefined){
      if(!Number.isSafeInteger(epoch)||epoch<1||owner&&(epoch<owner.epoch||epoch===owner.epoch&&owner.key!==key))
        return {};
      if(owner&&epoch>owner.epoch){
        const stale=windows.get(owner.key);
        if(stale){
          stale.expired=true;
          stale.pending?.reject(Error('编辑窗口已刷新，请重新读取'));
          windows.delete(owner.key);
        }
      }
      if(!owner||epoch>owner.epoch)owners.set(binding,{key,epoch});
    }
    for(const [k,w] of windows)if(!w.pending&&!w.running&&Date.now()-w.last>120000)windows.delete(k);
    const w=windows.get(key)??{binding,windowId};
    windows.set(key,w);Object.assign(w,{last:Date.now(),composition,dirty:!!body.dirty});
    const p=w.pending;
    if(!p)return {};
    if(reply?.id===p.id){
      if(reply.error)p.reject(Error(reply.error));else p.resolve(reply);
      return {};
    }
    if(p.delivered)return {};
    p.delivered=true;
    return {id:p.id,...p.message};
  }
  function rpc(w,message){
    if(w.expired)throw Error('编辑窗口已刷新，请重新读取');
    if(w.pending)throw Error('窗口正在处理另一项请求，请重新读取');
    return new Promise((resolve,reject)=>{
      const done=fn=>v=>{clearTimeout(timer);delete w.pending;fn(v)};
      const timer=setTimeout(()=>done(reject)(Error('窗口未确认，请重新读取状态后再操作')),
        message.type==='apply'||message.drawing||message.sounds?90000:6500);
      w.pending={id:randomUUID(),message,resolve:done(resolve),reject:done(reject)};
    });
  }
  async function dispatch(req,signal){
    const open=fresh();
    const projects=[...new Map([...studios.values()].filter(b=>b.ready).map(b=>[b.project.id,b.project])).values()];
    if(req.method==='projects')return projects.map(({id,name})=>({id,name,windows:open.filter(w=>w.binding.project.id===id).map(({windowId,composition,dirty})=>({windowId,composition,dirty}))}));
    if(Object.hasOwn(projectViewDefinitions,req.method)){
      const project=req.project?projects.find(item=>item.id===req.project):projects.length===1?projects[0]:undefined;
      if(!project)throw Error('请列出工程并指定唯一的工程 project');
      const view=createProjectWorkspaceView({root:project.root,agentCwd:project.root});
      const {method:ignoredMethod,project:ignored,mcpTrusted:transportOnly,...args}=req;
      return view.execute(req.method,args);
    }
    const project=req.method==='selection'&&!req.project&&open.length===1?open[0].binding.project:projects.find(p=>p.id===req.project);
    if(req.method==='selection'&&!req.project&&open.length!==1)throw Error('请列出工程并指定唯一的窗口和工程');
    if(!project)throw Error('指定工程未在 VidBricks 中打开');
    const candidates=open.filter(w=>w.binding.project.id===project.id).filter(w=>!req.windowId||w.windowId===req.windowId);
    if(candidates.length!==1)throw Error('请列出工程并指定在线编辑窗口 windowId');
    const w=candidates[0];
    const previous=w.running;
    const slot=Promise.withResolvers();
    w.running=slot.promise;
    try{
      if(previous)await previous;
      signal?.throwIfAborted();
      const production=req.method.startsWith('video_');
      const snap=await rpc(w,{type:'snapshot',includeArt:production||req.method==='preview'});
      if(snap.composition!==w.composition||req.composition&&req.composition!==snap.composition)throw Error('合成已切换');
      const root=project.root;
      if(readRefinement(root)?.revision!==snap.base)throw Error('磁盘已变化，请在 VidBricks 确认草稿后重新载入');
      signal?.throwIfAborted();
      const run=()=>draftRequest(root,w,snap,req,signal,message=>rpc(w,message),project);
      if(!snap.sounds?.length)return await run();
      const {withSoundTickets}=await import('../runtime/staged-sound.mjs');
      return await withSoundTickets(root,snap.manifest,snap.sounds,run);
    }finally{slot.resolve();if(w.running===slot.promise)delete w.running;}
  }
  return {poll,dispatch};
}

// Both a live window and a pinned private task use the same transaction.
export async function draftRequest(root,w,snap,req,signal,apply,project={id:w.windowId}){
  const production=req.method.startsWith('video_');
  const query={...req,composition:snap.composition,frame:req.frame??(req.candidate&&req.method!=='selection'?w.proposal?.frame:undefined)??snap.frame};
  let current,base;
  if(!production||req.candidate!==undefined){
    base=layerSnapshot(root,{...query,frame:snap.frame??0},undefined,{...snap,stamp:[project.id,w.windowId,snap.base,snap.generation,snap.version,snap.choice]});
    if(w.stage){
      const {snapshotStamp,releaseDraft}=await import('./live-production.mjs');
      if(w.stage.stamp!==snapshotStamp(snap,base.doc.manifest)){
        releaseDraft(w);delete w.stage;delete w.proposal;
        throw Error('窗口已变化，请重新读取图层');
      }
      base.doc={manifest:w.stage.manifest,values:w.stage.values??snap.values};
      base.scene=base.doc.manifest.compositions.find(c=>c.id===snap.composition);
    }
    if(w.proposal&&base.revision!==w.proposal.revision)delete w.proposal;
    if(req.candidate!==undefined){
      if(!w.proposal||req.candidate!==w.proposal.candidate)throw Error('精修候选已变化，请重新预览');
      current=w.proposal;
    }
  }
  if(!production){
    const effective=current?.next?.manifest?.compositions.find(c=>c.id===snap.composition)??base.scene;
    const duration=effective.timing?.duration??effective.duration;
    if(req.frame===undefined)query.frame=Math.min(query.frame??0,duration-1);
    if(!Number.isSafeInteger(query.frame)||query.frame<0||query.frame>=duration)throw Error('合成帧越界');
    base.frame=query.frame;
  }
  if(production){
    const {liveProduction}=await import('./live-production.mjs');
    return await liveProduction(root,w,snap,req,apply,signal,current);
  }
  const info={project:project.id,windowId:w.windowId,dirty:snap.dirty,selection:snap.selection};
  if(req.method==='selection'){
    const doc=current?.next??base.doc,scene=doc.manifest.compositions.find(c=>c.id===snap.composition);
    return {...info,...selectedContext({scene,doc},snap.selection),revision:base.revision,composition:snap.composition,frame:query.frame,
      ...(current?{candidate:current.candidate}:{}),scope:current?.scope??(snap.selection?.length?{kind:'selection',ids:snap.selection}:{kind:'all'})};
  }
  if(req.method==='layers'){
    const result=layerView(current?{...base,doc:current.next}:base,query,snap.selection);
    return {...result,...info,...(current?{candidate:current.candidate}:{}),
      ...(req.selectedOnly?{scope:{kind:'selection',ids:snap.selection}}:{})};
  }
  if(req.revision!==base.revision)throw Error('工程已变化，请先重新读取图层');
  if(req.method==='preview'){
    const {watchPrecision,windowEdit,recordPreview,ensureDraft}=await import('./live-production.mjs');
    const draftLedgerForPreview=ensureDraft(w,snap,snap.manifest??readProjectManifest(root)).ledger;
    requireDesign(authoring(draftLedgerForPreview,snap.composition));
    return recordPreview(root,w,snap,async()=>{
      const edit=query.workFile!==undefined||query.fileRevision!==undefined?await windowEdit(w,snap.composition,query,signal):query;
      w.checkAccess?.();
      requireDesign(authoring(draftLedgerForPreview,snap.composition));
      const result=preview(w,snap,root,base,edit,current);
      return watchPrecision(root,w,snap,{...result,...info},signal);
    });
  }
  if(req.method!=='apply')throw Error('未知应用操作');
  if(current){
    if(['action','operations','ids','target','inheritTime','scope','layers','components','drawings'].some(k=>req[k]!==undefined))
      throw Error('应用精修候选仅需 revision 和 candidate，请勿附带修改');
  }else if(w.proposal?.signature!==editSignature(query))throw Error('提议已变化，请重新预览相同的操作');
  const {draftLedger}=await import('./live-production.mjs');
  const ledger=draftLedger(w),task=authoring(ledger,snap.composition);
  assertDelivery(task,ledger?.plan(snap.composition),w.proposal.candidate);
  const {next,drawing}=w.proposal;
  checkTaskMedia(task,next.manifest.compositions.find(s=>s.id===snap.composition),next.values);
  if(!w.stage&&(task.delivery?.output||motionRequested(effectiveBrief(task)))){
    const {inCopy}=await import('../runtime/trial.mjs');
    await inCopy(root,next,dir=>checkOutput(dir,snap.composition,task.delivery?.output,{task,ledger,signal}),[],w.proposal.sources);
  }
  const affected=w.proposal.affected??[];
  const changes=w.proposal.changes??[];
  const drawingPaths=Array.isArray(drawing)?drawing.flatMap(item=>Object.keys(item.files??{})):Object.keys(drawing?.files??{});
  const checkpoint=await captureApplyCheckpoint(root,{paths:['vidbricks-project.json','vidbricks-refine.json',...drawingPaths],signal,name:'画布应用前自动保存',fast:true});
  let ack;
  if(w.stage){
    const {applyWindow}=await import('./live-production.mjs');
    ack=await applyWindow(root,w,snap,signal,next,w.proposal.sources,drawing.length?drawing:undefined,message=>{
      if(next!==w.proposal?.next)throw Error('精修提案已变化');
      return apply(message);
    });
  }else ack=await apply({type:'apply',generation:snap.generation,composition:snap.composition,base:snap.base,
    values:next.values,manifest:next.manifest,...(drawing.length?{drawing}:{})});
  if(!ack.applied)throw Error('窗口未接受精修提案');
  if(w.stage){
    const {releaseDraft}=await import('./live-production.mjs');
    releaseDraft(w);delete w.stage;
  }
  delete w.proposal;
  return {applied:true,project:project.id,windowId:w.windowId,saved:false,checkpoint:ack.checkpoint??checkpoint,
    ...(ack.checkpoint?{backupCheckpoint:checkpoint}:{}),affected,
    changes:changes.map(change=>({...change,path:Array.isArray(change.path)?change.path:change.path??change.name}))};
}
