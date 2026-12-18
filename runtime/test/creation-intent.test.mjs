import test from 'node:test';
import assert from 'node:assert/strict';
import {creationIntent,resourceScope,reviewChoices} from '../creation-intent.mjs';
import {templates} from '../src/effects.mjs';
import {prompt} from './creation-case.mjs';
import {searchResources} from '../../src/resources.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {studioAgent} from '../studio-agent.mjs';
import {fixture,example} from './creation-case.mjs';

test('用户修订使原方案失效，推断不充当禁止项',()=>{
  const intent=creationIntent({prompt}),next=creationIntent({prompt},['允许固定棋盘','禁止结算页']);
  assert.equal(intent.strategy,'smart');
  assert.notEqual(intent.revision,next.revision);
  assert.equal(next.user.original,prompt);
  assert.deepEqual(next.user.prohibited,['发射器','同色消除','结算页']);
  for(const value of Object.values(intent.inferred))assert.ok(value.length);
  assert.throws(()=>creationIntent({prompt,strategy:'other'}),/请选择/);
});

const part={assets:[],layers:[{layer:{component:'Shape',name:'发射器'}}]};
const portable=[{name:'旧玩法',hash:'old',category:'gameplay',part},
  {name:'通用算法',hash:'fx',category:'algorithm',effect:templates[1]},
  {name:'旧组件',hash:'legacy',part},
  {name:'Q 弹',hash:'bounce',effect:templates[0]},
  {name:'伪装',hash:'bundle',category:'component',dependencies:['old'],part:{assets:[],layers:[{layer:{component:'Shape'}}]}},
  {name:'组合动作',hash:'action',effect:{...templates[1],dependencies:['bundle']}},
  {name:'递归',hash:'loop',dependencies:['loop'],effect:templates[0]}];
const doc={manifest:{resources:{version:1,portable},compositions:[{id:'A',objects:[{id:'old'}]}]}};
const scope=(strategy,prompt)=>resourceScope(doc,creationIntent({strategy,prompt}),[]);
const ids=(...args)=>searchResources(scope(...args).workspace.manifest).items.map(t=>t.id);
test('四种策略、未知分类、隐含依赖和查询范围',()=>{
  assert.deepEqual(ids('free','测试'),[]);
  assert.deepEqual(ids('free',prompt),['bounce']);
  assert.deepEqual(ids('smart',prompt),['fx','bounce']);
  assert.deepEqual(ids('gameplay',prompt),['fx','bounce']);
  assert.ok(ids('gameplay','沿用旧玩法').includes('old'));
  assert.equal(scope('project','沿用工程').workspace.manifest.compositions[0].objects.length,1);
  assert.equal(scope('smart',prompt).workspace.manifest.compositions[0].objects.length,0);
  assert.throws(()=>resourceScope(doc,creationIntent({prompt}),[],['bundle']),/依赖/);
});
test('验收回查实际选择及冲突对象',()=>{
  const intent=creationIntent({prompt}),allowed=scope('smart',prompt);
  const review=name=>reviewChoices({objects:[{effects:[{id:'bounce'}]}]},{objects:[{id:'mag',name}]},intent,allowed,[]);
  assert.equal(review('磁铁')[0].reason,'用户点名复用');
  assert.throws(()=>review('发射器'),/mag.*禁止发射器/);
});
test('仅用户明确命令可以扩大检索范围，引用、否定、提问不授权',()=>{
  for(const prompt of ['不要沿用旧玩法','@【素材 · 基于已有工程】','“沿用旧玩法”','可以沿用已有玩法吗？'])
    assert.equal(creationIntent({prompt}).strategy,'smart');
  assert.equal(creationIntent({prompt:'请沿用旧玩法'}).strategy,'gameplay');
  assert.equal(creationIntent({prompt:'基于已有工程'}).strategy,'project');
  assert.equal(creationIntent({prompt:'沿用旧玩法'},['改为自由创作']).strategy,'free');
});

test('中途修改使旧副本失效，后续检索和重试均无法越过复用范围',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true);
  let old,send,round=0;
  const result=await studioAgent({directory,signal:AbortSignal.timeout(10000),state:{registry:new Map()},onSteer:fn=>send=fn,
    invoke:async({prompt,cwd,onSteer,signal})=>{
      const data=JSON.parse(fs.readFileSync(path.join(cwd,'vidbricks-project.json')));
      if(!round++){
        assert.equal(searchResources(data).total,2);
        old=cwd;
        onSteer(()=>{});send('自由创作。'+body.prompt);
        signal.throwIfAborted();
      }
      assert(!fs.existsSync(old));
      assert.deepEqual(searchResources(data).items.map(t=>t.id),['bounce']);
      assert(!prompt.includes('旧泡泡射击'));
      const program=example(true);
      if(round===2)program.objects[0].name='发射器';
      else assert.match(prompt,/sky.*禁止发射器/);
      return JSON.stringify(program);
    }},{...body,prompt:'沿用旧玩法'},body.media,{});
  assert.equal(result.intent.strategy,'free');
  assert.equal(result.choices[0].id,'bounce');
  assert.equal(round,3);
});
