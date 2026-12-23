import {inspectChanges,rangeValues,scopeFor} from '../runtime/src/guard.mjs';
import {selectionCandidate} from '../runtime/selection-candidate.mjs';
import {unitWarnings} from '../runtime/requirement-evidence.mjs';
import {layerGraph,layerFrame,sampleLayer} from './layers.mjs';
import {applyRefineOperations} from './refine-operations.mjs';
import {validateRefinement,saveRefinement} from './refine-store.mjs';
import {readWorkspace} from './project-workspace.mjs';
import {hash,projectText} from './files.mjs';

const file='vidbricks-refine.json',plan='vidbricks-project.json';
export function layerSnapshot(root,request={},workspace,live){
  const read=name=>workspace?workspace.read(name):readWorkspace(root,name);
  const before=live?JSON.stringify(live.values):read(file),manifest=live?.manifest?JSON.stringify(live.manifest):read(plan);
  const spec=JSON.parse(manifest),scene=spec?.compositions?.find(c=>!request.composition||request.composition===c.id);
  if(!before||scene?.layerVersion!==1)throw Error('请选择已接入图层的合成');
  const revision=hash(JSON.stringify([manifest,before,scene.id,live?.stamp]));
  const frame=request.frame??0;
  if(!Number.isSafeInteger(frame)||frame<0||frame>=(scene.duration??scene.timing?.duration))throw Error('合成帧越界');
  return {revision,frame,scene,before,doc:{manifest:spec,values:validateRefinement(JSON.parse(before))}};
}

// Resolve both the legacy top-level arrangement and structured operations through
// the editor's scope/lock checks. A bounded edit may change only scene.regions.
export function layerProposal(doc,id,frame,request,directory,priorSources){
  const {manifest,values}=doc,{ids=[],action,target,inheritTime,scope}=request;
  const {layers,components,drawings}=request;
  if(action&&(request.operations||layers))throw Error('每次仅可提交一类操作');
  if(action&&(!Array.isArray(ids)||!ids.length||!ids.every(id=>typeof id==='string')))throw Error('缺少图层 ID');
  const operations=action?[{op:'arrange',id:ids[0],value:{ids,action,target,inheritTime}}]:request.operations;
  if(!operations&&!layers)throw Error('缺少修改指令');
  if(drawings&&(Object.keys(drawings).length>64||Object.values(drawings).reduce((n,s)=>n+Buffer.byteLength(s),0)>1500000))
    throw Error('绘制模块最多 64 个、合计 1.5 MB');
  if(scope!==undefined&&(!scope||!['all','selection','range','shot'].includes(scope.kind)||
    (scope.kind!=='selection'&&scope.ids!==undefined)||(scope.kind==='selection'&&scope.targets!==undefined)||
    (scope.kind!=='range'&&(scope.from!==undefined||scope.to!==undefined))))
    throw Error('selection 用 ids，range 用 from、to 和可选 targets，shot 用可选 targets');
  const scene=manifest.compositions.find(s=>s.id===id);
  const modern=manifest.runtimeVersion===1;
  const resolved=scopeFor(scene,values,scope,frame);
  if(!modern&&(layers||components||drawings||['range','shot'].includes(resolved.kind)))throw Error('旧版工程仅支持整轨修改，请先迁移工程');
  const at=Math.max(resolved.from,Math.min(resolved.to-1,frame));
  const result=modern?selectionCandidate({directory,doc,id,at,options:scope,answer:{operations,layers,components},files:drawings,priorSources}):
    {scope:resolved,...inspectChanges(scene,values,resolved,operations)};
  if(result.conflicts.length||result.outside.length)
    throw Error([...result.conflicts,...result.outside.map(id=>'范围外 '+id)].join('、'));
  if(!modern){
    const edits=applyRefineOperations(values,operations,{scene,directTarget:true,objects:layerGraph(scene,values).all,
      events:scene.timing?.events??[],frame,positionVersion:manifest.positionVersion});
    result.next={manifest,values:edits.values};
    result.changes=edits.changes;
  }
  const next={manifest:result.next.manifest,values:validateRefinement(result.next.values)};
  if(next.manifest!==manifest)projectText(next.manifest);
  projectText(next.values);
  const part=next.manifest.compositions.find(s=>s.id===id);
  const warnings=unitWarnings(part,next.values,result.affected,at);
  // Keep a shot bound to its original frame interval across playhead changes.
  const pinned=result.nextScope??(scope?.kind==='shot'?{...scope,kind:'range',from:resolved.from,to:resolved.to}:scope);
  return {...result,next,pinned,warnings:warnings.length?warnings:undefined};
}

export function layerView(snapshot,request,selection,change){
  const {revision,scene,doc}=snapshot;
  const current=change?.next??doc;
  const frame=change?Math.max(change.scope.from,Math.min(change.scope.to-1,snapshot.frame)):snapshot.frame;
  const describe=(source,options)=>{
    const currentScene=source.manifest.compositions.find(s=>s.id===scene.id);
    return describeLayers(currentScene,rangeValues(currentScene,source.values,frame),frame,options,selection);
  };
  const result=describe(current,change?{}:request);
  if(change&&request.changesOnly===true&&request.operations&&!request.action){
    // Use the same snapshot for both passes. Reordered or added rows need the full tree.
    const original=describe(doc,{}).rows;
    if(original.length===result.rows.length&&original.every((row,i)=>row.id===result.rows[i].id)){
      const changed=result.rows.filter((row,i)=>JSON.stringify(row)!==JSON.stringify(original[i]));
      if(changed.length&&changed.length<original.length){
        result.changesOnly=true;
        result.total=original.length;
        result.rows=changed;
      }
    }
  }
  const resources=current.manifest.resources?.portable?.slice(0,80).map(t=>({id:t.hash,name:t.name,kind:t.effect?'effect':'component'}));
  return {revision,...(resources?.length?{resources}:{}),composition:scene.id,
    ...(scene.animationVersion?{animationVersion:scene.animationVersion}:{}),frame,preview:!!change,
    ...(change?{affected:change.affected,scope:change.pinned,losses:change.losses,warnings:change.warnings}:{}),...result};
}

function stageLayers(workspace,doc,change){
  const {manifest,values}=change.next;
  return workspace.batch(()=>{
    for(const [name,source] of change.sources??[]){
      const prior=workspace.read(name);
      if(prior===source)continue;
      if(prior!==null)throw Error('已有同名绘制文件且内容不同，请更换组件名称 '+name);
      workspace.stage(name,source);
    }
    let result;
    if(manifest!==doc.manifest)result=workspace.stage(plan,projectText(manifest));
    if(!result||JSON.stringify(values)!==JSON.stringify(doc.values))result=workspace.stage(file,projectText(values));
    return {...result,affected:change.affected,scope:change.pinned,losses:change.losses,warnings:change.warnings};
  });
}

export function layerRequest(root,request={},workspace,live){
  const snapshot=layerSnapshot(root,request,workspace,live);
  if(!request.action&&!request.operations&&!request.layers)return layerView(snapshot,request,live?.selection);
  const {doc,scene,revision,frame,before}=snapshot;
  if(request.revision!==revision)throw Error('工程已变化，请先重新读取图层');
  const sources=workspace&&request.drawings?new Map(workspace.proposal().filter(f=>f.name.startsWith('src/')).map(f=>[f.name,f.after])):undefined;
  const change=layerProposal(doc,scene.id,frame,request,root,sources);
  const {manifest,values}=change.next;
  const updated=manifest!==doc.manifest;
  if(live&&request.apply===true)return change.next;
  if(workspace)return stageLayers(workspace,doc,change);
  if(change.sources&&request.apply===true)throw Error('绘制提案需在工作区检查后应用');
  if(request.apply===true)return saveRefinement(root,{revision:hash(before),values},
    updated?{expected:doc.manifest,manifest}:undefined);
  return layerView(snapshot,request,live?.selection,change);
}

// The standalone CLI has no window. Keep its entire trial in memory, and
// compare exactly the bytes to be applied, including a generated TSX tree.
export async function layerCommand(root,request){
  if(!request.drawings&&!request.frames)return layerRequest(root,request);
  const base=layerSnapshot(root,request);
  if(request.revision!==base.revision)throw Error('工程已变化，请先重新读取图层');
  const change=layerProposal(base.doc,base.scene.id,base.frame,request,root);
  const view=layerView(base,request,undefined,change);
  const {createWorkspace}=await import('./project-workspace.mjs');
  const workspace=createWorkspace(root);
  stageLayers(workspace,base.doc,change);
  if(change.sources){
    const {checkDrawings}=await import('./check-drawings.mjs');
    const {withCandidate}=await import('../runtime/observations.mjs');
    await withCandidate(root,workspace,checkDrawings);
  }
  if(request.frames){
    const {observe}=await import('./agent-observe.mjs');
    const query={composition:base.scene.id,frames:request.frames,maxEdge:request.maxEdge};
    const signal=AbortSignal.timeout(120000);
    const before=await observe(root,'video_frames',query,signal,{doc:base.doc});
    const after=await observe(root,'video_frames',query,signal,{doc:change.next,sources:change.sources});
    view.comparison={before:before.content,after:after.content};
  }
  if(request.apply){
    if(layerSnapshot(root,request).revision!==base.revision)throw Error('检查期间工程已变化，请重新预览');
    view.applied=workspace.apply();
  }
  return view;
}

function describeLayers(scene,values,frame,request,selection){
  const graph=layerGraph(scene,values),{nodes}=layerFrame(graph,values,frame);
  const rows=[];
  const {query='',selectedOnly=false,offset=0,limit,summary=false}=request;
  const paged=!!(query||selectedOnly||limit!==undefined||request.offset!==undefined);
  if(typeof query!=='string'||query.length>200||!Number.isSafeInteger(offset)||offset<0||
    limit!==undefined&&(!Number.isSafeInteger(limit)||limit<1||limit>100)||
    typeof summary!=='boolean'||typeof selectedOnly!=='boolean')throw Error('图层查询参数无效');
  if(selectedOnly&&!Array.isArray(selection))throw Error('仅在线编辑窗口支持选区查询');
  const selected=selectedOnly?new Set(selection):null;
  const search=query.toLowerCase();
  let total=0;
  function include({id,name,component}){
    if(selected&&!selected.has(id))return false;
    if(search&&![id,name,component].some(v=>v?.toLowerCase().includes(search)))return false;
    const index=total++;
    return !paged||index>=offset&&rows.length<(limit??50);
  }
  function visit(parent){for(const n of [...(graph.children.get(parent)??[])].reverse()){
    if(n.removed)continue;
    const {id,name,component,protect,typography,group,parentId,source,audio,anchorId,disabled,hidden,cutIn,cutOut,visible,tr,props,keys,alpha,content}=nodes.get(n.id);
    if(!include({id,name,component})){visit(id);continue;}
    if(summary){
      rows.push({id,name,component,group,parentId,editGroup:n.editGroup,anchorId,disabled,hidden,visible,protect,pivot:tr.pivot,scale:tr.scale,scaleX:tr.scaleX??tr.scale,scaleY:tr.scaleY??tr.scale,alpha,keyCount:keys?.length??0});
      visit(id);
      continue;
    }
    const timing=scene.animationVersion===1?{
      timeMode:n.clock?.mode,animation:n.animation,sync:n.sync,motion:nodes.get(n.id).motion,
      period:n.period,sourceFrame:nodes.get(n.id).time,shift:n.shift??0,in:n.in,out:n.out
    }:{};
    // The world transform and alpha are multipliers. Edits use percentage
    // channels sampled before ancestors, entrance effects and gain.
    const pose=sampleLayer(n,values,frame,nodes.get(id).time);
    const local={position:[pose.x,pose.y],scale:n.scalable?pose.scale:undefined,scaleX:n.scalable?pose.scaleX:undefined,scaleY:n.scalable?pose.scaleY:undefined,opacity:pose.opacity};
    rows.push({id,name,component,editGroup:n.editGroup,family:n.family,order:n.order,size:n.size,local,
      protect,typography,...timing,group,parentId,source,audio,anchorId,disabled,hidden,cutIn,cutOut,
      visible,pivot:tr.pivot,scale:tr.scale,scaleX:tr.scaleX??tr.scale,scaleY:tr.scaleY??tr.scale,alpha,content:content&&{...content,...values.content?.[id]},props,keys});
    visit(id);
  }}
  visit(undefined);
  return {...(paged?{total,offset,...(offset+rows.length<total?{next:offset+rows.length}:{})}:{}),...(summary?{summary:true}:{}),rows};
}
