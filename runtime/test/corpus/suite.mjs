import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fixture,settings} from '../creation-case.mjs';
import {compileScene} from '../../agent-scene.mjs';
import {replaceScene} from '../../src/story.mjs';
import {editLayers} from '../../../src/layers.mjs';
import {schema} from '../../src/schema.mjs';
import {proposal,rangeValues} from '../../src/guard.mjs';
import {projects,filesFor} from './projects.mjs';
import {edits} from './cases.mjs';

export const splits=['dev','validation','holdout'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const config=p=>({...settings,...p.settings});
export function inventory(){
  const ids=new Set(),prompts=new Set(),scenes=new Set();
  return projects.map(p=>{
    assert(splits.includes(p.split));
    const tasks=edits(p.id);
    for(const task of [{id:p.id,prompt:p.brief},...tasks]){
      const key=task.prompt.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu,'');
      assert(!ids.has(task.id)&&!prompts.has(key),task.id);
      ids.add(task.id);prompts.add(key);
    }
    const layout=hash(p.objects.map(({id,name,text,...rest})=>rest));
    assert(!scenes.has(layout),p.id);
    scenes.add(layout);
    return {id:p.id,split:p.split,layers:p.objects.length,hash:hash([p,config(p),filesFor(p),tasks])};
  });
}

// Compile a fresh working copy. The model-facing request and scoring key stay separate.
export async function withProject(p,run){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-samples-'));
  try{
    const base=fixture(dir,false),files=filesFor(p);
    for(const file of ['gel-0.svg','gel-1.svg','gel-2.svg','hit.wav'])fs.unlinkSync(path.join(dir,'public',file));
    fs.mkdirSync(path.join(dir,'public/art'));
    files.forEach(({path:file},i)=>fs.writeFileSync(path.join(dir,'public',file),
      '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><circle cx="48" cy="48" r="45" fill="hsl('+i*11+',60%,45%)"/></svg>'));
    const scene=compileScene({objects:structuredClone(p.objects)},{id:base.id,settings:config(p),files,brief:''}).scene;
    assert.equal(scene.objects.length,p.objects.length);
    const doc=replaceScene(base.doc,base.id,scene);
    const generation={prompt:p.brief,settings:config(p),files};
    for(const [name,value] of Object.entries({project:doc.manifest,refine:doc.values})){
      fs.writeFileSync(path.join(dir,'vidbricks-'+name+'.json'),JSON.stringify(value));
    }
    return await run({doc,scene,generation,dir,blank:base.doc});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

export function request({doc,scene},task){
  const {lock,protect,selection,range}=task;
  const scope=selection?{kind:'selection',ids:selection}:range?{kind:'range',from:range[0],to:range[1]}:{kind:'all'};
  const values=lock||protect?editLayers(scene,doc.values,{[lock??protect]:lock?{locked:true}:{protect:['style']}}):doc.values;
  return {action:'refine',prompt:task.prompt,doc:{manifest:doc.manifest,values},id:scene.id,frame:task.frame??range?.[0]??12,scope};
}

export function check(body,task,answer){
  const {doc,id,frame,scope}=body;
  const before=hash(doc);
  if(task.expected==='clarify'){
    assert(!answer.operations?.length&&answer.reason?.trim(),task.id);
    return;
  }
  const apply=ops=>proposal(schema(doc.manifest),doc,id,frame,scope,ops);
  const result=apply(answer.operations);
  assert.deepEqual([...result.affected].sort(),task.operations.map(o=>o.id).sort(),task.id);
  if(task.expected==='apply'){
    assert(result.next,task.id);
    assert.deepEqual(result.next,apply(task.operations).next,task.id);
    assert.notDeepEqual(result.next,doc);
    if(task.range){
      const scene=result.next.manifest.compositions.find(s=>s.id===id);
      const [from,to]=task.range;
      for(const f of [from-1,to])assert.deepEqual(rangeValues(scene,result.next.values,f),doc.values);
      assert.notDeepEqual(rangeValues(scene,result.next.values,from),doc.values);
    }
  }else{
    assert(!result.next);
    assert(result[task.expected==='outside'?'outside':'conflicts'].length,task.id);
  }
  assert.equal(hash(doc),before);
}
