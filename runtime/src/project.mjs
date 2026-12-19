import {checkDeliveryScene} from './delivery-check.mjs';
import {projectView,axes} from './editions.mjs';
// Filesystem boundary for the migration sample. Keep the version table in
// the manifest and retain the existing revision and size checks on save.
import {checkProjectContent,readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement,saveRefinement} from '../../src/refine-store.mjs';
import {stagedArt} from '../generated-art.mjs';
import {selectScene} from './scene.mjs';
import {validateProject} from './contract.mjs';

export function openProject(root,registry) {
  const manifest = readProjectManifest(root);
  const saved = readRefinement(root);
  if (!manifest || !saved) throw Error('缺少工程清单或精修数据');
  checkProjectContent(root,manifest);
  const scenes = validateProject(registry,manifest,saved.values);
  return {manifest,scenes,...saved};
}

export function saveProject(root,registry,{revision,values,manifest=readProjectManifest(root),expected}) {
  if (!manifest) throw Error('缺少工程清单');
  if (expected) {
    selectScene(manifest,manifest.compositions[0].id);
    const fixed=['entry','runtimeVersion','publicDir'];
    if(!stagedArt(root,manifest))fixed.push('art','components','agentComponents','agentBase');
    for (const key of fixed) {
      if (JSON.stringify(manifest[key])!==JSON.stringify(expected[key])) throw Error('编辑器不能替换运行时与组件源码 '+key);
    }
  }
  validateProject(registry,manifest,values);
  for(const scene of manifest.compositions){
    checkDeliveryScene(scene,values);
    const data=scene.production;
    if(!data)continue;
    const choices=axes.flatMap(axis=>(data[axis+'s']??[]).map(item=>({[axis]:item.id})));
    for(const key of Object.keys(data.mixes??{})){
      const ids=key.split('|');
      choices.push(Object.fromEntries(axes.flatMap((axis,i)=>ids[i]?[[axis,ids[i]]]:[])));
    }
    for(const choice of choices){
      const view=projectView({manifest,values},scene.id,choice);
      checkDeliveryScene(selectScene(view.manifest,scene.id),view.values);
    }
  }
  return saveRefinement(root,{revision,values},expected?{manifest,expected}:undefined);
}
