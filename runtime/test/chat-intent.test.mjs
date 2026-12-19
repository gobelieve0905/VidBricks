import test from 'node:test';
import assert from 'node:assert/strict';
import {chatTitle,intent,shotScope} from '../src/editor/intent.mjs';

test('automatic actions respect selection, read-only requests and version history',()=>{
  assert.equal(intent('参考@【素材 · demo.mp4】做一个竖屏视频'),'generate');
  assert.equal(intent('调整一下轨道颜色',{video:true}),'generate');
  assert.equal(intent('帮我优化动画',{selected:true,video:true}),'refine');
  assert.equal(intent('给我一些优化建议，不要修改',{video:true}),'consult');
  assert.equal(intent('第二个镜头重新设计一下'),'rebuild');
  assert.equal(intent('回到上一版',{preview:true}),'previous');
  assert.equal(intent('回到上一版'),'restore');
  assert.equal(intent('制作视频',{master:false}),'refine');
  assert.equal(intent('调整@【图层 · 视频标题】的位置'),'refine');
  assert.equal(intent('先给我看看分镜'),'generate');
  assert.equal(intent('查看版本历史'),'restore');
  assert.equal(intent('再大一点',{video:true}),'refine');
  assert.equal(intent('让它弹出来',{selected:true}),'refine');
  assert.equal(intent('为什么这个动画不够流畅',{selected:true}),'consult');
  assert.equal(intent('修改标题动画'),'refine');
  assert.equal(intent('只改第二个镜头的标题',{video:true}),'refine');
});

test('shot numbers target exact frame intervals and missing shots never expand the scope',()=>{
  const shots=Array.from({length:12},(_,i)=>({kind:'range',from:i*20,to:i*20+20}));
  assert.deepEqual(shotScope('第二个镜头重新设计一下',shots),shots[1]);
  assert.deepEqual(shotScope('第十二个镜头',shots),shots[11]);
  assert.deepEqual(shotScope('shot #3',shots),shots[2]);
  assert.throws(()=>shotScope('第 15 个镜头',shots),/找不到/);
  assert.equal(shotScope('@【素材 · 第4个镜头.mp4】',shots),undefined);
});

test('chat titles omit long media references and introductory phrases',()=>{
  assert.equal(chatTitle('参考@【素材 · summer.mp4】帮我生成一个字母视频。尺寸 1080x1920'),'字母视频');
});
