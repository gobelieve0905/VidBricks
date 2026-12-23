import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorkspace} from '../src/project-workspace.mjs';
import {layerRequest} from '../src/layer-api.mjs';
test('external reorder is staged, reviewable, reversible and rejects stale revisions',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-order-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
 const w=createWorkspace(root),before=layerRequest(root);
 const change={revision:before.revision,ids:['scene:backdrop'],action:'front'};
 layerRequest(root,change,w);
 assert.equal(layerRequest(root,{},w).rows[0].id,'scene:backdrop');
 assert.deepEqual(layerRequest(root),before);w.apply();
 assert.throws(()=>layerRequest(root,{...change,apply:true}),/变化/);
 w.undo();assert.deepEqual(layerRequest(root),before);
});

test('局部自绘、精修值和清单一起暂存，遇到同名源码时保留原文件并回退整次暂存',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-layer-art-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const w=createWorkspace(root),before=layerRequest(root),target='cards:a:tile';
  const change={revision:before.revision,scope:{kind:'selection',ids:[target]},
    layers:[{name:'描边',kind:'drawing',anchor:target,replace:true,component:'Frame',x:35,y:40,width:21,height:23}],
    components:[{name:'Frame'}],drawings:{'drawings/art.tsx':'export default {Frame:()=> <div/>}'}};
  const receipt=layerRequest(root,change,w);
  assert.equal(receipt.pending,4);
  assert.deepEqual(layerRequest(root),before);
  const current=layerRequest(root,{},w);
  assert.equal(current.rows.find(n=>n.id===target).hidden,true);
  assert.deepEqual(current.rows.find(n=>n.id==='cards:b:tile'),before.rows.find(n=>n.id==='cards:b:tile'));
  assert(receipt.scope.ids.includes(current.rows.find(n=>n.component==='Frame').id));
  const conflict=path.join(root,w.proposal().find(file=>file.name.endsWith('/index.tsx')).name);
  w.discard();
  fs.mkdirSync(path.dirname(conflict),{recursive:true});
  fs.writeFileSync(conflict,'// retained source');
  assert.throws(()=>layerRequest(root,change,w),/同名绘制文件/);
  assert.equal(fs.readFileSync(conflict,'utf8'),'// retained source');
  assert.equal(w.proposal().length,0);
});
