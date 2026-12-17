import {applyRefineOperations} from '../../src/refine-operations.mjs';
import {bindScene,validateProject} from './contract.mjs';

// Only the migration path opts into per-field null resets. Recheck against
// the intermediate draft so a lock or a copy earlier in the batch is honored.
export function editProject(registry,manifest,values,sceneId,frame,operations) {
  const current = validateProject(registry,manifest,values).get(sceneId);
  if (!current) throw Error('未知合成 '+sceneId);
  const scene = manifest.compositions.find(item=>item.id===sceneId);
  const result = applyRefineOperations(values,operations,{
    scene,frame,objects:current.graph.all,events:scene.timing?.events??[],
    positionVersion:manifest.positionVersion,allowPropReset:true,
    validateOperation(operation,draft) {
      (draft===values?current:bindScene(registry,scene,draft)).validateOperation(operation);
    }
  });
  validateProject(registry,manifest,result.values);
  return result;
}
