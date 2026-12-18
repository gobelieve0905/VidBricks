import assert from 'node:assert/strict';
import test from 'node:test';
import {briefSettings} from '../src/brief.mjs';
import {compileScene} from '../agent-scene.mjs';
import {layerGraph,editLayers,layerFrame} from '../../src/layers.mjs';

const defaults={width:640,height:360,seconds:3,fps:30,count:3};
const brief='参考@【素材 · Movie - 720 X 1280-12.mp4】 的构图和 @【素材 · other.mp4】 的动作。字母旋出，尺寸1080x1920，时长59s';
const config={id:'Test',settings:briefSettings(brief,defaults),brief,files:[]};
test('规格识别跳过引用文件名和片段时间，保护未指定的参数',()=>{
  assert.deepEqual(config.settings,{width:1080,height:1920,seconds:59,fps:30,count:12});
  assert.deepEqual(briefSettings('参考@【素材 · Movie - 720 X 1280-12.mp4】 第12秒，第2秒',defaults),defaults);
  assert.deepEqual(briefSettings('第1镜3秒，第2镜5秒，第3镜7秒',defaults),defaults);
  assert.deepEqual(briefSettings('竖屏，时长1分钟，24 fps\n改成横屏，时长改为5秒',defaults),
    {width:640,height:360,seconds:5,count:3,fps:24});
  assert.deepEqual(briefSettings('尺寸 720 × 1280，帧率 48，12秒，4个镜头',defaults),{width:720,height:1280,seconds:12,count:4,fps:48});
  assert.throws(()=>briefSettings('尺寸1081×1920',defaults),/偶数/);
});
const program={parts:{Badge:[{id:'disc',kind:'ellipse',size:[160,160]},{id:'letter',kind:'text',text:'A',size:[130,150]}]},
  objects:[{part:'Badge',id:'item-{i}',repeat:3,pivot:['w/2','500+i*220'],overrides:{letter:{text:'{i}'}},
    motion:{x:'100*sin(2*pi*t)',y:'-180*t',steps:32}}]};
test('复用组件独立分层，公式生成可编辑关键帧，编辑一个实例不改变另一个',()=>{
  const {scene}=compileScene(program,config);
  assert.equal(scene.objects.length,9);
  assert.equal(scene.timing.duration,1770);
  const first=scene.objects[0];
  assert.deepEqual(first.pivot,[540,500]);assert.equal(first.keys[8].x,100);
  assert.equal(first.keys.at(-1).f,1769);
  assert.equal(scene.objects[5].content.text,'1');
  const values=editLayers(scene,{positions:{},scales:{}},{'item-0:letter':{opacity:35}});
  const graph=layerGraph(scene,values);
  assert.equal(graph.nodes.get('item-0:letter').opacity,35);
  assert.notEqual(graph.nodes.get('item-1:letter').opacity,35);
  assert.equal(layerFrame(graph,values,first.keys[8].f).nodes.get('item-0:letter').tr.pivot[0],640);
});
test('拒绝模板、非法脚本、失配规格、静态替代、漏用选材和缺少视频分析',()=>{
  assert.throws(()=>compileScene({shots:[{}]},config),/objects/);
  assert.throws(()=>compileScene({...program,width:640},config),/规格/);
  for(const x of ['process.exit()','1/0','globalThis','Math.random()'])
    assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',motion:{x}}]},config),/表达式/);
  assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',text:'点击字母'}]},config),/动作/);
  assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',keys:[{f:4},{f:3}]}]},config),/图层参数/);
  assert.throws(()=>compileScene(program,{...config,files:[{path:'bg.png',required:true}]}),/未使用/);
  assert.throws(()=>compileScene(program,{...config,files:[{path:'a.mp4',kind:'video',reference:true}]}),/需分析/);
});
