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
