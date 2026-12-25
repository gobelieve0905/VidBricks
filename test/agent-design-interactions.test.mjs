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

test('审批必须命中当前选项；多选与单选不可互换',async()=>{
  const prompts=interactions(new AbortController().signal);
  const approval=prompts.confirm({kind:'confirm',decisions:[{id:'sticky',kind:'allow_always'}]});
  const id=prompts.question().id;
  assert.throws(()=>prompts.answer(id,true));
  assert.throws(()=>prompts.answer(id,'other'));
  prompts.answer(id,null);assert.equal(await approval,null);
  const multi=prompts.confirm({kind:'text',choices:['甲','乙'],multiple:true});
  const next=prompts.question().id;
  assert.throws(()=>prompts.answer(next,'甲'));
  assert.throws(()=>prompts.answer(next,['丙']));
  prompts.answer(next,['乙','甲']);assert.deepEqual(await multi,['乙','甲']);
});

test('Pi 逐题核对编号，复选与自填统一提交，不能答复不相关的确认',async()=>{
  const {piQuestionnaire}=await import('../src/pi-questionnaire.mjs');
  const q=[{question:'画面',options:[{label:'舞台',description:'全景'}]},
    {question:'音轨',multiSelect:true,options:[{label:'歌声',description:'有词'},{label:'伴奏',description:'无词'}]}];
  const form=piQuestionnaire({questions:q});
  const prompts=interactions(new AbortController().signal);
  const ctx={confirm:prompts.confirm,signal:new AbortController().signal,requestSignal:new AbortController().signal};
  const first={method:'select',title:'画面',options:['1. 舞台 — 全景','2. Type something.']};
  const second={method:'input',title:'音轨\n\n1. 歌声 — 有词\n2. 伴奏 — 无词\n\nChoose',placeholder:'1,3; custom answer'};
  assert.equal(await form(ctx,{...first,method:'confirm'}),undefined);
  const pending=form(ctx,first);
  const {id,pages}=prompts.question();
  assert.equal(pages[1].multiple,true);
  assert.throws(()=>prompts.answer(id,['舞台','歌声']));
  assert.throws(()=>prompts.answer(id,['舞台']));
  prompts.answer(id,['舞台',['伴奏','鼓点']]);
  assert.deepEqual(await pending,{value:first.options[0]});
  assert.equal(await form(ctx,{...second,title:'不同的问题'}),undefined);
  assert.deepEqual(await form(ctx,second),{value:'2; 鼓点'});
  assert.equal(await form(ctx,second),undefined);
  assert.equal(prompts.question(),undefined);
});

test('Pi 独立多选、取消和自填数字都保留协议语义',async()=>{
  const {piQuestionnaire}=await import('../src/pi-questionnaire.mjs');
  const options=[{label:'对白',description:'人物'},{label:'旁白',description:'解说'}];
  const multi=()=>piQuestionnaire({questions:[{question:'保留',options,multiSelect:true}]});
  const event={method:'input',title:'保留\n\n1. 对白 — 人物\n2. 旁白 — 解说\n\nChoose',placeholder:'1,3; custom answer'};
  const ctx={confirm:q=>q.multiple?['对白','旁白']:'2',signal:new AbortController().signal,requestSignal:new AbortController().signal};
  assert.deepEqual(await multi()(ctx,event),{value:'1,2'});
  assert.deepEqual(await multi()({...ctx,confirm:()=>null},event),{cancelled:true});
  const form=piQuestionnaire({questions:[{question:'保留',options}]});
  assert.deepEqual(await form(ctx,{method:'select',title:'保留',options:['1. 对白 — 人物','2. 旁白 — 解说','3. Other']}),{value:'3. Other'});
  assert.deepEqual(await form(ctx,{...event,placeholder:''}),{value:'2'});
});
