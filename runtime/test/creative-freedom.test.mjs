import test from 'node:test';
import assert from 'node:assert/strict';
import {compactLayers,documentedViolation} from '../../test/legacy/runtime/visual-request.mjs';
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
  const clipped={...effect,program:{opacity:['add',1,'strength'],glow:['sub',0,'squash'],x:['min','cycles','p']}};
  for(const key of ['strength','cycles','color','squash'])assert(!supportsField(clipped,key));
  assert(supportsField({...effect,program:{opacity:['sub','strength',9.99999]}},'strength'));
  assert(supportsField({...effect,program:{glow:['max',0,['sin',['mul','t','cycles']]]}},'color'));
});

test('效果引用不接收与表达式无关或被抵消的参数',()=>{
  const config={id:'Scene',settings,files:[],brief:'按公式绘制'};
  const effect={id:'sway',program:{x:['mul','p','strength'],y:['mul','cycles',0],opacity:['add',1,'squash']}};
  const build=params=>compileScene({effectDefinitions:[effect],objects:[{id:'dot',kind:'ellipse',effects:[{id:'sway',params}]}]},config);
  assert.equal(build({strength:2}).scene.objects[0].effects[0].strength,2);
  for(const key of ['cycles','squash','color'])assert.throws(()=>build({[key]:key==='color'?'#dd3333':1}),new RegExp('sway.*'+key));
});

test('单帧造型、静态偏移缩放与旋转均进入轨道，拒绝静默丢弃运动通道',()=>{
  const build=changes=>compileScene({objects:[{id:'dot',kind:'ellipse',...changes}]},
    {id:'Scene',settings,files:[],brief:'造型'}).scene.objects[0];
  const layer=build({x:17,scale:123,from:5,to:6,motion:{rotation:45,y:'20+f'}});
  assert.deepEqual(layer.keys,[{x:17,y:25,f:5,scale:123,opacity:100,ease:'linear'}]);
  assert.equal(sampleEffects(layer.effects,0,100,100).keyAngle,45);
  assert.equal(build({scale:160}).keys[0].scale,160);
  assert.equal(build({keys:[],scale:160}).keys[0].scale,160);
  assert.throws(()=>build({motion:{skew:30}}),/skew/);
  assert.throws(()=>build({scale:160,motion:{scale:'100*t'}}),/重复定义/);
});

test('字幕中的规格和风格名不会覆盖影片设置或强制加入动作',()=>{
  const spec=briefSettings('640×360，3秒，标题写“2048×1024，时长10秒，60fps，9个镜头”',settings);
  assert.deepEqual([spec.width,spec.height,spec.fps,spec.seconds],[640,360,30,3]);
  for(const brief of ['动画风格的旋转木马插画','运动感海报','animation style illustration']){
    assert.equal(compileScene({objects:[{kind:'text',id:'title',text:'夏日'}]},
      {id:'Scene',settings,files:[],brief}).needsMotion,false);
  }
  assert.throws(()=>compileScene({objects:[{kind:'text',id:'title',text:'Placeholder'}]},
    {id:'Scene',settings,files:[],brief:'不要出现 Placeholder'}),/占位/);
});

test('视觉建议不能只用 objective 标志触发重做，证据必须对应本次需求和实拍帧',()=>{
  const verify=patch=>documentedViolation({pass:false,objective:true,issues:['画面不够热闹'],...patch},'深灰底，左上角保留白点',[0,10,19]);
  assert.equal(verify({}),false);
  assert.equal(verify({requirement:'使用亮色',frame:10}),false);
  assert.equal(verify({requirement:'保留白点',frame:12}),false);
  assert.equal(verify({requirement:'保留白点',frame:10,issues:['左上角没有白点']}),true);
});

test('关键帧覆盖逐层默认值，零透明度的起始图层能在后续显现',()=>{
  const row={id:'wave',kind:'ellipse',x:3,scale:82,opacity:0,keys:[{f:0},{f:13,opacity:87,scale:101,x:8},{f:19}]};
  const {scene}=compileScene({objects:[row]},{id:'Scene',settings,files:[],brief:'出现再消失'});
  assert.deepEqual(scene.objects[0].keys.map(k=>[k.x,k.scale,k.opacity]),[[3,82,0],[8,101,87],[3,82,0]]);
  const graph=layerGraph(scene,{});
  assert.equal(layerFrame(graph,{},13).nodes.get('wave').alpha,.87);
  const changes={opacity:15,rotation:42,blendMode:'screen'};
  const patch=applyDelta({objects:[row]},row,{id:'wave',changes});
  assert.deepEqual(patch.objects[0],{...row,...changes});
});

test('精修坐标与函数参数中的逗号不会截断用户要求',()=>{
  const {user}=creationIntent({prompt:'只将 tide 的中心位置改成 [308,168]，运动用 sin(1,2)。'});
  assert.deepEqual(user.records.filter(r=>r.field!=='brief').map(r=>r.value),
    ['只将 tide 的中心位置改成 [308,168]','运动用 sin(1,2)']);
});

test('嵌套公式、坐标和后续独立指令同时保留',()=>{
  const {user}=creationIntent({prompt:'运动用 clamp(sin(t),0,max(1,f))，中心位置改成 [308,168]，透明度改成 35%'});
  assert.deepEqual(user.records.map(r=>r.raw),['运动用 clamp(sin(t),0,max(1,f))','中心位置改成 [308,168]','透明度改成 35%']);
});
