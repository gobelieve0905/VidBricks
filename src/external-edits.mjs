import {readWorkspace} from './project-workspace.mjs';
import {hash} from './files.mjs';

// Source proposals cannot prove how a drawing or asset affects locked layers.
// Structured layer edits have their own field-level validation in layerRequest.
export function externalEdits(root,workspace){
  const version=()=>[readWorkspace(root,'vidbricks-project.json'),readWorkspace(root,'vidbricks-refine.json')];
  let baseline;
  function stage(change,raw){
    const [manifest,refine]=version();
    const stamp=hash(JSON.stringify([manifest,refine]));
    if(workspace.proposal().length&&baseline&&baseline!==stamp)throw Error('工程已变化，请重新读取并生成提案');
    if(raw&&manifest){
      const doc=JSON.parse(manifest),values=JSON.parse(refine??'{}');
      const protectedRow=row=>row?.locked||row?.protect?.length;
      const guarded=doc.compositions?.some(scene=>scene.translationLocks?.length||scene.objects?.some(protectedRow)||
        Object.values(values.layers?.[scene.id]?.edits??{}).some(protectedRow));
      if(guarded)throw Error('工程含锁定或受保护图层，无法验证源码覆盖范围。请用 video_edit_layers 或在副本中修改并复验');
    }
    const result=change();
    baseline=stamp;
    return result;
  }
  function apply(){
    if(baseline&&hash(JSON.stringify(version()))!==baseline)throw Error('工程已变化，请重新读取并生成提案');
    const applied=workspace.apply();
    baseline=undefined;
    return applied;
  }
  return {stage,apply};
}
