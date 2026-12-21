import test from 'node:test';
import assert from 'node:assert/strict';
import {replay} from '../src/rule-engine.mjs';

const sample=()=>({version:1,segments:[{level:2,from:5,to:40,seed:15,state:{power:1},params:{gain:3},
  bodies:[{id:'kite',jitter:1,position:[18,28]}],inputs:[{f:8,id:'kite',position:[30,50],state:{power:2}}],
  rules:[{op:'velocity',id:'lift',velocity:[1,-2],when:['gt','power',1],set:['power',['mul','power','gain']]},
    {id:'mark',op:'hit',when:['eq','power',6]}]}]});
test('分段固定步长，操作、自定义状态与种子可复现',()=>{
  const data=sample(),a=replay(data,50);
  assert.deepEqual(a,replay(JSON.parse(JSON.stringify(data)),50));
  assert.equal(a[0].world.state.power,6);
  assert.equal(a[0].world.events[0].f,8);
  assert.deepEqual(a[0].frames[4][0].position,[31,48]);
  data.segments[0].seed++;
  assert.notDeepEqual(a[0].frames[0],replay(data,50)[0].frames[0]);
  data.segments[0].rules[0].when=['eval','process',0];
  assert.throws(()=>replay(data,50),/白名单/);
  data.segments[0].script='run';
  assert.throws(()=>replay(data,50),/脚本/);
});

import {compileScene} from '../agent-scene.mjs';
const config={id:'LayeredScene',settings:{width:640,height:360,fps:25,seconds:2},brief:'',files:[]};
const shape=id=>({id,kind:'ellipse',size:[15,15],props:{tint:'#6688ff'}});
test('旧轨迹与新片段并存，外观独立，规则可保存重开',()=>{
  const program={objects:['legacy','kite'].map(shape),playback:sample(),simulation:{unit:'frame',events:[],
    objects:[{id:'legacy',states:[{f:0,position:[10,10]}]}]}};
  const {scene}=compileScene(program,config);
  assert.deepEqual(scene.trackIds,['legacy','kite']);
  assert.deepEqual(scene.playback,program.playback);
  assert.equal(scene.objects[1].from,5);
  assert.equal(scene.timing.events[0].base,8);
});

import {planTracks,mergeTracks} from '../src/linked-tracks.mjs';
import {fixture} from './creation-case.mjs';
import {replaceScene} from '../src/story.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('重力、吸引与排斥、弹性碰撞及边界约束',()=>{
  const s={from:0,to:3,level:1,seed:1,gravity:[0,1],bounds:[0,0,80,40],
    bodies:[{id:'a',position:[10,10],radius:4,solid:true,velocity:[3,0]},
      {id:'b',position:[20,10],radius:4,solid:true,velocity:[-3,0]},
      {id:'c',position:[35,10]},{id:'d',position:[79,39]}],
    rules:[{id:'pull',op:'force',ids:['c'],near:'a',distance:60,strength:2}]};
  const run=()=>replay({version:1,segments:[s]},3)[0].world.bodies;
  const [a,b,c,d]=run();
  assert.equal(a.velocity[0],-3);assert.equal(b.velocity[0],3);
  assert.equal(a.position[1],13);assert(c.position[0]<35);assert(d.position[1]<=39);
  s.rules[0].strength=-2;
  assert(run()[2].position[0]>35);
});
test('生成、合并、分裂和移除映射到独立轨道，支持烘焙和解除关联',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-rules-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc,id}=fixture(directory,false);
  const names=['a','b','c','d','e'];
  const s={from:0,to:50,level:1,seed:1,bodies:names.map((id,i)=>({id,position:[50+i*60,100],dormant:i>0})),
    rules:['spawn','merge','split','remove'].map((op,i)=>({id:'rule'+i,op,when:['eq','frame',5+i*8],
      outputs:[['b'],['c'],['d','e'],[]][i],count:i===1?2:1}))};
  const {scene}=compileScene({objects:names.map(shape),playback:{version:1,segments:[s]}},config);
  assert.deepEqual(scene.timing.events.map(e=>e.result),['b','c','d','e',undefined]);
  assert.deepEqual(scene.timing.events[1].sources,['a','b']);
  assert.equal(scene.objects[3].to,29);
  const draft=replaceScene(doc,id,scene);
  for(const action of ['detach','object']){
    const {next}=planTracks(draft,id,{action,ids:['e'],frame:30});
    assert(next.manifest.compositions[0].trackState.detached.includes('e'));
  }
});

import {materialize} from '../src/rule-engine.mjs';
test('跳帧与冷启动一致，素材不触发重算，操作只回退至最近检查点',()=>{
  const data=sample(),s=data.segments[0];
  s.to=155;
  const second=structuredClone(s);
  second.bodies[0].id=second.inputs[0].id='leaf';
  for(const r of second.rules)r.id+='2';
  data.segments.push(second);
  const cache=[],stats={};
  const run=until=>replay(data,160,{cache,stats,until});
  const cold=run();
  assert.equal(stats.steps,300);
  assert.deepEqual(run(64),replay(data,160,{until:64}));
  assert.deepEqual(run(),cold);
  s.inputs.push({id:'kite',f:112,velocity:[-1,0]});
  assert.deepEqual(run(),replay(data,160));
  assert.equal(stats.steps,60);
  second.seed++;
  assert.deepEqual(run(),replay(data,160));assert.equal(stats.steps,150);
  const program={objects:[shape('kite'),shape('leaf')],playback:data};
  program.objects[0].props.tint='#000000';
  const result=materialize(program,160,{cache,stats});
  assert.equal(stats.steps,0);assert(stats.error<=.100001);
  assert(stats.keys<stats.raw/3);
  assert(JSON.stringify(result.simulation).length<JSON.stringify(cold[0].frames).length);
  assert.deepEqual(result,materialize(JSON.parse(JSON.stringify(program)),160));
});

import {levelCase,levels} from './rule-case.mjs';
import {changeThreshold} from '../../test/legacy/runtime/rule-plan.mjs';
import {requestScope} from '../src/creation-impact.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {saveJson} from '../../src/files.mjs';

test('三同色、三加一异色、四个接触、晚到与受限反例断言',()=>{
  const {segment:s}=levelCase();
  const run=()=>replay({version:1,segments:[s]},30)[0].world.events;
  s.bodies[5].position=[400,100];s.bodies[4].position=[400,80];
  assert.equal(run().length,0);
  s.bodies[4].position=[245,160];s.bodies[4].team='b';
  assert.equal(run().length,0);
  s.bodies[4].team='a';
  s.inputs=[{f:18,id:s.bodies[5].id,position:[200,160]}];
  s.assertions=[{f:29,test:['eq','events',1],message:'只接触一次'}];
  assert.equal(run().length,1);assert.equal(run()[0].sources.length,4);
  s.assertions[0].test[2]=2;
  assert.throws(run,/29 帧.*只接触一次/);
});
test('从第二关起都四球融合，第一关完整保留，调速后复验来源、结果、闪光和音轨',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-rules-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false),{id}=body;
  body.prompt='从第二关起都四球融合';
  const scope=requestScope(body.doc.manifest.compositions[0],body);
  assert.deepEqual(scope,{kind:'rule',level:2,count:4});
  assert.throws(()=>changeThreshold(body.doc,id,scope),/未迁移永久规则/);
  assert.throws(()=>requestScope(body.doc.manifest.compositions[0],{prompt:'不要从第二关起都四球融合'}),/未明确/);
  const base=compileScene(levels(),{...body,brief:'',files:body.media}).scene;
  body.doc=replaceScene(body.doc,id,base);
  const locked=structuredClone(body.doc);
  locked.values.layers={[id]:{components:{},edits:{'l2-node4':{locked:true}}}};
  assert.throws(()=>changeThreshold(locked,id,scope),/锁定/);
  locked.values.layers[id].edits={'l2-base':{locked:true}};
  assert.doesNotThrow(()=>changeThreshold(locked,id,scope));
  locked.values.layers[id].edits={copy4:{source:'l2-node4',locked:true}};
  assert.throws(()=>changeThreshold(locked,id,scope),/l2-node4 → copy4.*帧.*锁定/);
  const tweaked=structuredClone(body.doc);
  tweaked.manifest.compositions[0].timing.events[2].sources.pop();
  assert.throws(()=>changeThreshold(tweaked,id,scope),/局部事件差异/);
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  const result=await studioAgent({directory,signal:AbortSignal.timeout(25000),invoke:async()=>assert.fail('不需要调用模型')},body,body.media,{});
  assert.deepEqual(result.scene.objects.slice(0,9),base.objects.slice(0,9));
  assert.equal(result.report.validation.evidence.length,2);
  assert.deepEqual(result.scene.playback.segments.map(s=>s.rules[0].count),[5,4,4]);
  const changed=planTracks(result.final,id,{action:'speed',speed:1.5}).next.manifest.compositions[0];
  assert.deepEqual(changed.timing.events.map(e=>e.sources.length),[5,4,4]);
  for(const event of changed.timing.events){
    for(const k of event.sources)assert.equal(changed.objects.find(n=>n.id===k).to,event.base);
    for(const k of [...event.targets,event.result])assert.equal(changed.objects.find(n=>n.id===k).from,event.base);
  }
});

import {validateLayerScene} from '../../src/layers.mjs';
test('占位方案、临时对象和占位文案不得通过编译或进入交付',()=>{
  const program={objects:[shape('product')]};
  assert.throws(()=>compileScene({...program,prototypeOnly:true},config),/原型/);
  assert.throws(()=>compileScene({objects:[{...shape('box'),temporary:true}]},config),/占位/);
  assert.throws(()=>compileScene({objects:[{id:'text',kind:'text',text:'待替换'}]},config),/占位/);
  const {scene}=compileScene(program,config);
  scene.objects[0].placeholder=true;
  assert.throws(()=>validateLayerScene(scene),/临时占位/);
});

test('无参考新玩法与非游戏产品广告均使用原生对象和真实画面抽检',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-rules-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const segment={level:1,seed:72,from:0,to:90,bodies:[
    {id:'kite',position:[80,200],velocity:[5,0]},{id:'gate',position:[300,200],radius:22}],
    rules:[{id:'turn',op:'velocity',near:'gate',ids:['kite'],velocity:[2,-4]},
      {id:'crossing',op:'hit',near:'gate',ids:['kite'],targets:['pulse']}]};
  const race={objects:[shape('kite'),shape('gate'),{...shape('pulse'),pivot:[320,190]}],playback:{version:1,segments:[segment]}};
  const product={objects:[{id:'watch',kind:'image',path:'gel-0.svg',pivot:[150,175],size:[145,145],motion:{y:'12*sin(6*t)'}},
    {id:'title',kind:'text',text:'Glow Mini',pivot:[445,160],size:[205,70],fontSize:31,color:'#227755'}]};
  for(const [prompt,program] of [['自由创作，风筝穿过门后转向的玩法',race],['自由创作，制作新品广告，产品与标题独立',product]]){
    const result=await studioAgent({directory,signal:AbortSignal.timeout(25000),state:{registry:new Map()},
      invoke:async()=>JSON.stringify(program)},{...body,prompt},body.media,{});
    assert(result.report.changed);
    if(program===race)assert.equal(result.scene.timing.events[0].base,40);
    else assert.equal(result.scene.objects[1].content.text,'Glow Mini');
  }
});

import {layerGraph,layerFrame} from '../../src/layers.mjs';
test('R2.4 保留已接受的操作输入，拒绝覆盖无来源旧轨迹及夹带的规则变化',()=>{
  const options={...config,settings:{...config.settings,seconds:3,fps:30},files:[{path:'hit.wav',kind:'audio'}]};
  const compile=p=>compileScene(p,options).scene;
  const base=compile(levels()),id=base.id;
  const doc={manifest:{runtimeVersion:1,entry:'src/index.tsx',compositions:[base]},values:{}};
  const program=levels();
  program.playback.segments[1].inputs=[{f:31,id:'l2-base',position:[254,160]}];
  const proposal=compile(program);
  const apply=scene=>mergeTracks(doc,id,scene,{prompt:'修改 l2-base 运动轨迹'});
  const accepted=apply(proposal),saved=JSON.parse(JSON.stringify(accepted));
  const change=d=>changeThreshold(d,id,{level:2,count:4}).final;
  const center=d=>layerFrame(layerGraph(d.manifest.compositions[0],d.values),d.values,31).nodes.get('l2-base').tr.pivot[0];
  const next=change(saved);
  assert.deepEqual([doc,accepted,next].map(center),[240,254,254]);
  assert.equal(next.manifest.compositions[0].timing.events[1].sources.length,4);
  assert.equal(next.manifest.compositions[0].playback.segments[1].inputs,undefined);
  assert.equal(next.manifest.compositions[0].inputEdits['l2-base'].source,'display');
  const input=scene=>mergeTracks(doc,id,scene,{prompt:'修改 l2-base 运动轨迹的操作输入'});
  assert.throws(()=>input(proposal),/改变了规则事件/);
  program.playback.segments[1].inputs[0].position[0]=250;
  const playable=change(input(compile(program)));
  assert.equal(center(playable),250);
  assert.deepEqual(playable.manifest.compositions[0].playback.segments[1].inputs,program.playback.segments[1].inputs);
  const legacy=structuredClone(accepted);
  delete legacy.manifest.compositions[0].inputEdits;
  assert.throws(()=>change(legacy),/l2-base.*31 帧/);
  assert.equal(center(legacy),254);
  const altered=structuredClone(proposal);
  altered.playback.segments[1].rules[0].count=4;
  assert.throws(()=>input(altered),/规则/);
  assert.equal(center(doc),240);
});

test('R3.3 由用户指定同色门槛，只改后续关卡，晚到的第五球不重复触发',()=>{
  const options={...config,settings:{...config.settings,seconds:3,fps:30},files:[{path:'hit.wav',kind:'audio'}]};
  const program=levels();
  for(const s of program.playback.segments){
    s.rules[0].sameTeam=false;
    s.bodies[1].team='b';
  }
  const compile=()=>compileScene(program,options).scene;
  const base=compile(),scope=requestScope(base,{prompt:'从第二关起都四个同色球融合'});
  assert.deepEqual(scope,{kind:'rule',level:2,count:4,sameTeam:true});
  const change=scene=>changeThreshold({manifest:{compositions:[scene]},values:{}},scene.id,scope).scene;
  const next=change(base);
  assert.deepEqual(next.playback.segments[0],base.playback.segments[0]);
  for(const s of next.playback.segments.slice(1)){
    assert(s.rules[0].sameTeam);
    const events=next.timing.events.filter(e=>e.id===s.rules[0].id);
    assert.equal(events.length,1);
    assert.deepEqual(events[0].sources,s.bodies.slice(2,6).map(b=>b.id));
  }
  program.playback.segments[1].bodies[2].team='b';
  assert.throws(()=>change(compile()),/触发|满足新规则/);
  const s=levelCase(1,4).segment;
  s.bodies[5].position=[500,300];
  s.bodies[1].team='b';
  const run=()=>replay({version:1,segments:[s]},30)[0].world.events;
  assert.equal(run().length,0);
  s.inputs=[{id:s.bodies[5].id,f:18,position:[240,135]}];
  assert.deepEqual(run().map(e=>e.f),[18]);
  s.bodies[1].team='a';
  assert.deepEqual(run().map(e=>e.f),[9]);
});

test('R4.1 五球未触发时保留定义，四球补齐结果音画，恢复五球无孤立引用',()=>{
  const options={...config,settings:{...config.settings,seconds:3,fps:30},files:[{path:'hit.wav',name:'hit.wav',kind:'audio'}]};
  const p=levels();
  p.playback.segments[1].bodies[5].position=[500,300];
  const scene=compileScene(p,options).scene,id=scene.id;
  const keys=['l2-product','l2-flash','l2-sound'];
  const run=(s,count,edits={})=>changeThreshold({manifest:{compositions:[s]},values:{layers:{[id]:{components:{},edits:{'l2-base':{locked:true},...edits}}}}},id,{level:2,count}).scene;
  const absent=s=>{
    assert(!s.timing.events.some(e=>e.id==='l2-join'));
    for(const k of keys)assert(!s.objects.some(n=>n.id===k)&&!s.trackIds.includes(k));
  };
  absent(scene);
  const four=run(JSON.parse(JSON.stringify(scene)),4);
  const event=four.timing.events.find(e=>e.id==='l2-join');
  assert.equal(event.sources.length,4);
  for(const k of keys)assert.equal(four.objects.find(n=>n.id===k).from,event.base);
  assert.equal(four.objects.find(n=>n.id==='l2-sound').content.asset.default,'hit.wav');
  assert(four.trackIds.includes('l2-product'));
  assert.throws(()=>run(four,5,{'l2-product':{locked:true}}),/l2-product.*锁定/);
  assert.throws(()=>run(four,5,{copy:{source:'l2-product'}}),/copy/);
  const back=run(four,5);
  absent(back);
  assert.deepEqual(run(back,4).timing,four.timing);
  const broken=structuredClone(scene);
  broken.dormantLayers=broken.dormantLayers.filter(n=>n.id!=='l2-flash');
  assert.throws(()=>run(broken,4),/l2-flash/);
  absent(scene);
});
