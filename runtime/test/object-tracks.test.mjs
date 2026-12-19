import test from 'node:test';
import assert from 'node:assert/strict';
import {compileScene} from '../agent-scene.mjs';
import {example,settings,prompt} from './creation-case.mjs';
import {layerGraph,layerFrame,editLayers} from '../../src/layers.mjs';
import {protectEdits} from '../object-tracks.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from './creation-case.mjs';
import {review} from '../agent-review.mjs';

const config={brief:prompt,id:'A',settings,files:['gel-0.svg','gel-1.svg','gel-2.svg','hit.wav'].map(path=>({path,name:path,kind:path.endsWith('wav')?'audio':'image'}))};
test('集中状态展开为独立轨道，视觉偏移不改变逻辑位置，融合与声画同帧',()=>{
  const program=example(false);
  const state=program.simulation.objects[0].states[0];
  state.offset=[2,5];
  const {scene}=compileScene(program,config);
  const graph=layerGraph(scene,{});
  const at=f=>layerFrame(graph,{},f).nodes;
  assert.deepEqual(at(0).get('gel-1').tr.pivot,state.position.map((x,i)=>x+state.offset[i]));
  const event=scene.timing.events[0];
  assert.equal(scene.trackIds.length,41);
  assert.deepEqual(event.sources,['gel-1','gel-4','gel-7','gel-10','gel-13']);
  for(const id of event.sources){
    assert.equal(graph.nodes.get(id).content.asset.default,'gel-0.svg');
    assert.deepEqual(at(59).get(id).tr.pivot,[320,180]);
    assert.equal(at(60).get(id).visible,false);
  }
  for(const id of [event.result,...event.targets]){
    assert.equal(at(59).get(id).visible,false);
    assert.equal(at(60).get(id).visible,true);
  }
  assert(at(60).get(event.result).size[0]>at(59).get(event.sources[0]).size[0]);
  assert(at(60).get('gel-23').visible);
  assert.deepEqual(example(false),example(false));
  const accelerated=compileScene(example(false,40,48),config).scene;
  const faster=layerGraph(accelerated,{});
  for(const id of ['spark','merged','sound'])assert.equal(faster.nodes.get(id).cutIn,48);
  for(const source of event.sources)assert.equal(faster.nodes.get(source).cutOut,48);
  const retimed=layerGraph(scene,editLayers(scene,{}, {'gel-23':{shift:3}}));
  assert.equal(retimed.nodes.get('gel-23').cutIn,3);
  assert.equal(retimed.nodes.get('gel-22').cutIn,0);
});
test('重复 ID、无效帧、引用、单轨改速冲突均不修改输入',()=>{
  for(const mutate of [
    p=>p.simulation.objects.push(p.simulation.objects[0]),
    p=>p.simulation.objects[0].states[1].f=0,
    p=>p.simulation.objects[0].states[1].position[0]=NaN,
    p=>p.simulation.events[0].sources.push('missing'),
    p=>p.simulation.events[0].f=56,
    p=>p.objects.push(p.objects[0])
  ]){
    const p=example(false);mutate(p);
    assert.throws(()=>compileScene(p,config),/模拟对象|状态无效|引用无效|ID/);
  }
  const {scene}=compileScene(example(false),config);
  for(const edit of [{locked:true},{protect:['style']}]){
    const doc={manifest:{compositions:[scene]},values:editLayers(scene,{}, {'gel-23':edit})};
    const before=structuredClone(doc);
    assert.throws(()=>protectEdits(doc,'A'),/gel-23/);
    assert.deepEqual(doc,before);
  }
  for(const edit of [{opacity:29},{deleted:true},{keys:[{f:0,x:1,y:0,opacity:100,scale:100,ease:'linear'}]}]){
    const doc={manifest:{compositions:[scene]},values:editLayers(scene,{}, {'gel-23':edit})};
    const before=structuredClone(doc);
    assert.doesNotThrow(()=>protectEdits(doc,'A'));
    assert.deepEqual(doc,before);
  }
});

test('预期主体独立于 editableSets，拒绝整屏代绘、空挂和离屏虚设',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-track-audit-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const data=fixture(directory,false);
  const cfg={...config,id:data.id,expectedSubjects:40};
  assert.throws(()=>compileScene({objects:[{id:'all',component:'Canvas',size:[640,360]}]},cfg),/仅绑定 0/);
  const p=example(false);
  delete p.editableSets;
  assert.equal(compileScene(p,cfg).subjects.length,41);
  p.objects.find(o=>o.id==='gel-23').to=2;
  p.simulation.objects.find(o=>o.id==='gel-23').states=[{f:0,position:[-200,0]}];
  await assert.rejects(review(directory,cfg,p),/gel-23.*无可见像素/);
});
test('100 个独立对象与 500 个装饰粒子，允许装饰聚合，关键帧覆盖事件两侧',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-track-audit-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const data=fixture(directory,false);
  const p=example(false,100);
  fs.mkdirSync(path.join(directory,'drawings'));
  fs.writeFileSync(path.join(directory,'drawings/art.tsx'),
    'export default {Dust:()=><svg width="640" height="360">{Array.from({length:500},(_,i)=><circle key={i} cx={i*111%640} cy={i*37%360} r={1} fill="white" opacity=".25"/>)}</svg>}');
  p.objects.splice(1,0,{id:'dust',component:'Dust',size:[640,360]});
  p.components=[{name:'Dust'}];
  const {report}=await review(directory,{...config,id:data.id,expectedSubjects:100},p);
  assert.equal(report.customLayers,1);
  assert.equal(report.subjects,101);
  for(const f of [59,60,61])assert(report.frames.includes(f));
});
test('自由公式支持新玩法和非游戏产品广告，核心无需注册',()=>{
  for(const [name,objects] of [
    ['风帆借风过门',[{id:'gate',kind:'rectangle',size:[8,120]},{id:'sail',kind:'text',text:'◢',motion:{x:'-280+550*t',y:'65*sin(2*pi*t)'}}]],
    ['产品广告',[{id:'product',kind:'image',path:'gel-1.svg',motion:{scale:'90+10*t'}},{id:'copy',kind:'text',text:'Mint',pivot:[320,42]}]]
  ])assert.equal(compileScene({name,objects},{...config,brief:name}).animated,1);
});
