import {isDeepStrictEqual} from 'node:util';
import {proposal} from '../runtime/src/guard.mjs';
import {atPath,differences} from './changes.mjs';
import {editLayers} from './layers.mjs';
import {eventFrame} from './timing.mjs';
import {validateRefinement} from './refine-store.mjs';

// Reconstruct the editor operations, never apply a raw file patch. The layer
// container is created on the first edit, even when components is empty.
function operations(scene,values,next){
  const {id}=scene;
  const before=next?.layers?.[id]&&!values.layers?.[id]?editLayers(scene,values,{}):values;
  const ops=[],layers=new Map(),components=new Map(),events=new Set();
  const fields=(map,target)=>{
    if(!map.has(target))map.set(target,{});
    return map.get(target);
  };
  for(const {path,value,remove} of differences(before,next)){
    const [group,key,property,target,attr,...nested]=path;
    const unsupported=()=>{throw Error('无法独立重放 '+path.join(' / ')+'，仅可预览。可在工作副本中调整后重试。');};
    if(path.some(k=>!k||['__proto__','constructor','prototype'].includes(k)))unsupported();
    if(group==='positions'&&!property)ops.push({op:'position',id:key,value:remove?[0,0]:value});
    else if(group==='scales'&&!property)ops.push({op:'scale',id:key,value:remove?100:value});
    else if(['scalesX','scalesY'].includes(group)&&!property){
      // A uniform scale writes both axes, so replay only independent axes.
      const uniform=next.scales?.[key]??100;
      if((remove?100:value)!==uniform||uniform===(values.scales?.[key]??100))
        fields(layers,key)[group==='scalesX'?'scaleX':'scaleY']=remove?uniform:value;
    }else if(group==='content'&&['asset','color','text'].includes(property)&&!target)
      ops.push({op:property,id:key,value:remove?null:value});
    else if((group==='timing'||group==='landings')&&key&&!property){
      const matches=scene.timing?.events?.filter(e=>(group==='timing'?e.id:e.legacyKey)===key);
      if(matches?.length!==1)unsupported();
      events.add(matches[0]);
    }else if(group==='layers'&&key===id&&target&&attr){
      if(property==='components'&&!nested.length){
        fields(components,target)[attr]=remove?null:value;
      }else if(property==='edits'){
        const edit=fields(layers,target);
        if(attr==='props'&&nested.length===1)(edit.props??={})[nested[0]]=remove?null:value;
        else if(['animation','typography'].includes(attr)&&nested.length){
          const item=atPath(next,path.slice(0,5));
          if(item===undefined)unsupported();
          edit[attr]=item;
        }
        else if(!nested.length&&!remove&&!['locked','protect','deleted','parentId','source'].includes(attr))
          edit[attr]=value;
        else unsupported();
      }else unsupported();
    }else unsupported();
  }
  for(const event of events)ops.push({op:'frame',id:event.id,
    value:eventFrame(next,event,event.legacyKey?next.landings?.[event.legacyKey]:undefined)});
  for(const [id,value] of components)ops.push({op:'component',id,value});
  for(const [id,value] of layers)ops.push({op:'layer',id,value});
  return ops;
}

// Both the standalone edit and its merge with a tool proposal must reproduce
// the complete target. Unknown changes never ride along with a valid edit.
export function replayRefinement({registry,doc,scene,frame,scope,next,base,merge}){
  if(!registry||!isDeepStrictEqual(doc.manifest,next.manifest))
    throw Error('原生文件中的工程结构或组件依赖无法独立验证，仅可预览。可保留源码并从工作稿继续编辑。');
  const ops=operations(scene,doc.values,next.values);
  const replay=(original,target)=>{
    const result=proposal(registry,original,scene.id,frame,scope,ops);
    if(result.conflicts.length)throw Error(result.conflicts.join('、')+'，仅可预览。');
    if(result.outside.length)throw Error('以下图层超出授权范围，仅可预览。'+result.outside.join('、'));
    // The editor omits neutral offsets and scales on save. Normalize only
    // the replay, never the incoming file. The final comparison stays exact.
    if(result.next&&!isDeepStrictEqual(result.next.values,target.values))
      result.next={...result.next,values:validateRefinement(result.next.values)};
    return result;
  };
  const checked=replay(doc,next);
  if(!checked.next||!isDeepStrictEqual(checked.next,next))
    throw Error('原生修改与授权范围或编辑器的实际结果不一致，仅可预览。');
  if(!base.next)return checked;
  if(!merge)throw Error('当前入口无法合并两份提案，原生文件另存待核对。');
  const combined=merge(scene.id,doc,base.next,next);
  const merged=replay(base.next,combined);
  if(!isDeepStrictEqual(combined,merged.next))throw Error('两份提案不能独立重放，原生文件另存待核对。');
  return {next:combined,changes:[...base.changes??[],...merged.changes],
    affected:base.affected&&[...new Set([...base.affected,...merged.affected])]};
}
