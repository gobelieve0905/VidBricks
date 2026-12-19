import assert from 'node:assert/strict';
import test from 'node:test';
import {knowledge,selectKnowledge} from '../creation-knowledge.mjs';

test('T2.1 按任务选取协议，依赖有序、去重，事件和局改不加载永久规则',()=>{
  for(const [brief,context,ids] of [
    ['普通商品图',{},'base scene'],['只改尺寸',{target:{}},'base local'],
    ['自绘 SVG',{reference:true},'base scene drawing reference'],
    ['这一次融合',{prior:{operation:{}}},'base tracks'],
    ['永久规则',{expectedSubjects:5},'base scene tracks rules'],
    ['禁止重绘',{resources:2,correction:'bad'},'base repair resources conflict']
  ]){
    const entries=selectKnowledge({brief,...context});
    assert.equal(entries.map(n=>n.id).join(' '),ids);
    const text=entries.map(n=>n.text).join('\n');
    for(const item of Object.values(knowledge)){
      assert.ok(item.version>0&&item.bytes===Buffer.byteLength(item.text));
      assert.equal(text.includes(item.text),entries.includes(item));
    }
  }
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {indexQueries,queryContext,limitReads,queryBudget,queryLimits} from '../../src/creation-query.mjs';
import {creationPrompt} from '../creation-context.mjs';

test('T2.3 局部索引按对象、字段和帧读取，删除资源、换工程、重复和超限均拒绝',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-query-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const other=path.join(root,'other');
  fs.mkdirSync(other);
  const manifest=path.join(root,'vidbricks-project.json');
  fs.writeFileSync(manifest,'{"resources":{"version":1}}');
  const row={id:'gel-23',keys:[0,5,9,10].map(f=>({f,x:f})),text:'A'};
  const reset=budget=>indexQueries(root,[row],200,budget??{calls:0,seen:{},bytes:0});
  reset();
  const request={id:row.id,fields:['keys'],from:5,to:10};
  const query=args=>queryContext(root,{...request,...args});
  assert.deepEqual(query().keys.map(n=>n.f),[5,9]);
  for(const args of [{id:'gel-24'},{fields:['__proto__']},{from:0,to:121},{to:201},{from:10}])
    assert.throws(()=>query(args));
  fs.cpSync(root+'/.query-index.json',other+'/.query-index.json');
  fs.copyFileSync(manifest,path.join(other,'vidbricks-project.json'));
  assert.throws(()=>queryContext(other,request),/变化/);
  fs.unlinkSync(manifest);
  assert.throws(()=>query(),/变化/);
  reset();
  const run=(name='read',n=12)=>limitReads(root,{name,execute:async()=>({content:[{text:'x'.repeat(n)}]})}).execute('test',{path:'scene.json'});
  await run();await run('video_read');
  await assert.rejects(run(),/重复/);
  assert.equal(queryBudget(root).calls,2);
  await assert.rejects(run('grep',queryLimits.single),/预算/);
  reset({calls:0,bytes:queryLimits.total-1,seen:{}});
  await assert.rejects(run(),/预算/);
  reset({calls:queryLimits.calls,bytes:0,seen:{}});
  await assert.rejects(run(),/次数/);
});

test('T2.3 没有工具时保留最小目标，超长硬约束整单阻止',()=>{
  const target={id:'gel-23',size:[32,32]};
  const prompt=brief=>creationPrompt({id:'A',brief,files:[],intent:{user:{prohibited:['禁止换皮']}}},{},[],[],{objects:[target]},target);
  assert.match(prompt('只改尺寸'),/禁止换皮.*gel-23.*32/);
  assert.throws(()=>prompt('长'.repeat(queryLimits.prompt)),/未截断/);
});

import {guides,videoGuide} from '../../src/video-guide.mjs';

test('T2.4 修复省略旧会话及无关知识，保留硬约束和失败现场',()=>{
  const prompt=creationPrompt({id:'A',brief:'标题动画',files:[],intent:{user:{prohibited:['禁用旧标志']}}},
    {conversation:['旧会话'],previousShots:['旧镜头']},[],[],null,null,'标题 第 6 帧不可见');
  assert.match(prompt,/禁用旧标志/);
  assert.match(prompt,/标题 第 6 帧不可见/);
  assert.doesNotMatch(prompt,/旧会话|旧镜头|playback:|Badge|inferred/);
});

test('T2.4 短入口按需文档均可离线读取，缺件给出准确文件名',()=>{
  const skill=videoGuide('skill');
  assert.ok(Buffer.byteLength(skill)<5000);
  const names=[...skill.matchAll(/\[(\w+)\]\(references\/(\w+).md\)/g)];
  assert.ok(names.length>=7);
  for(const [,name,file] of names){
    assert.equal(name,file);
    assert.ok(videoGuide(name).length>100);
  }
  guides.missing='skills/vidbricks/references/not-present.md';
  try{assert.throws(()=>videoGuide('missing'),/离线制作文档.*not-present.md/);}
  finally{delete guides.missing;}
});
