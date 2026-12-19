import {outcome} from './creation-outcome.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {modelUsage} from '../../src/model-usage.mjs';

test('调用边界只统计最终消息，重试、工具和首帧独立计时，不含素材和提示',async()=>{
  let now=1;
  const meter=modelUsage(()=>now);
  const request=meter.wrap(async({onModelEvent:emit})=>{
    const msg={id:'a',role:'assistant',usage:{input:10,output:5,cacheRead:4,cacheWrite:3,cost:{total:.05}}};
    for(const type of ['message_update','message_end','message_end','agent_settled','tool_execution_start'])emit({type,message:msg});
    emit({type:'tool_execution_end',result:{content:[{type:'image'}]}});
  });
  for(let i=0;i<2;i++)await request({prompt:'secret',images:[{data:'secret'}]});
  now=50;meter.observe({phase:'stagePreview',problem:{code:'RULE'}});
  now=101;meter.observe({phase:'stagePreview'});now=150;meter.observe({phase:'stagePreview'});meter.observe({phase:'retry'});
  assert.deepEqual(meter.snapshot(),{calls:2,messages:2,input:20,output:10,cacheRead:8,cacheWrite:6,costUSD:.1,images:4,tools:2,retries:1,previewMs:100,totalMs:149,promptBytes:12});
  await meter.wrap(async()=>null)({prompt:''});
  assert.equal(meter.snapshot().input,null);
  assert.equal(meter.snapshot().costUSD,null);
});

test('无可靠身份的重复终态用量不确定，同量不同 ID 与跨请求重试分别计量',async()=>{
  const usage={input:30,output:10,cost:{total:.01}};
  async function measure(ids,repeat=false){
    const meter=modelUsage();
    const run=meter.wrap(async({onModelEvent})=>{
      for(const id of ids)onModelEvent({type:'message_end',message:{id,usage,role:'assistant'}});
    });
    await run({prompt:''});
    if(repeat){meter.observe({phase:'retry'});await run({prompt:''});}
    return meter.snapshot();
  }
  for(const ids of [[null,null],['',''],['a',undefined],[{},{}]]){
    const m=await measure(ids);
    assert.equal(m.input,null);
    assert.equal(m.output,null);
    assert.equal(m.costUSD,null);
    assert.equal(m.messages,null);
  }
  assert.equal((await measure([undefined])).input,30);
  assert.equal((await measure(['a','a'])).input,30);
  assert.equal((await measure(['a','b'])).input,60);
  assert.equal((await measure(['a'],true)).input,60);
  const cancelled=modelUsage();
  await assert.rejects(cancelled.wrap(async()=>{throw Error('取消');})({prompt:''}),/取消/);
  assert.equal(cancelled.snapshot().input,null);
});

test('重试后合格的候选独立计时，隔离、拦截、误放行和回退不计入合格预览',()=>{
  let time=0;
  const meter=modelUsage(()=>time);
  time=10;meter.observe({phase:'stagePreview'});
  time=12;meter.observe({phase:'retry'});
  time=31;const accepted=outcome('strip','strip',meter.snapshot().totalMs);
  time=39;const end=meter.snapshot();
  assert.deepEqual([end.previewMs,accepted.qualifiedMs,end.totalMs,end.retries,accepted.falseBlocks],[10,31,39,1,0]);
  assert.equal(outcome('allow','block',40).falseBlocks,1);
  assert.equal(outcome('block','block',40).falseBlocks,0);
  assert.equal(outcome('isolate','allow',40).falseAllows,1);
  assert.equal(outcome('isolate','isolate',40).qualifiedMs,null);
  const failed=outcome('strip','unsafe',40,'背景改变后仅可恢复');
  assert.equal(failed.falseAllows,1);
  assert.equal(failed.qualifiedMs,null);
  assert.match(failed.reason,/背景/);
});

test('T10.1 同一用户操作包含渲染和用量，阶段不带工程内容',()=>{
  let now=100;
  const meter=modelUsage(()=>now,'single');
  now+=20;meter.mark('render');
  now+=32;meter.observe({phase:'stagePreview',image:'private'});
  const result=meter.snapshot();
  assert.equal(result.operationId,'single');
  assert.deepEqual(result.stages,[{stage:'render',ms:20},{stage:'stagePreview',ms:52}]);
  assert.equal(result.totalMs,52);
});
