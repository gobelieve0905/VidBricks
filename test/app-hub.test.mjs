import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createHub} from '../src/app-hub.mjs';
import {readRefinement} from '../src/refine-store.mjs';
import {setImmediate as tick} from 'node:timers/promises';

test('draft edits address one window, reject old revision and leave disk and second project unchanged',async()=>{
 const stores=new Map(),hub=createHub(stores);
 const root=fileURLToPath(new URL('../starter/',import.meta.url)),base=readRefinement(root);
 function editor(id){
  const b={project:{root,id,name:id},ready:true,token:randomUUID()};stores.set(b.token,b);
  const windowId=randomUUID(),composition='LayeredScene';let generation=1;
  let values={...base.values,positions:{'scene:title':[31,0]}};
  const poll=reply=>hub.poll(b,{windowId,composition,dirty:true,reply});poll();
  return {windowId,get:()=>values,async request(query){
   const task=hub.dispatch({project:id,windowId,...query});
   const snap=poll();assert.equal(snap.type,'snapshot');
   poll({id:snap.id,values,generation,composition,selection:['scene:title'],base:base.revision,frame:12,dirty:true});
   const guarded=task.catch(e=>e);await tick();const cmd=poll();
   if(cmd.type==='apply'){assert.equal(cmd.generation,generation++);values=cmd.values;poll({id:cmd.id,applied:true})}
   const result=await guarded;if(result instanceof Error)throw result;return result;
  }};
 }
 const a=editor('a'),b=editor('b');assert.equal((await hub.dispatch({method:'projects'})).length,2);
 const q=await a.request({method:'layers'});assert.equal(q.frame,12);assert.deepEqual(q.selection,['scene:title']);
 const selected=await a.request({method:'layers',selectedOnly:true});
 assert.deepEqual(selected.rows,q.rows.filter(row=>row.id==='scene:title'));
 assert.equal(selected.revision,q.revision);
 const edit={revision:q.revision,operations:[{id:'scene:title',op:'move',value:[10,0]}]};
 const preview=await a.request({...edit,method:'preview',summary:true,limit:1});
 assert.equal(preview.rows.length,q.rows.length);assert.equal(preview.summary,undefined);assert.equal(a.get().positions['scene:title'][0],31);
 await a.request({...edit,method:'apply'});assert.equal(a.get().positions['scene:title'][0],41);
 await assert.rejects(()=>a.request({...edit,method:'apply'}),/变化/);
 await assert.rejects(()=>b.request({...edit,method:'apply'}),/变化/);
 assert.equal(b.get().positions['scene:title'][0],31);assert.deepEqual(readRefinement(root),base);
 editor('a');await assert.rejects(()=>hub.dispatch({method:'layers',project:'a'}),/windowId/);
});
