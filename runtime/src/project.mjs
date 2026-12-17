// Filesystem boundary for the migration sample. Keep the version table in
// the manifest and retain the existing revision and size checks on save.
import {checkProjectContent,readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement,saveRefinement} from '../../src/refine-store.mjs';
import {validateProject} from './contract.mjs';

export function openProject(root,registry) {
  const manifest = readProjectManifest(root);
  const saved = readRefinement(root);
  if (!manifest || !saved) throw Error('缺少工程清单或精修数据');
  checkProjectContent(root,manifest);
  const scenes = validateProject(registry,manifest,saved.values);
  return {manifest,scenes,...saved};
}

export function saveProject(root,registry,{revision,values}) {
  const manifest = readProjectManifest(root);
  if (!manifest) throw Error('缺少工程清单');
  validateProject(registry,manifest,values);
  return saveRefinement(root,{revision,values});
}
