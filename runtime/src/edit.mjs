import {applyRefineOperations} from '../../src/refine-operations.mjs';
import {supportsField} from './effects.mjs';
import {bindScene,validateProject,sourceOffsetLimit} from './contract.mjs';

// Only the migration path opts into per-field null resets. Recheck against
// the intermediate draft so a lock or a copy earlier in the batch is honored.
export function editProject(registry,manifest,values,sceneId,frame,operations,directTarget=false,allowUnchanged=false) {
  const current = validateProject(registry,manifest,values).get(sceneId);
  if (!current) throw Error('未知合成 '+sceneId);
  const scene = manifest.compositions.find(item=>item.id===sceneId);
  if(Array.isArray(operations))operations=operations.map(op=>{
    if(op?.op!=='layer'||!op.value?.effect)return op;
    const {effect,...rest}=op.value;
    const found=manifest.resources?.portable?.find(t=>t.effect&&t.hash===effect.id);
    if(!found)throw Error('未找到工程效果');
    const params=effect.params??{};
    if(Object.keys(params).some(k=>!['duration','delay','strength','color','count','seed','cycles','squash','loop'].includes(k)))throw Error('未知效果参数');
    for(const key of Object.keys(params))if(!supportsField(found.effect,key))throw Error('效果未使用参数 '+key);
    return {...op,value:{...rest,effects:[...(current.graph.nodes.get(op.id)?.effects??[]),{...found.effect,...params}]}};
  });
  const result = applyRefineOperations(values,operations,{
    scene,frame,directTarget,allowUnchanged,objects:current.graph.all,events:scene.timing?.events??[],
    positionVersion:manifest.positionVersion,allowPropReset:true,
    validateOperation(operation,draft) {
      (draft===values?current:bindScene(registry,scene,draft)).validateOperation(operation);
    }
  });
  const updated=validateProject(registry,manifest,result.values).get(sceneId);
  for(const {op,id} of operations)if(op==='asset'){
    const row=updated.graph.nodes.get(id);
    if(row?.audio&&row.props?.trimBefore>sourceOffsetLimit(row,scene.fps))
      throw Error('起播位置超过新音源时长，请同时调小源偏移。');
  }
  return result;
}
