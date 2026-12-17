import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {checkManifest,examine} from '../scripts/desktop/audit.mjs';

test('delivery audit distinguishes the historical CLI name from an engine dependency or npm alias',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'packed-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const put=(name,value)=>fs.writeFileSync(path.join(dir,name),value);
  const manifest=record=>put('package.json',JSON.stringify(record));
  manifest({name:'remotion-studio-agent',bin:{vidbricks:'./bin.mjs'}});
  put('bin.mjs',"import {layerGraph} from 'remotion-studio-agent/layers';");
  assert.equal(examine(dir,'test').manifests,1);
  manifest({devDependencies:{renamed:'npm:remotion@4.0.0'}});
  assert.throws(()=>examine(dir,'test'),/renamed/);
  manifest({optionalDependencies:{'@remotion/player':'*'}});
  assert.throws(()=>examine(dir,'test'),/player/);
  manifest({overrides:{library:{'remotion@^4':'4.0.1'}}});
  assert.throws(()=>examine(dir,'test'),/remotion@/);
  manifest({resolutions:{'**/@remotion/player':'4.0.1'}});
  assert.throws(()=>examine(dir,'test'),/player/);
  manifest({});
  put('package-lock.json',JSON.stringify({packages:{'node_modules/@remotion/compositor-win32-x64-msvc':{optional:true}}}));
  assert.throws(()=>examine(dir,'test'),/compositor/);
  put('package-lock.json','{}');
  put('bin.mjs',"await import('remotion');");
  assert.throws(()=>examine(dir,'test'),/bin.mjs/);
  put('bin.mjs','');
  fs.mkdirSync(path.join(dir,'docs/vidbricks.local'),{recursive:true});
  assert.throws(()=>examine(dir,'test'),/vidbricks\.local/);
});

test('published runtime, scaffold and lockfiles start with the independent editor',()=>{
  const root=path.resolve(import.meta.dirname,'..');
  for(const file of ['package.json','package-lock.json','starter/dependency-lock.json',
    'runtime/package.json','runtime/package-lock.json','scripts/render/package.json','scripts/render/package-lock.json']){
    checkManifest(path.join(root,file));
  }
  const plan=JSON.parse(fs.readFileSync(path.join(root,'starter/remotion-agent-project.json')));
  assert.equal(plan.runtimeVersion,1);
  assert(plan.compositions.every(c=>c.layerEntry==='src/Stage.tsx'));
  for(const name of ['src','runtime/src','starter','plugins']){
    assert(examine(path.join(root,name),name).checkedText>0);
  }
});
