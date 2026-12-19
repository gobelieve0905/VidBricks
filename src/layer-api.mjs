import {linkedOperations} from '../runtime/src/editions.mjs';
import {inspectChanges,scopeFor} from '../runtime/src/guard.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {editProject} from '../runtime/src/edit.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {arrangeLayers,layerGraph,layerFrame,groupLayers,editLayers} from './layers.mjs';
import {applyRefineOperations} from './refine-operations.mjs';
import {validateRefinement,saveRefinement} from './refine-store.mjs';
import {readWorkspace} from './project-workspace.mjs';
import {hash} from './files.mjs';

const file='vidbricks-refine.json';
export function layerRequest(root,request={},workspace,live){
  const read=name=>workspace?workspace.read(name):readWorkspace(root,name);
  const before=live?JSON.stringify(live.values):read(file),manifest=live?.manifest?JSON.stringify(live.manifest):read('vidbricks-project.json');
  const spec=JSON.parse(manifest),scene=spec?.compositions?.find(c=>!request.composition||request.composition===c.id);
  if(!before||scene?.layerVersion!==1)throw Error('请选择已接入图层的合成');
  const revision=hash(JSON.stringify([manifest,before,scene.id,live?.stamp]));
  const frame=request.frame??0;
  if(!Number.isSafeInteger(frame)||frame<0||frame>=(scene.duration??scene.timing?.duration))throw Error('合成帧越界');
  let values=validateRefinement(JSON.parse(before));
  const {ids=[],action,target}=request;
  const operations=spec.runtimeVersion===1?linkedOperations(scene,request.operations):request.operations;
  if(action||operations){
    if(request.revision!==revision)throw Error('工程已变化，请先重新读取图层');
    if(spec.runtimeVersion===1){
      const scope=scopeFor(scene,values,request.scope,frame);
      if(['range','shot'].includes(scope.kind)&&(scope.from!==0||scope.to!==scene.timing?.duration))
        throw Error('此入口无法保证逐帧范围，请在编辑器中预览区间修改');
      const check=inspectChanges(scene,values,scope,operations??[{op:'arrange',value:{ids,action,target}}]);
      if(check.conflicts.length||check.outside.length)throw Error([...check.conflicts,...check.outside.map(id=>'范围外 '+id)].join('、'));
    }
    if(action&&operations)throw Error('每次仅可提交一类操作');
    if(operations&&spec.runtimeVersion===1)values=editProject(schema(spec),spec,values,scene.id,frame,operations).values;
    else if(operations)values=applyRefineOperations(values,operations,{scene,objects:layerGraph(scene,values).all,events:scene.timing?.events??[],frame,positionVersion:spec.positionVersion}).values;
    else {
      if(!Array.isArray(ids)||!ids.length||!ids.every(id=>typeof id==='string'))throw Error('缺少图层 ID');
      const graph=layerGraph(scene,values);
      if(ids.some(id=>!graph.nodes.has(id)||graph.nodes.get(id).disabled||graph.nodes.get(id).removed))throw Error('图层不存在或已锁定');
      if(action==='group')values=groupLayers(scene,values,ids).values;
      else if(action==='delete')values=editLayers(scene,values,Object.fromEntries(graph.roots(ids).map(n=>[n.id,{deleted:true}])));
      else values=arrangeLayers(scene,values,ids,action,target,{frame,inheritTime:request.inheritTime===true});
    }
    values=validateRefinement(values);layerGraph(scene,values);
    if(spec.runtimeVersion===1)validateProject(schema(spec),spec,values);
    const text=JSON.stringify(values,null,2)+'\n';
    if(Buffer.byteLength(text)>4_000_000)throw Error('精修数据过大');
    if(live&&request.apply===true)return {values};
    if(workspace)return workspace.stage(file,text);
    if(request.apply===true)return saveRefinement(root,{revision:hash(before),values});
  }
  const graph=layerGraph(scene,values),{nodes}=layerFrame(graph,values,frame);
  const rows=[];
  function visit(parent){for(const n of [...(graph.children.get(parent)??[])].reverse()){
    if(n.removed)continue;
    const {id,name,component,protect,typography,group,parentId,source,audio,anchorId,disabled,hidden,cutIn,cutOut,visible,tr,props,keys,alpha,content}=nodes.get(n.id);
    const timing=scene.animationVersion===1?{
      timeMode:n.clock?.mode,animation:n.animation,sync:n.sync,motion:nodes.get(n.id).motion,
      period:n.period,sourceFrame:nodes.get(n.id).time,shift:n.shift??0,in:n.in,out:n.out
    }:{};
    rows.push({id,name,component,protect,typography,...timing,group,parentId,source,audio,anchorId,disabled,hidden,cutIn,cutOut,
      visible,pivot:tr.pivot,scale:tr.scale,alpha,content:content&&{...content,...values.content?.[id]},props,keys});
    visit(id);
  }}
  visit(undefined);
  const resources=spec.resources?.portable?.slice(0,80).map(t=>({id:t.hash,name:t.name,kind:t.effect?'effect':'component'}));
  return {revision,...(resources?.length?{resources}:{}),composition:scene.id,...(scene.animationVersion?{animationVersion:scene.animationVersion}:{}),frame,preview:!!(action||operations),rows};
}
