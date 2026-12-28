import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAgentRequestMode} from '../src/decomposition-request.mjs';

test('普通图片和视频创作默认走原生 Agent 且不加载 VidBricks Skill',()=>{
  for(const prompt of ['生成一张赛博朋克海报','制作一段 12 秒代码视频','继续修改这张图片的颜色']){
    const route=resolveAgentRequestMode(prompt,{codeSourceAvailable:false});
    assert.equal(route.mode,'native');
    assert.equal(route.freeCreation,true);
    assert.equal(route.requested,false);
    assert.equal(route.needsQuestion,false);
  }
});

test('内置和外置 Agent 共享同一普通创作路由',()=>{
  for(const prompt of ['画一张封面','制作一段动画']){
    const internal=resolveAgentRequestMode(prompt,{surface:'internal',codeSourceAvailable:false});
    const external=resolveAgentRequestMode(prompt,{surface:'external',codeSourceAvailable:false});
    assert.deepEqual(internal,external);
  }
});

test('明确拆解或拆分视频和图片时先询问 L0-L3',()=>{
  for(const prompt of ['拆解这个视频','拆分这张图片并保留文字层']){
    const route=resolveAgentRequestMode(prompt,{codeSourceAvailable:false});
    assert.equal(route.mode,'decompose');
    assert.equal(route.freeCreation,false);
    assert.equal(route.requested,true);
    assert.equal(route.needsQuestion,true);
    assert.deepEqual(route.questions.map(question=>question.id),['level']);
    assert.deepEqual(route.questions[0].options.map(option=>option.value),['L0','L1','L2','L3']);
  }
});

test('明确拆解程度后不重复询问，但仍保持拆解路由',()=>{
  const route=resolveAgentRequestMode('按 L3 拆分这张图片',{codeSourceAvailable:false});
  assert.equal(route.mode,'decompose');
  assert.equal(route.freeCreation,false);
  assert.equal(route.requested,true);
  assert.equal(route.needsQuestion,false);
  assert.equal(route.level,'L3');
});

test('否定拆解请求保持普通原生创作',()=>{
  for(const prompt of ['不要拆解，继续创作','不要拆分这张图，先生成初稿','不做分解，只修改标题']){
    const route=resolveAgentRequestMode(prompt,{codeSourceAvailable:false});
    assert.equal(route.mode,'native');
    assert.equal(route.freeCreation,true);
    assert.equal(route.requested,false);
    assert.equal(route.needsQuestion,false);
  }
});

test('普通语义中的拆解不切换到 VidBricks 路由',()=>{
  for(const prompt of ['拆解一下这个问题','把这段代码拆分成几个模块']){
    const route=resolveAgentRequestMode(prompt,{codeSourceAvailable:false});
    assert.equal(route.mode,'native');
    assert.equal(route.freeCreation,true);
    assert.equal(route.needsQuestion,false);
  }
});

test('拆解询问的下一轮只回复 L3 也不会回到普通创作',()=>{
  const route=resolveAgentRequestMode('L3',{decompositionRequested:true,codeSourceAvailable:false});
  assert.equal(route.mode,'decompose');
  assert.equal(route.requested,true);
  assert.equal(route.level,'L3');
  assert.equal(route.needsQuestion,false);
});

test('已确认拆解程度时停止原生创作并交给 VidBricks 拆解入口',async()=>{
  const {createWithAgent}=await import('../src/agent-task.mjs');
  const result=await createWithAgent({cwd:'/tmp',agent:'external',prompt:'按 L3 拆分这张图片',codeSourceAvailable:false},{standalone:true});
  assert.equal(result.decompositionRoute,true);
  assert.equal(result.requiresVidBricksSkill,true);
  assert.equal(result.decompositionIntake.level,'L3');
  assert.equal(result.draft.previewOnly,true);
});

test('已有工程明确拆解时也先询问 L0-L3，不启动普通精修',async()=>{
  const {createWithAgent}=await import('../src/agent-task.mjs');
  const result=await createWithAgent({cwd:'/tmp',agent:'external',prompt:'拆解这个视频',codeSourceAvailable:false},
    {id:'LayeredScene',doc:{manifest:{},values:{}}});
  assert.equal(result.decompositionRequested,true);
  assert.equal(result.decompositionIntake.needsQuestion,true);
  assert.equal(result.decompositionIntake.questions[0].id,'level');
  assert.match(result.answer,/L3/);
});
