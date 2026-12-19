import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {prepare} from '../host.mjs';
import {assistant} from '../assistant.mjs';
import {quickIdeas} from '../src/editor/assistant-ideas.mjs';

const directory=path.resolve(import.meta.dirname,'../../starter');
const state=await prepare({directory});
const {manifest,values,scene:{id}}=state.job;
const doc={manifest,values:{...values,positions:{'scene:title':[5,9]}}};
const body={action:'suggest',id,frame:26,doc,scope:{kind:'selection',ids:['scene:title']}};
const ctx={directory,state,signal:new AbortController().signal};

test('选区建议只提供选区中的当前草稿，不带会话和其他图层，不写回草稿',async()=>{
  const original=structuredClone(doc);
  const result=await assistant({...ctx,invoke:async({prompt})=>{
    const data=JSON.parse(prompt.split('\n').at(-1));
    assert.equal(data.frame,26);
    assert.equal(data.conversation,undefined);
    assert.deepEqual(data.objects.map(n=>n.id),['scene:title']);
    assert.deepEqual(data.objects[0].offset,[5,9]);
    return JSON.stringify({suggestions:[' 标题上移 5 像素 ','标题上移 5 像素']});
  }},body);
  assert.deepEqual(result,{suggestions:['标题上移 5 像素']});
  assert.deepEqual(doc,original);
});
test('选区建议拒绝空选区、全片请求和非文本响应',async()=>{
  let calls=0;
  const context={...ctx,invoke:async()=>{calls++;return '{"suggestions":[{"op":"move"}]}';}};
  await assert.rejects(assistant(context,{...body,scope:{kind:'selection',ids:[]}}),/选择/);
  await assert.rejects(assistant(context,{...body,scope:{kind:'all'}}),/选择/);
  assert.equal(calls,0);
  await assert.rejects(assistant(context,body),/建议/);
  assert.equal(calls,2);
});
test('本地快捷操作区分音轨、锁定、文字和属性保护',()=>{
  const title={content:{text:'标题'}};
  assert.deepEqual(quickIdeas([{audio:true}]).map(([k])=>k),['降低音量']);
  assert.deepEqual(quickIdeas([{...title,disabled:true}]),[]);
  assert.equal(quickIdeas([title])[0][0],'精简文案');
  assert.deepEqual(quickIdeas([{...title,protect:['text','animation']}]),[]);
});

import {taskIdeas} from '../src/editor/assistant-ideas.mjs';
import {intent,shotScope} from '../src/editor/intent.mjs';
test('T9.3 建议随选区、素材和母版变化，使用同一意图和范围解析',()=>{
  const dict=(rows,context)=>Object.fromEntries(taskIdeas(rows,context));
  const master=dict([],{files:1});
  assert.equal(intent(master['从素材起稿']),'generate');
  assert.equal(intent(master['检查作品']),'consult');
  assert.ok(!dict([],{master:false})['新建广告']);
  assert.ok(!dict([],{})['从素材起稿']);
  const audio=dict([{audio:true}],{shot:2});
  assert.ok(!audio['替换素材']&&audio['降低音量']);
  assert.deepEqual(shotScope(audio['限时修改'],[{from:0,to:20},{from:20,to:45}]),{kind:'range',from:20,to:45});
  assert.equal(intent(audio['限时修改'],{selected:true}),'refine');
  assert.ok(dict([{content:{asset:{}}}],{})['替换素材']);
  assert.ok(dict([{audio:true},{content:{text:'一'}}],{})['保留选区']);
});

import {requestScope} from '../src/creation-impact.mjs';
test('T9.4 一次融合与长期规则的影响不同，查看不写回',()=>{
  const scene={objects:['a','b','c','d','e','out'].map(id=>({id})),timing:{events:[{base:30,id:'merge',sources:['a','b','c','d','e'],result:'out'}]}};
  const before=structuredClone(scene);
  assert.equal(requestScope(scene,{prompt:'这次改四球'}).kind,'operation');
  assert.deepEqual(requestScope(scene,{prompt:'从第2关起每次四个同色球融合'}),{kind:'rule',level:2,count:4,sameTeam:true});
  assert.deepEqual(scene,before);
});

import {briefRows,reviewBrief} from '../src/editor/assistant-ideas.mjs';
import {adCases} from './ad-cases.mjs';
test('T9.5 五类第三轮意见，保留引号、标号和不确定项，不猜测已完成',()=>{
  const start=performance.now();
  for(const spec of adCases){
    const rows=briefRows(spec.revision+'；保持'+spec.keep+'；最后停一下');
    assert.ok(rows.some(r=>r.kind==='keep'));
    assert.equal(rows.at(-1).kind,'confirm');
    assert.equal(reviewBrief(rows,[])[0].state,'unverified');
  }
  const rows=briefRows('改标题为“清新，夏天”；保留价格；只改第 2 镜头');
  assert.deepEqual(rows.map(r=>r.number),[1,2,3]);
  const actual=reviewBrief(rows,[{layer:'price',name:'价格',path:['text'],from:10,to:30}]);
  assert.deepEqual(actual.map(r=>r.state),['unverified','conflict','unverified']);
  console.log('本地分项核对耗时 ms',performance.now()-start);
});
