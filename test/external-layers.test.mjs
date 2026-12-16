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
 fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true});
 const w=createWorkspace(root),before=layerRequest(root);
 const change={revision:before.revision,ids:['scene:backdrop'],action:'front'};
 layerRequest(root,change,w);
 assert.equal(layerRequest(root,{},w).rows[0].id,'scene:backdrop');
 assert.deepEqual(layerRequest(root),before);w.apply();
 assert.throws(()=>layerRequest(root,{...change,apply:true}),/变化/);
 w.undo();assert.deepEqual(layerRequest(root),before);
});
