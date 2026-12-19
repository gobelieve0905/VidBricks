import test from 'node:test';
import assert from 'node:assert/strict';
import {aiMessage,scopeMessage} from '../src/editor/ai-message.mjs';
import {sourceOffsetLimit} from '../src/contract.mjs';

test('精修错误说明原因，不显示服务商原文、内部字段或凭证',()=>{
  for(const [raw,pattern] of [
    ['Model "demo" is not supported by any configured account in this group',/换一个可用模型/],
    ['401 invalid_api_key sk-test',/重新登录/],
    ['429 rate limit exceeded',/稍等/],
    ['fetch failed',/网络/],
    ['已自动重试一次。当前合成未声明对象：ball:123',/重新选中/],
    ['不支持在同一帧放置两个关键帧。keys 按帧号 f 递增',/不同帧/],
    ['同一图层在同一帧只能存储一个横向偏移值。关键帧数据结构中存在两个同帧记录。',/不同帧/],
    ['Error: /Users/demo/file',/模型设置/]
  ]){
    const text=aiMessage(Error(raw));
    assert.match(text,pattern);
    assert.doesNotMatch(text,/sk-test|keys|ball:|\/Users|configured account/);
  }
  assert.match(scopeMessage('ball:123',[{id:'ball:123',name:'蓝色气泡'}]),/蓝色气泡/);
  assert.doesNotMatch(scopeMessage('ball:123',[]),/ball:123/);
  assert.equal(aiMessage('第 429 帧已有动画'),'第 429 帧已有动画');
  assert.equal(aiMessage('请先解锁图层'),'请先解锁图层');
});

test('起播范围为整个视频片段保留时间，循环音频不受限制',()=>{
  const row={component:'Video',mediaDuration:59.072,from:1425,cutIn:1425,cutOut:1770,offset:0};
  assert.equal(sourceOffsetLimit(row,30),1427);
  assert.equal(sourceOffsetLimit({...row,mediaDuration:1,from:0,cutIn:0,cutOut:30},30),0);
  assert.equal(sourceOffsetLimit({...row,component:'Music',props:{loop:true}},30),Infinity);
  assert.equal(sourceOffsetLimit({...row,mediaDuration:undefined},30),Infinity);
});
