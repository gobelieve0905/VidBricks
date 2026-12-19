import test from 'node:test';
import assert from 'node:assert/strict';
import {compactLayers} from '../visual-request.mjs';
import {applyDelta} from '../creation-context.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {expectations} from '../creation-verification.mjs';
import {briefSettings} from '../src/brief.mjs';
import {compileScene} from '../agent-scene.mjs';
import {layerGraph,layerFrame} from '../../src/layers.mjs';
import {settings} from './creation-case.mjs';
import {arrange} from '../agent-sound.mjs';
import {score,readScore} from '../src/sound.mjs';
import {sampleEffects,supportsField,templates} from '../src/effects.mjs';

test('用户分层意图优先，音轨不算视觉主体，指定静态文字不触发动画或占位拒绝',()=>{
  const categories=prompt=>expectations(creationIntent({prompt})).categories.map(c=>c.name);
  assert.deepEqual(categories('一个标题和一条音轨'),[]);
  assert.deepEqual(categories('2个圆和3个方块合并为一层'),[]);
  assert.deepEqual(categories('红圆和绿圆分别可以独立移动'),['红圆','绿圆']);
  assert.deepEqual(categories('刻度和数字合并为一层，红圆和绿圆分别可以独立移动'),['红圆','绿圆']);
  const config={id:'Scene',settings,files:[]};
  for(const text of ['运动会','Placeholder','旋转']){
    const result=compileScene({objects:[{kind:'text',id:'title',text}]},{...config,brief:'不要动画，静态标题写“'+text+'”'});
    assert.equal(result.needsMotion,false);
  }
  assert.throws(()=>compileScene({objects:[{kind:'text',id:'title',text:'Placeholder'}]},{...config,brief:'标题写“今天”'}),/占位/);
});
test('小数秒与帧率统一到整数帧，静态旋转、透明度和静音落实到渲染状态',()=>{
  const spec=briefSettings('时长2.5秒，帧率29.97，6个镜头',settings);
  assert.equal(spec.count,6);
  const {scene}=compileScene({objects:[{id:'dot',kind:'ellipse',opacity:20,rotation:35},
    {id:'sound',kind:'audio',path:'a.wav',volume:0}]},{settings:spec,id:'Scene',brief:'静态图形',files:[{kind:'audio',path:'a.wav',name:'a'}]});
  assert.equal(scene.timing.duration,75);
  const {nodes}=layerFrame(layerGraph(scene,{}),{},12);
  assert.equal(nodes.get('dot').alpha,.2);
  assert.equal(sampleEffects(nodes.get('dot').effects,12/spec.fps,spec.width,spec.height).keyAngle,35);
  assert.equal(nodes.get('sound').alpha,0);
});
test('分轨保留原混音、事件目标、共同时长及独立稳定 ID',()=>{
  const input={id:'mixed',kind:'audio',path:'user.wav'};
  const event={targets:['hit']};
  const {program,sounds}=arrange({objects:[input,{id:'hit',kind:'audio',sound:score('impact'),anchor:'star',link:'star',from:7},
    {id:'hit-stem2',kind:'ellipse'}],simulation:{events:[event]}},{files:[],settings});
  assert.equal(program.objects[0],input);
  const a=program.objects.slice(1,3);
  assert.equal(new Set(program.objects.map(n=>n.id)).size,4);
  assert.deepEqual(program.simulation.events[0].targets,a.map(n=>n.id));
  assert.equal(a[0].to,a[1].to);
  assert.deepEqual(event.targets,['hit']);
  for(const n of a){
    assert.equal(n.anchor,'star');
    assert.equal(readScore(sounds.get(n.content.asset.default)).tracks.length,1);
  }
});
test('连续图层传输可无损还原，例外、父组、前导零和素材不丢失',()=>{
  const expand=rows=>rows.flatMap(r=>Array.isArray(r)?[r]:Array.from({length:r.last-r.first+1},(_,i)=>[r.prefix+(i+r.first)+r.suffix,...r.rest]));
  const rows=Array.from({length:3000},(_,i)=>['star-'+i,null,'Shape',null]);
  const packed=compactLayers(rows);
  assert.deepEqual(expand(packed),rows);
  assert.ok(JSON.stringify(packed).length<100);
  rows[30]=['star-030','group','Artwork','a.svg'];
  rows.splice(50,1);
  assert.deepEqual(expand(compactLayers(rows)),rows);
});
test('只回传改动的关键帧，原轨道、兄弟字段和其他帧保持原样',()=>{
  const row={id:'a',keys:[{f:0},{f:5,x:10,y:5},{f:8,x:24}]};
  const patch=keyEdits=>applyDelta({objects:[row]},row,{id:row.id,changes:{keyEdits}});
  assert.deepEqual(patch([{f:5,x:20}]).objects[0].keys,[{f:0},{f:5,x:20,y:5},{f:8,x:24}]);
  assert.equal(row.keys[1].x,10);
  for(const bad of [[{f:7,x:1}],[{f:5,x:1},{f:5,y:1}],[{f:5,speed:4}]])assert.throws(()=>patch(bad));
});
test('表达式效果只开放确实使用的输入',()=>{
  const effect={...templates[0],type:'program',program:{x:['mul','strength','p']}};
  assert(supportsField(effect,'strength'));
  const inert={...effect,program:{x:['mul',0,'strength'],glow:['sub','cycles','cycles']}};
  for(const key of ['strength','cycles','color'])assert(!supportsField(inert,key));
  for(const key of ['squash','cycles','color','count'])assert(!supportsField(effect,key));
});
