import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {examine} from '../scripts/desktop/audit.mjs';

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
