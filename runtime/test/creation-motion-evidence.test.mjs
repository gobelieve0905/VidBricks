import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fixture,settings} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {checkDraftOutput} from '../../src/design-review.mjs';
import {motionRequested} from '../motion-requirements.mjs';

const heading={kind:'text',id:'heading',text:'目录',size:[220,70],pivot:[320,180]};
const still={objects:[heading]};
const compile=brief=>compileScene(still,{id:'Lecture',settings,files:[],brief});

test('题材、引语、参考、否定与静态姿态都不强迫创作者做动画',()=>{
  for(const request of ['介绍动画制作原理，画面保持静止','制作一个关于动画历史的静帧','A lecture on animation history.',
    '参考玩法制作一张静态海报','制作一张演示游戏操作的静态示意图','讲解动画并介绍标题飞入',
    'Create a static poster showing gameplay.','保留解说并介绍动画原理','Do not replace and animate the title.',
    '用文字讲解飞入效果','示例：标题飞入','参考动画风格制作海报','标题写“制作动画，标题飞入”',
    '别让标题飞入','请勿播放视频','标题不能飞入','文字写着标题飞入',
    '星星运动','户外运动','海报表现户外运动','画一张插画展示体育运动','Make an animation poster.','写一段文字介绍播放视频',
    '播放 @【素材 · tract.mp3】','图标样式参考 @【素材 · motion.mov】','绘制播放视频按钮','不做动画','标题旋转 15 度','旋转木马插画','参考@【素材 · 飞入.mp4】的色彩','不要播放视频','不要给标题加动画','Why does the title bounce?']){
    assert.equal(compile(request).needsMotion,false,request);
  }
  assert.equal(motionRequested('标题飞入','改为静帧'),false);
  assert.equal(motionRequested('让标题飞入','取消标题飞入'),false);
  assert.equal(motionRequested('标题飞入','标题不要飞入'),false);
  assert.equal(motionRequested('制作动画','不做动画'),false);
  assert.equal(motionRequested('标题飞入，字幕淡入','取消标题飞入'),true);
  assert.equal(motionRequested('Animate the title.','Do not animate the title.'),false);
  assert.equal(motionRequested('标题飞入，改成静态封面'),false);
  assert.equal(motionRequested('标题飞入，改成只有文字的静态画面'),false);
  assert.equal(motionRequested('演示玩法'),false);
  assert.throws(()=>compile('演示玩法'),/动作/);
  assert.equal(motionRequested('制作动画','画面保持静止'),false);
  assert.equal(motionRequested('标题飞入','背景保持静止'),true);
  assert.equal(motionRequested('做成静止画面','再让标题飞入'),true);
  for(const request of ['标题飞入','制作动画，标题飞入','让星星向右运动','圆形沿轨迹运动','海报保持静止，字幕要淡入','在片头播放指定视频','标题从左侧滑入',
    '保留配音并让标题从左侧飞入','制作一段科普短片并让标题从左侧飞入','背景保持静止，标题飞入',
    '标题飞入，把背景改为静态画面','Keep the audio and animate the title.',
    'Play the original clip.','播放 @【素材 · 录像.mov】','Play @【Media · footage.mp4】','标题从左侧飞入并停在中间','Animate this heading.','介绍动画史，开场播放一段录像']){
    assert.throws(()=>compile(request),/需求包含动作/,request);
  }
});

async function setup(t,prompt){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'motion-'));
  const {doc,id}=fixture(root,false);
  const draft=await createAgentDraft({root,id,doc,signal:t.signal,prompt,autoSound:false});
  t.after(()=>draft.close());
  const call=(name,args={})=>draft.execute(name,args);
  const write=program=>call('video_write',{path:'scene.json',content:JSON.stringify(program)});
  const check=()=>checkDraftOutput(root,id,draft.snapshot(),draft.outputReview());
  return {id,draft,write,check,call};
}

test('同一静态讲义可交给用户编辑，改为明确飞入时须补动作，关键帧无需指定工作流',async t=>{
  const {draft,write,check}=await setup(t,'介绍动画制作原理，画面保持静止');
  await write(still);
  assert.equal(draft.snapshot().issue,undefined);
  assert.equal(draft.snapshot().plan.needsMotion,false);
  await check();
  draft.revise('标题从左侧飞入');
  await write(still);
  assert.match(draft.snapshot().issue,/需求包含动作/);
  await write({objects:[{...heading,keys:[{f:0,x:-460},{f:45,x:0}]}]});
  assert.equal(draft.snapshot().issue,undefined);
  await check();
  assert.equal(draft.snapshot().next.manifest.compositions[0].objects[0].keys[0].x,-460);
});

test('原生工作稿和程序绘制按实际可见变化核对，允许自选帧补查短时动画',async t=>{
  const {id,draft,call,write,check}=await setup(t,'让信号灯做闪烁动画');
  await write({id,objects:[{kind:'ellipse',id:'beacon',size:[60,60],pivot:[320,180]}]});
  await assert.rejects(check(),{code:'MOTION_UNVERIFIED'});
  const source='export default {Beacon:({frame}:{frame:number})=><svg width="80" height="80"><circle r="34" cx="40" cy="40" fill={frame===7?"red":"blue"}/></svg>}';
  await call('video_write',{path:'drawings/art.tsx',content:source});
  await write({components:[{name:'Beacon'}],objects:[{id:'lamp',component:'Beacon',pivot:[320,180],size:[80,80]}]});
  assert.equal(draft.snapshot().issue,undefined);
  const first=await call('video_verify');
  assert.equal(first.details.delivery?.status,'unverified',first.content[0].text);
  await call('video_frames',{frames:[6,7]});
  const second=await call('video_verify');
  assert.equal(second.isError??false,false,second.content[0].text);
  assert(!second.details.validation.motionUnverified);
  assert.notEqual(second.details.delivery.status,'unverified');
  await check();
  await write({objects:[{...heading,keys:[{f:0},{f:45}]}]});
  await assert.rejects(check(),{code:'MOTION_UNVERIFIED'});
});
