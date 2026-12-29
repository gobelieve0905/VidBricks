import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDecompositionRequest,
  parseDecompositionChoices,
  decompositionIntake,
  resolveDecompositionChoices,
  decompositionSourcePlan,
} from '../src/decomposition-request.mjs';
import {createDecompositionManifest} from '../src/decomposition.mjs';

const request='请把这个代码视频拆解成 VidBricks 工程';

test('拆解请求识别保留用户的创作请求边界',()=>{
  assert.equal(isDecompositionRequest(request),true);
  assert.equal(isDecompositionRequest('请生成一个赛博朋克城市视频'),false);
  assert.equal(isDecompositionRequest('不要拆解，先继续创作'),false);
  assert.equal(isDecompositionRequest('请把这张图片拆分成可编辑图层'),true);
  assert.equal(isDecompositionRequest('不要拆分，先继续创作'),false);
  assert.equal(isDecompositionRequest('按 L3 拆解，代码源和视频都保留'),true);
  assert.equal(isDecompositionRequest('请拆解一下这个问题'),false);
  assert.equal(isDecompositionRequest('把这段代码拆分成几个模块'),false);
  assert.equal(isDecompositionRequest('decompose this problem'),false);
});

test('未指定拆解程度时主动询问层级和代码源处理方式',()=>{
  const intake=decompositionIntake({prompt:request,codeSourceAvailable:true});
  assert.equal(intake.requested,true);
  assert.equal(intake.needsQuestion,true);
  assert.equal(intake.level,undefined);
  const ids=intake.questions.map(row=>row.id);
  assert(ids.includes('level'));
  assert(ids.includes('sourceMode'));
  const level=intake.questions.find(row=>row.id==='level');
  assert.deepEqual(level.options.map(row=>row.value),['L0','L1','L2','L3']);
  const source=intake.questions.find(row=>row.id==='sourceMode');
  assert(source.options.some(row=>row.value==='code-aware'));
  assert(source.options.some(row=>row.value==='hybrid'));
  assert(source.options.some(row=>row.value==='pixel-only'));
});

test('用户已经明确层级和代码源时不重复询问',()=>{
  const intake=decompositionIntake({prompt:request,level:'L3',sourceMode:'code-aware',codeSourceAvailable:true});
  assert.equal(intake.requested,true);
  assert.equal(intake.needsQuestion,false);
  assert.equal(intake.level,'L3');
  assert.equal(intake.sourceMode,'code-aware');
  assert.deepEqual(intake.questions,[]);
});

test('已进入拆解询问后只回复层级仍保持拆解路由',()=>{
  const intake=decompositionIntake({prompt:'L3',decompositionRequested:true,codeSourceAvailable:false});
  assert.equal(intake.requested,true);
  assert.equal(intake.level,'L3');
  assert.equal(intake.needsQuestion,false);
});

test('自然语言中的拆解选择可传入同一套协议',()=>{
  const parsed=parseDecompositionChoices('按 L2 拆解，保留生成代码并同时保留原视频');
  assert.equal(parsed.level,'L2');
  assert.equal(parsed.sourceMode,'hybrid');
  const resolved=resolveDecompositionChoices({level:parsed.level,sourceMode:parsed.sourceMode,codeSourceAvailable:true});
  assert.equal(resolved.level,'L2');
  assert.equal(resolved.sourceMode,'hybrid');
});

test('代码源处理计划区分可用、不可用和用户选择',()=>{
  const codeAware=decompositionSourcePlan({sourceMode:'code-aware',codeSource:'src/video.tsx',codeSourceAvailable:true});
  assert.equal(codeAware.mode,'code-aware');
  assert.equal(codeAware.codeSource,'src/video.tsx');
  assert.equal(codeAware.action,'code-reconstruction');
  assert.equal(codeAware.fallback,'hybrid');

  const hybrid=decompositionSourcePlan({sourceMode:'hybrid',codeSource:'src/video.tsx',codeSourceAvailable:true});
  assert.equal(hybrid.mode,'hybrid');
  assert.equal(hybrid.action,'code-and-video');
  assert.equal(hybrid.available,true);

  const pixel=decompositionSourcePlan({sourceMode:'code-aware',codeSourceAvailable:false});
  assert.equal(pixel.mode,'pixel-only');
  assert.equal(pixel.codeSourceAvailable,false);
  assert.equal(pixel.keepSourceVideo,true);
  assert.equal(pixel.action,'pixel-analysis');
});

test('拆解清单持久化代码源选择，供重开和后续 Agent 使用',()=>{
  const manifest=createDecompositionManifest({source:'Media/input.mp4',sourceDigest:'digest',width:320,height:180,fps:30,duration:2,
    mode:'hybrid',layerLevel:'L2',sourceMode:'hybrid',codeSource:'src/video.tsx'});
  assert.equal(manifest.sourceMode,'hybrid');
  assert.equal(manifest.sourceStrategy,'code-and-video');
  assert.equal(manifest.source.code.codeSource,'src/video.tsx');
  assert.equal(manifest.source.code.keepSourceVideo,true);
});
