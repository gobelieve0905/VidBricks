import fs from 'node:fs';
import path from 'node:path';
import {legacyEngine,legacyPackage,legacyPlan,legacyRefine} from '../../src/legacy-identity.mjs';

// Restore the historical imports in the disposable copy. Production checks
// must match the exact reviewed files, never a test-only signature.
export function copyLegacyFixture(root){
  fs.cpSync(new URL('./fixtures/legacy/',import.meta.url),root,{recursive:true});
  for(const file of ['index.jsx','Stage.jsx','art.jsx']){
    const target=path.join(root,'src',file);
    const text=fs.readFileSync(target,'utf8')
      .replaceAll("'legacy-engine'","'"+legacyEngine+"'")
      .replaceAll("'vidbricks/","'"+legacyPackage+"/")
      .replaceAll('vidbricks-project.json',legacyPlan)
      .replaceAll('vidbricks-refine.json',legacyRefine)
      .replaceAll('useLegacyEnvironment','use'+legacyEngine[0].toUpperCase()+legacyEngine.slice(1)+'Environment');
    fs.writeFileSync(target,text);
  }
}
