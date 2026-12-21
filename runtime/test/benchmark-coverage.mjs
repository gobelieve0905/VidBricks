import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {designs,project} from './corpus/coverage-v5.mjs';
import {splits,withProject} from './corpus/suite.mjs';
import {schema} from '../src/schema.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {proposal} from '../src/guard.mjs';
const split=process.argv[2]??'dev';
assert(splits.includes(split));
const file=readFileSync(new URL('corpus/coverage-v5.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
assert.equal(createHash('sha256').update(file).digest('hex'),readFileSync(new URL('corpus/v5.sha256',import.meta.url),'utf8').trim());
assert.deepEqual(designs.map(d=>d.split),splits);
for(const d of designs.filter(d=>d.split===split)){
  await withProject(project(d),async({dir,scene,doc})=>{
    const registry=schema(doc.manifest),scope={kind:'all'},id=scene.id;
    const operations=d.ops.map(([id,op,value])=>({id,op,value}));
    const reference=proposal(registry,doc,id,0,scope,operations);
    let calls=0;
    const invoke=async()=>JSON.stringify({operations:++calls===1?operations.slice(0,1):operations});
    const result=await assistant({directory:dir,state:{job:{manifest:doc.manifest},registry},report(){},
      signal:new AbortController().signal,invoke},{action:'refine',id,doc,frame:0,scope,prompt:d.prompt});
    assert(reference.next);
    assert.deepEqual(result.next,reference.next);
    assert.equal(calls,2);
    console.log(split,d.id,'passed');
  });
}
