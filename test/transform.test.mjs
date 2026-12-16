import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolveTransforms} from '../src/transform.mjs';
import {readRefinement,saveRefinement,validateRefinement} from '../src/refine-store.mjs';

const objects=[{id:'group',pivot:[100,60]},{id:'child',parentId:'group',pivot:[120,70]},{id:'sibling',parentId:'group',pivot:[80,50]},{id:'other',pivot:[300,60]}];
test('group scaling preserves independent local child edits and leaves other groups alone',()=>{
  const resolved=resolveTransforms(objects,{positions:{group:[40,20],child:[10,-5]},scales:{group:150,child:125}});
  assert.deepEqual(resolved.get('group').pivot,[140,80]);
  assert.deepEqual(resolved.get('child'),{pivot:[185,87.5],x:-40,y:-43.75,scale:1.875,parentScale:1.5});
  assert.deepEqual(resolved.get('sibling').pivot,[110,65]);
  assert.deepEqual(resolved.get('other').pivot,[300,60]);
  assert.throws(()=>resolveTransforms([{id:'a',parentId:'b',pivot:[0,0]},{id:'b',parentId:'a',pivot:[0,0]}],{}),/循环/);
});
test('saving scales retains v1 values and rejects a stale write',()=>{
  const root=mkdtempSync(join(tmpdir(),'transform-store-'));
  try {
    const legacy={positions:{child:[2,4]},landings:{event:6}};
    writeFileSync(join(root,'remotion-agent-refine.json'),JSON.stringify(legacy));
    const baseline=readRefinement(root);
    assert.deepEqual(baseline.values,legacy);
    const values={...legacy,scales:{group:125}};
    assert.deepEqual(saveRefinement(root,{...baseline,values}).values,values);
    assert.deepEqual(readRefinement(root).values,values);
    assert.throws(()=>saveRefinement(root,baseline),/已被其他窗口修改/);
    assert.throws(()=>validateRefinement({...legacy,scales:{group:401}}),/超出范围/);
  } finally {rmSync(root,{recursive:true,force:true});}
});
