import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {projects} from '../runtime/test/corpus/projects.mjs';
import {edits} from '../runtime/test/corpus/cases.mjs';
import {inventory,request,check,withProject} from '../runtime/test/corpus/suite.mjs';

test('样本版本、分组和题面固定，默认回归只执行开发集',()=>{
  const frozen=JSON.parse(fs.readFileSync(new URL('../runtime/test/corpus/v1.json',import.meta.url)));
  assert.deepEqual(inventory(),frozen);
  assert.equal(new Set(frozen.map(p=>p.split)).size,3);
});

for(const p of projects.filter(p=>p.split==='dev')){
  test('开发样本 · '+p.id,()=>withProject(p,fixture=>{
    assert.deepEqual(Object.keys(fixture.generation).sort(),['files','prompt','settings']);
    for(const task of edits(p.id)){
      const body=request(fixture,task);
      for(const key of ['operations','expected','clarify','outside'])assert(!Object.hasOwn(body,key));
      check(body,task,task.clarify?{reason:'请补充目标'}:{operations:task.operations});
      if(task.expected==='apply'){
        assert.throws(()=>check(body,task,{operations:[]}));
        if(task.operations.length>1)assert.throws(()=>check(body,task,{operations:task.operations.slice(1)}));
      }
      if(task.clarify)assert.throws(()=>check(body,task,{operations:[{id:'guess',op:'move',value:[1,0]}]}));
    }
  }));
}

test('不能用错误位移、额外写入、全片修改冒充正确精修',async()=>{
  await withProject(projects.find(p=>p.id==='cafe'),fixture=>{
    const task=edits('cafe')[0],body=request(fixture,task);
    assert.throws(()=>check(body,task,{operations:[{op:'move',id:'label',value:[12,0]}]}));
    assert.throws(()=>check(body,task,{operations:[...task.operations,{op:'move',id:'price',value:[1,1]}]}));
  });
  await withProject(projects.find(p=>p.id==='postcard'),fixture=>{
    const task=edits('postcard')[2],body=request(fixture,task);
    body.scope={kind:'all'};
    assert.throws(()=>check(body,task,{operations:task.operations}));
  });
});
