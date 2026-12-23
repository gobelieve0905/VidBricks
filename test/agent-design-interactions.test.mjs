import assert from 'node:assert/strict';
import {test} from 'node:test';
import {interactions} from '../src/agent-interactions.mjs';

test('取消本次设计询问后仍可接收其他请求，过期回答不生效',async()=>{
  const host=new AbortController(),tool=new AbortController();
  const prompts=interactions(host.signal);
  const first=prompts.confirm({kind:'confirm',design:true,title:'楼宇展示'},tool.signal);
  const stale=prompts.question().id;
  const second=prompts.confirm({kind:'confirm',design:true,title:'野外纪录片'});
  tool.abort();
  await assert.rejects(first,{name:'AbortError'});
  assert.equal(prompts.question().title,'野外纪录片');
  assert.equal(prompts.answer(stale,true),false);
  assert.throws(()=>prompts.answer(prompts.question().id,'true'),/无效/);
  assert.equal(prompts.answer(prompts.question().id,false),true);
  assert.equal(await second,false);
  await assert.rejects(prompts.confirm({kind:'confirm'},tool.signal),{name:'AbortError'});
  assert.equal(prompts.question(),undefined);
});

test('任务取消清除普通问答和设计稿确认，其他窗口仍可确认自己的设计稿',async()=>{
  const host=new AbortController(),other=new AbortController();
  const prompts=interactions(host.signal),independent=interactions(other.signal);
  const request={kind:'confirm',design:true};
  const review=prompts.confirm(request,new AbortController().signal);
  const question=prompts.confirm({kind:'text'});
  const local=independent.confirm(request,other.signal);
  assert.equal(independent.answer(prompts.question().id,true),false);
  host.abort();
  await Promise.all([review,question].map(answer=>assert.rejects(answer,{name:'AbortError'})));
  assert.equal(prompts.question(),undefined);
  assert.equal(independent.answer(independent.question().id,true),true);
  assert.equal(await local,true);
});
