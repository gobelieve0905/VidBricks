import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {buildIdentity,describeBuild} from '../build-identity.mjs';

test('T11.1 同版本不同构建与模块可区分，诊断只含公开信息',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-private-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const runtime=path.join(root,'agent/runtime');
  fs.mkdirSync(path.join(runtime,'src/editor'),{recursive:true});
  fs.writeFileSync(path.join(root,'agent/package.json'),'{"version":"0.5.1","private":"secret"}');
  fs.writeFileSync(path.join(runtime,'editor.mjs'),'test');
  const first=buildIdentity(runtime);
  fs.writeFileSync(path.join(runtime,'src/editor/notes.mjs'),'private');
  const next=buildIdentity(runtime);
  let prior=next;
  for(const file of ['generated-art.mjs','../src/agents.mjs','../src/frame-evidence.mjs','../skills/vidbricks/SKILL.md',
    '../skills/vidbricks/references/resource-selection.md','../skills/casual-game-creative-director/references/quality-review.md']){
    const target=path.join(runtime,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    for(const text of ['initial','changed']){
      fs.writeFileSync(target,text);
      const current=buildIdentity(runtime);
      assert.notEqual(current.build,prior.build);
      prior=current;
    }
  }
  fs.writeFileSync(path.join(runtime,'private.json'),'user content');
  assert.deepEqual(buildIdentity(runtime),prior);
  assert.deepEqual(prior.modules.slice(-3),['author','agents','skill']);
  assert.equal(next.version,first.version);
  assert.notEqual(next.build,first.build);
  assert.deepEqual(first.modules,['host']);
  assert.equal(next.source,'desktop');
  assert.match(describeBuild(next,2),/p2.*notes/);
  assert.doesNotMatch(describeBuild(next,2),/secret|private|Users|[\\:]/);
});
