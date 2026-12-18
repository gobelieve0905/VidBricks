import assert from 'node:assert/strict';
import test from 'node:test';
import {compileScene} from '../agent-scene.mjs';
import {example,settings,prompt} from './creation-case.mjs';
import {layerGraph,editLayers,layerFrame,sampleLayer,changePose} from '../../src/layers.mjs';
import {planTracks,mergeTracks} from '../src/linked-tracks.mjs';
import {retime,resolveEvents} from '../src/track-events.mjs';

const config={brief:prompt,id:'A',settings,files:['gel-0.svg','gel-1.svg','gel-2.svg','hit.wav'].map(path=>({path,name:path,kind:path.endsWith('wav')?'audio':'image'}))};
const compile=p=>compileScene(p,config).scene;
const document=(scene=compile(example(false)),values={})=>({manifest:{runtimeVersion:1,entry:'src/index.tsx',compositions:[scene]},values});
const first=doc=>doc.manifest.compositions[0];
const row=(scene,id)=>scene.objects.find(n=>n.id===id);
test('四类事件、反向声明和相对帧，调速同步来源、结果、动画与音轨',()=>{
  const p=example(false),events=p.simulation.events;
  events.push({id:'end',type:'end',sources:['merged'],after:'arrive',offset:3},
    {id:'arrive',type:'arrival',sources:['merged'],after:'fusion',offset:2},
    {id:'contact',type:'contact',sources:['gel-23'],after:'fusion',offset:-4});
  const scene=compile(p),next=retime(scene,1.25,[]);
  assert.deepEqual(next.timing.events.map(e=>e.base),[48,53,50,44]);
  const graph=layerGraph(next,{});
  for(const id of ['spark','merged','sound']){
    assert(!layerFrame(graph,{},47).nodes.get(id).visible);
    assert(layerFrame(graph,{},48).nodes.get(id).visible);
  }
  assert.equal(row(next,'sound').to,63);
  assert.equal(row(next,'spark').keys[0].f,48);
  assert.deepEqual(layerFrame(graph,{},47).nodes.get('gel-1').tr.pivot,[320,180]);
  assert.deepEqual(retime(retime(next,1.5,[]),1,[]).objects,scene.objects);
  assert.throws(()=>retime(scene,0.7,[]),/越界/);
  assert.throws(()=>retime(scene,NaN,[]),/速度/);
});
test('拒绝循环、孤立、重复、非整数、越界和歧义绑定',()=>{
  const e={id:'event',after:'other',offset:2};
  for(const list of [[e,{...e,id:'other',after:'event'}],[e],[e,e],[{...e,offset:Infinity}],[{...e,f:2}],[{id:'bad',f:90}],[{id:'bad',f:1.5}],[{id:'bad',type:'custom',f:5}],[e,{id:'other',f:89}]])
    assert.throws(()=>resolveEvents(list,90),/事件/);
  const p=example(false);
  p.simulation.events.push({...p.simulation.events[0],id:'two'});
  assert.throws(()=>compile(p),/引用无效/);
});

const plan=(doc,action,opts={})=>planTracks(doc,'A',{action,ids:['gel-23'],...opts});
const nodes=doc=>layerGraph(first(doc),doc.values).nodes;
const sample=(doc,t,id='gel-23')=>sampleLayer(nodes(doc).get(id),doc.values,t);
test('稳定 ID 合并替换素材、效果和手调单轴，脱离后保留独立轨道',()=>{
  const doc=document(),base=first(doc);
  const keys=row(base,'gel-23').keys.map(k=>({...k,x:42}));
  doc.values=editLayers(base,{content:{'gel-23':{asset:'gel-2.svg'}}},{'gel-23':{effects:[{id:'preset'}],keys}});
  const proposal=compile(example(false,40,48));
  proposal.objects.reverse();
  const target=row(proposal,'gel-23');
  target.content.asset.options=target.content.asset.options.filter(o=>o.path!=='gel-2.svg');
  target.keys=target.keys.map(k=>({...k,x:13,y:67}));
  const result=mergeTracks(doc,'A',proposal);
  assert.equal(sample(result,17).x,42);
  assert.equal(sample(result,17).y,67);
  assert.equal(nodes(result).get('gel-23').effects[0].id,'preset');
  assert.equal(result.values.content['gel-23'].asset,'gel-2.svg');
  assert(row(first(result),'gel-23').content.asset.options.some(o=>o.path==='gel-2.svg'));
  const detached=plan(doc,'detach').next;
  const kept=mergeTracks(detached,'A',proposal);
  assert.deepEqual(sample(kept,17),sample(doc,17));
  assert.equal(row(first(kept),'sound').from,48);
});
test('删除、依赖、版本和锁定冲突提示范围，不修改原稿',()=>{
  for(const [change,reason] of [
    [(s,p)=>{p.objects=p.objects.filter(n=>n.id!=='sky')},/sky/],
    [(s,p)=>{row(p,'gel-23').parentId=undefined},/gel-23/],
    [(s,p)=>{p.timing.events[0].targets=['spark']},/fusion.*sound/],
    [(s,p)=>{p.layerVersion=2},/版本/],
    [(s,p,d)=>{d.values=editLayers(s,{}, {'gel-23':{locked:true},'gel-24':{protect:['animation']}})},/gel-23.*\ngel-24/]
  ]){
    const doc=document(),proposal=compile(example(false));
    change(first(doc),proposal,doc);
    const before=structuredClone(doc);
    assert.throws(()=>mergeTracks(doc,'A',proposal),reason);
    assert.deepEqual(doc,before);
  }
});
test('对象逐帧比较、事件钉帧、保留跳变，独立轨道可重新编辑',()=>{
  const doc=document(),n=row(first(doc),'gel-23');
  n.keys=n.keys.map((k,i)=>({...k,ease:i===1?'hold':'smooth'}));
  const {next,report}=plan(doc,'object');
  assert(report[0].maxError<=0.1&&report[0].keys<90);
  const keys=nodes(next).get(n.id).keys;
  for(const f of [n.keys[2].f-1,n.keys[2].f,59,60,61])assert(keys.some(k=>k.f===f));
  for(let f=0;f<90;f++){
    const a=sample(doc,f),b=sample(next,f);
    assert(Math.hypot(a.x-b.x,a.y-b.y)<=0.1);
  }
  const updated=changePose(next.values,first(next),nodes(next).get(n.id),21,{x:300});
  assert.equal(sample({...next,values:updated},21).x,300);
  assert.equal(sample(plan({...next,values:updated},'speed',{speed:1.25}).next,21).x,300);
});
test('属性烘焙仅覆盖 X，选区与跨镜头分段不改变镜头外轨迹',()=>{
  const doc=document(),scene=first(doc),target=row(scene,'gel-23');
  target.keys.forEach(k=>k.ease='smooth');
  const partial=plan(doc,'property',{field:'x'}).next;
  const proposal=structuredClone(scene);
  for(const k of row(proposal,'gel-23').keys){k.x=64;k.y=72;}
  const merged=mergeTracks(partial,'A',proposal);
  assert.equal(sample(merged,9).x,sample(doc,9).x);
  assert.equal(sample(merged,9).y,72);
  const batch=plan(doc,'selection',{ids:['gel-23','gel-24']});
  assert.equal(batch.report.length,2);
  scene.shots=[{from:0,to:43},{from:43,to:90}];
  const shot=plan(doc,'shot',{frame:20});
  assert(shot.affected.includes('gel-23')&&!shot.affected.includes('merged')&&!shot.affected.includes('sound'));
  assert.equal(sample(shot.next,55).x,sample(doc,55).x);
  assert.throws(()=>plan(doc,'shot',{tolerance:Infinity}),/误差/);
  assert.throws(()=>plan(doc,'object',{ids:['missing']}),/missing/);
});
test('原生淡入烘焙为透明度，动态形变、视频和效果参数独立保留',()=>{
  const doc=document(),scene=first(doc),target=row(scene,'gel-23');
  target.animation={enter:{type:'fadeIn',duration:10}};
  const baked=nodes(plan(doc,'object').next).get(target.id);
  assert.deepEqual(baked.animation,{});
  assert.equal(baked.keys[0].opacity,0);
  for(const component of ['Video','CustomTexture']){
    target.component=component;
    if(component==='Video')target.content.asset.kind='video';
    else delete target.content;
    target.props={strength:2};
    target.effects=[{id:'shape'}];
    target.animation={enter:{type:'scaleIn',duration:10}};
    const result=plan(doc,'object'),node=nodes(result.next).get(target.id);
    assert.equal(node.component,component);
    assert.deepEqual(node.props.strength,2);
    assert.deepEqual(node.effects,target.effects);
    assert.deepEqual(node.animation,target.animation);
    assert.match(result.report[0].boundaries.join(' '),/独立组件.*效果.*动画/);
  }
});
test('批量操作检查每个目标和父组，任一锁定时无部分应用',()=>{
  for(const action of ['speed','selection','shot']){
    const doc=document();
    doc.values=editLayers(first(doc),{},{'gel-24':{locked:true}});
    const before=structuredClone(doc);
    assert.throws(()=>plan(doc,action,{ids:['gel-23','gel-24'],speed:1.25}),/gel-24/);
    assert.deepEqual(doc,before);
  }
  const doc=document();
  doc.values=editLayers(first(doc),{}, {float:{locked:true}});
  assert.throws(()=>plan(doc,'object'),/gel-23/);
});
test('恢复调速基线，重新生成保留手动速度，损坏的时钟和属性版本被拒绝',()=>{
  const doc=document(),before=plan(doc,'speed',{speed:1.25}).next;
  const saved=JSON.parse(JSON.stringify(before));
  const merged=mergeTracks(saved,'A',compile(example(false)));
  assert.equal(row(first(merged),'sound').from,48);
  assert.equal(row(first(plan(merged,'speed',{speed:1}).next),'sound').from,60);
  for(const change of [
    s=>s.origin.clips[0].keys[0].x=Infinity,s=>s.origin.clips[0]=null,
    s=>s.origin.events[0].f=58,s=>s.masks={'gel-23':[{lo:0,hi:14,fields:['bad']}]},
    s=>s.version=2
  ]){
    const copy=structuredClone(saved);
    change(first(copy).trackState);
    assert.throws(()=>plan(copy,'speed',{speed:1.5}),/无效|变化/);
  }
});
test('调速不重写事件关系之外的手工关键帧',()=>{
  const doc=document(),scene=first(doc);
  const keys=row(scene,'magnet').keys.map(k=>({...k,x:78}));
  doc.values=editLayers(scene,{}, {magnet:{locked:true,keys}});
  const {next,affected}=plan(doc,'speed',{speed:1.25});
  assert(!affected.includes('magnet'));
  assert.deepEqual(nodes(next).get('magnet').keys,keys);
});
