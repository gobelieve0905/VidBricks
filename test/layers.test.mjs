import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {layerGraph,layerFrame,editLayers,layerData,duplicateLayers,groupLayers,changePose,sampleLayer,componentRoot,componentTransformRoots,scaleWholeTrack,scaleWholeTrackAxis,scaleComponentFamily,validateLayers,interpolateCurve} from '../src/layers.mjs';
import {applyRefineOperations} from '../src/refine-operations.mjs';
import {readRefinement,saveRefinement,validateRefinement} from '../src/refine-store.mjs';
import {checkPositionProject} from '../src/position-check.mjs';

const empty=()=>({positions:{},landings:{}});
const obj=(id,component='Disc',extra={})=>({id,name:id,component,pivot:[100,100],scalable:true,...extra});
const scene={id:'Demo',layerVersion:1,width:640,height:360,duration:180,objects:[
 obj('group','Group',{group:true}),obj('ball','Disc',{parentId:'group',link:'hit',anchorRole:'primary',to:60,visualTo:180,props:{text:'A',color:'#ffffff',size:48},ranges:{size:[1,200]}}),
 obj('other','Disc',{props:{text:'B',color:'#ffffff',size:48},ranges:{size:[1,200]}}),
 obj('fx','Splash',{link:'hit',related:true,anchor:'ball',from:20,to:35}),obj('audio','Audio',{link:'hit',related:true,anchor:'ball',from:20,to:35,audio:true}),
]};
const get=(v,f=0,solo=[])=>layerFrame(layerGraph(scene,v),v,f,solo).nodes;

test('independent component width and height scales propagate through parent transforms and keys',()=>{
 const custom={id:'Axis',layerVersion:1,width:640,height:360,duration:60,objects:[
   obj('root','Group',{family:'vb-part-axis',group:true,pivot:[100,100]}),
   obj('slot','Disc',{family:'vb-slot-axis',parentId:'root',pivot:[110,120]})]};
 let values={...empty(),scalesX:{root:150},scalesY:{root:80}};
 let root=layerFrame(layerGraph(custom,values),values,0).nodes.get('root'),slot=layerFrame(layerGraph(custom,values),values,0).nodes.get('slot');
 assert.equal(root.tr.scaleX,1.5);assert.equal(root.tr.scaleY,.8);assert.deepEqual(slot.tr.pivot,[115,116]);
 values=changePose(values,custom,layerGraph(custom,values).nodes.get('root'),0,{scaleX:180});
 assert.equal(sampleLayer(layerGraph(custom,values).nodes.get('root'),values,0).scaleX,180);
 values=scaleWholeTrackAxis(values,custom,layerGraph(custom,values).nodes.get('root'),0,'y',120);
 assert.equal(sampleLayer(layerGraph(custom,values).nodes.get('root'),values,0).scaleY,120);
});

test('hierarchy evaluates nested position, scale, visibility, lock, time and ancestor opacity',()=>{
 let v={...empty(),positions:{group:[20,30],ball:[3,4]},scales:{group:200}};
 let nodes=get(v);assert.deepEqual(nodes.get('ball').tr.pivot,[126,138]);
 v=editLayers(scene,v,{group:{shift:10,in:5,out:80,opacity:50},ball:{shift:3,opacity:40,locked:true}});
 nodes=get(v,20);assert.equal(nodes.get('ball').time,7);assert.equal(nodes.get('ball').cutIn,15);assert.equal(nodes.get('ball').cutOut,73);
 assert.equal(nodes.get('ball').alpha,.2);assert.equal(nodes.get('ball').disabled,true);
 assert.equal(get(v,14).get('ball').visible,false);
 v=editLayers(scene,v,{group:{hidden:true}});assert.equal(get(v,20).get('ball').visible,false);
});
test('Solo includes selected descendants, keeps ancestors available for transforms and never mutates saved state',()=>{
 const v=empty(),before=JSON.stringify(v);assert.equal(get(v,0,['ball']).get('ball').visible,true);assert.equal(get(v,0,['ball']).get('other').visible,false);
 assert.equal(get(v,0,['group']).get('ball').visible,true);assert.equal(get(v).get('other').visible,true);assert.equal(JSON.stringify(v),before);
});
test('keyframes honor parent-local time, hold, linear and cubic interpolation',()=>{
 let v=editLayers(scene,empty(),{group:{shift:10}}),n=layerGraph(scene,v).nodes.get('ball');
 v=changePose(v,scene,n,10,{x:0,ease:'linear'});n=layerGraph(scene,v).nodes.get('ball');
 v=changePose(v,scene,n,30,{x:100,scale:200,opacity:40});n=layerGraph(scene,v).nodes.get('ball');
 assert.equal(sampleLayer(n,v,20).x,50);assert.equal(sampleLayer(n,v,20).opacity,70);assert.equal(sampleLayer(n,v,9).x,0);assert.equal(sampleLayer(n,v,100).x,100);
 const keys=n.keys.map((k,i)=>i?k:{...k,ease:'hold'});v=editLayers(scene,v,{ball:{keys}});assert.equal(get(v,20).get('ball').tr.pivot[0],100);
 assert.ok(Math.abs(interpolateCurve(.5,[.3,0,.7,1])-.5)<.0001);
});
test('整体组件缩放覆盖完整轨道，并按同一倍率同步组件族',()=>{
 const keys=[{f:0,x:0,y:0,scale:100,opacity:100,ease:'linear'},{f:40,x:40,y:0,scale:150,opacity:100,ease:'linear'}];
 let v=editLayers(scene,empty(),{ball:{keys}}),ball=layerGraph(scene,v).nodes.get('ball');
 v=scaleWholeTrack(v,scene,ball,20,150);
 let scaled=layerGraph(scene,v).nodes.get('ball');
 assert.equal(sampleLayer(scaled,v,20).scale,150);
 assert.deepEqual(scaled.keys.map(k=>k.scale),[120,180]);
 assert.equal(sampleLayer(layerGraph(scene,v).nodes.get('other'),v,20).scale,100);
 v=scaleComponentFamily(v,scene,'Disc',20,180,'ball');
 scaled=layerGraph(scene,v).nodes.get('ball');
 assert.equal(sampleLayer(scaled,v,20).scale,180);
 assert.equal(sampleLayer(layerGraph(scene,v).nodes.get('other'),v,20).scale,120);
});
test('组件内部目标统一归一到最近组件根，普通分组保持独立',()=>{
 const custom={...scene,id:'Custom',objects:[
   obj('part','Group',{group:true,family:'vb-part-demo'}),
   obj('slot','Disc',{parentId:'part',family:'vb-slot-demo'}),
   obj('plain','Group',{group:true}),
   obj('plainChild','Disc',{parentId:'plain'})
 ]};
 const graph=layerGraph(custom,empty());
 assert.equal(componentRoot(graph,graph.nodes.get('slot')).id,'part');
 assert.deepEqual(componentTransformRoots(graph,['slot']).map(n=>n.id),['part']);
 assert.equal(componentRoot(graph,graph.nodes.get('plainChild')).id,'plainChild');
});
test('visual instances duplicate independently with shared defaults, detached family, and no sound triggers',()=>{
 let v=editLayers(scene,empty(),{ball:{props:{text:'C'}}},{Disc:{color:'#ff0000'}});
 const copy=duplicateLayers(scene,v,['ball']);v=copy.values;let n=get(v,100).get(copy.ids[0]);
 assert.equal(n.props.text,'C');assert.equal(n.props.color,'#ff0000');assert.equal(n.link,null);assert.equal(n.visible,true);
 assert.equal(layerGraph(scene,v).all.length,scene.objects.length+1);
 v=editLayers(scene,v,{[n.id]:{props:{text:'D'}}});assert.equal(get(v).get('ball').props.text,'C');
 const detached=duplicateLayers(scene,v,[n.id],{detached:true});const family=get(detached.values).get(detached.ids[0]).family;
 const next=editLayers(scene,detached.values,{}, {Disc:{color:'#00ff00'},[family]:{color:'#ff0000'}});
 assert.equal(get(next).get('ball').props.color,'#00ff00');assert.equal(get(next).get(detached.ids[0]).props.color,'#ff0000');
});
test('full animation copies relink their own anchors and preserve sync when shifted or duplicated again',()=>{
 const copy=duplicateLayers(scene,empty(),['ball'],{full:true}),id=copy.ids[0];
 const v=editLayers(scene,copy.values,{[id]:{shift:12}}),g=layerGraph(scene,v),ball=g.nodes.get(id);
 const fx=g.all.find(n=>n.batch===ball.batch&&n.source==='fx');const audio=g.all.find(n=>n.batch===ball.batch&&n.source==='audio');
 assert.equal(fx.anchorId,id);assert.equal(fx.start,32);assert.equal(audio.start,32);assert.equal(g.nodes.get('fx').start,20);
 const twice=duplicateLayers(scene,v,[id],{full:true});const g2=layerGraph(scene,twice.values),b2=g2.nodes.get(twice.ids[0]);
 const fx2=g2.all.find(n=>n.batch===b2.batch&&n.source==='fx');assert.equal(fx2.anchorId,b2.id);assert.equal(fx2.start,32);
 assert.equal(g2.all.filter(n=>n.source==='audio').length,3);
});
test('groups are nested instances and deleted descendants do not reappear on duplication',()=>{
 let grouped=groupLayers(scene,empty(),['group','other']);let g=layerGraph(scene,grouped.values);
 assert.equal(g.nodes.get('ball').parentId,'group');assert.equal(g.nodes.get('group').parentId,grouped.ids[0]);
 let v=editLayers(scene,grouped.values,{ball:{deleted:true}}),copy=duplicateLayers(scene,v,grouped.ids);
 g=layerGraph(scene,copy.values);const id=copy.ids[0];assert.ok(g.nodes.get(id).group);
 assert.equal(g.all.filter(n=>n.source==='ball').length,1);
});
test('graph and persistence reject cycles, unsafe IDs, invalid properties, times and sources',()=>{
 for(const patch of [{group:{parentId:'ball'}},{group:{parentId:'group'}},{ball:{source:'missing'}},{ball:{props:{size:-3}}},{ball:{in:60,out:20}},{ball:{props:{color:'red'}}}]){
  if(patch.ball?.source)continue;assert.throws(()=>layerGraph(scene,editLayers(scene,empty(),patch)));
 }
 assert.throws(()=>layerGraph(scene,editLayers(scene,empty(),{clone:{source:'missing'}})));
 assert.throws(()=>validateLayers(JSON.parse('{"Demo":{"edits":{"__proto__":{}},"components":{}}}')));
 assert.throws(()=>layerGraph(scene,editLayers(scene,empty(),{ball:{props:{undeclared:1}}})));
});
test('AI edits share layer operations, reject locked objects, remain atomic and support animated poses',()=>{
 let v=editLayers(scene,empty(),{ball:{locked:true}});
 const opts={scene,objects:layerGraph(scene,v).all,events:[],positionVersion:2,frame:0};
 assert.throws(()=>applyRefineOperations(v,[{op:'move',id:'ball',value:[2,4]}],opts));
 v=empty();let result=applyRefineOperations(v,[{op:'layer',id:'ball',value:{props:{text:'Z'}}},{op:'move',id:'other',value:[30,40]},{op:'duplicate',id:'ball',value:'full'}],{...opts,objects:layerGraph(scene,v).all});
 assert.equal(get(result.values).get('ball').props.text,'Z');assert.deepEqual(result.values.positions.other,[30,40]);assert.deepEqual(v,empty());
 assert.throws(()=>applyRefineOperations(v,[{op:'move',id:'other',value:[30,40]},{op:'layer',id:'ball',value:{props:{size:999}}}],{...opts,objects:layerGraph(scene,v).all}));assert.deepEqual(v,empty());
});
test('saved layers, copies and keyframes reopen identically and revision conflicts protect newer edits',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-layers-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(path.join(dir,'vidbricks-project.json'),JSON.stringify({positionVersion:2,compositions:[scene]}));
 fs.writeFileSync(path.join(dir,'vidbricks-refine.json'),JSON.stringify(empty()));
 const initial=readRefinement(dir),copy=duplicateLayers(scene,initial.values,['ball'],{full:true});
 const saved=saveRefinement(dir,{revision:initial.revision,values:copy.values});
 assert.deepEqual(readRefinement(dir),saved);assert.throws(()=>saveRefinement(dir,{revision:initial.revision,values:empty()}),/其他窗口/);
 assert.throws(()=>saveRefinement(dir,{revision:saved.revision,values:{...saved.values,positions:{missing:[1,2]}}}),/未声明/);
 assert.throws(()=>saveRefinement(dir,{revision:saved.revision,values:editLayers(scene,saved.values,{ball:{props:{size:0}}})}));
});
test('new projects require the shared runtime and strict layer checks',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-starter-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.cpSync(new URL('../starter/',import.meta.url),dir,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
 fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({scripts:{studio:'agent studio',render:'vidbricks render',check:'agent check --layers'},dependencies:{'vidbricks':'0.5.0'}}));
 assert.equal(checkPositionProject(dir,{requireLayers:true}).count,10);
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'vidbricks-project.json')));delete manifest.compositions[0].layerVersion;
 fs.writeFileSync(path.join(dir,'vidbricks-project.json'),JSON.stringify(manifest));assert.throws(()=>checkPositionProject(dir,{requireLayers:true}),/图层接口/);
});

import {arrangeLayers} from '../src/layers.mjs';
test('stack order is stable across multi-selection, nesting, ungroup and saved graph',()=>{
 const order=(v,parent)=>layerGraph(scene,JSON.parse(JSON.stringify(v))).children.get(parent).map(n=>n.id);
 let v=arrangeLayers(scene,empty(),['fx','other'],'front');
 assert.deepEqual(order(v),['group','audio','other','fx']);
 v=arrangeLayers(scene,v,['other','fx'],'down');
 assert.deepEqual(order(v),['group','other','fx','audio']);
 v=arrangeLayers(scene,v,['other'],'below','ball');
 assert.deepEqual(order(v,'group'),['other','ball']);
 v=arrangeLayers(scene,v,['other'],'up');
 assert.deepEqual(order(v,'group'),['ball','other']);
 v=arrangeLayers(scene,v,['other'],'out');
 assert.deepEqual(order(v),['group','other','fx','audio']);
 assert.throws(()=>arrangeLayers(scene,v,['group'],'above','ball'));
 assert.throws(()=>arrangeLayers(scene,editLayers(scene,v,{group:{locked:true}}),['fx'],'inside','group'));
 assert.equal(layerGraph(scene,v).nodes.get('ball').parentId,'group');
});

test('reparent preserves composed scale, position, key timing and local source frame',()=>{
 const s={...scene,objects:[...scene.objects,obj('target','Group',{group:true,pivot:[280,90]})]};
 const v=editLayers(s,{...empty(),positions:{group:[34,-9],target:[-12,31],other:[11,25]},scales:{group:175,target:130}},{group:{shift:7},target:{shift:13},ball:{keys:[{f:0,x:7,y:20,scale:87,opacity:55,ease:'smooth'},{f:30,x:-17,y:35,scale:112,opacity:90,ease:'linear'}]}});
 const state=(data,id,t)=>layerFrame(layerGraph(s,JSON.parse(JSON.stringify(data))),data,t).nodes.get(id);
 for(const id of ['ball','other']){
  const moved=arrangeLayers(s,v,[id],'inside','target',{frame:24});
  for(const f of [14,24,35]){
   const a=state(v,id,f),b=state(moved,id,f);
   assert.equal(a.time,b.time);assert.equal(b.parentId,'target');
   assert.ok(Math.abs(a.tr.scale-b.tr.scale)<1e-8);
   for(let k=0;k<2;k++)assert.ok(Math.abs(a.tr.pivot[k]-b.tr.pivot[k])<1e-8);
  }
 }
});

const clickScene={
 id:'Clicks',layerVersion:1,width:640,height:360,
 timing:{duration:120,events:[{id:'press',name:'点击',base:20,min:10,max:40}]},
 objects:[
  obj('sound','AgentSfx',{audio:true,related:true,link:'tap',anchor:'button',from:20,to:32,
    content:{asset:{kind:'audio',default:'tap.wav',options:[{name:'点击',path:'tap.wav'}]}}}),
  obj('panel','Group',{group:true}),
  obj('button','Button',{link:'tap',parentId:'panel',eventId:'press'}),
  obj('second','Button',{link:'tap'}),
  obj('second-sound','Audio',{audio:true,related:true,link:'tap',anchor:'second',from:50,to:60}),
  obj('music','Music',{audio:true})
 ]
};

test('a UI cue follows its button, event and parent exactly once, retaining local trim and volume',()=>{
 const v=editLayers(clickScene,{...empty(),timing:{press:4}},{
  panel:{shift:5},button:{shift:3,in:27,out:32},sound:{parentId:'panel',shift:1,opacity:50}
 });
 const g=layerGraph(clickScene,v),cue=g.nodes.get('sound');
 assert.equal(cue.anchorId,'button');
 assert.deepEqual([cue.start,cue.end,cue.cutIn,cue.cutOut],[33,45,35,40]);
 const at=(f,solo)=>layerFrame(g,v,f,solo).nodes;
 assert.equal(at(34).get('sound').visible,false);
 assert.equal(at(35).get('sound').time,22);
 assert.equal(at(35).get('sound').alpha,0.5);
 assert.equal(at(40).get('sound').visible,false);
 assert.equal(at(35,['button']).get('sound').visible,true);
 assert.equal(at(35,['button']).get('music').visible,false);
 assert.equal(at(35,['second']).get('sound').visible,false);
 assert.equal(g.nodes.get('music').start,0);
 assert.equal(g.nodes.get('second-sound').start,50);
});

test('hidden and deleted buttons mute their cues without retargeting another button sharing their link',()=>{
 for(const patch of [{button:{hidden:true}},{button:{deleted:true}},{panel:{deleted:true}}]){
  const v=editLayers(clickScene,empty(),patch),g=layerGraph(clickScene,v);
  const nodes=layerFrame(g,v,20).nodes;
  assert.equal(nodes.get('sound').visible,false);
  assert.equal(nodes.get('music').visible,true);
  assert.equal(g.nodes.get('second-sound').anchorId,'second');
 }
 const v=editLayers(clickScene,empty(),{sound:{link:null},button:{shift:20}});
 const sound=layerGraph(clickScene,v).nodes.get('sound');
 assert.equal(sound.anchorId,undefined);
 assert.equal(sound.start,20);
});

test('duplicating a cue alone leaves a playable independent copy at its effective start',()=>{
 const v=editLayers(clickScene,{...empty(),timing:{press:2}},{button:{shift:10}});
 for(const full of [true,false]){
  const copy=duplicateLayers(clickScene,v,['sound'],{full});
  const cue=layerGraph(clickScene,copy.values).nodes.get(copy.ids[0]);
  assert.equal(cue.removed,false);
  assert.equal(cue.start,32);
  assert.equal(cue.link,null);
 }
});

test('full copies bind each sound to the right instance even when copying originals and copies together',()=>{
 const first=duplicateLayers(clickScene,empty(),['button'],{full:true});
 const a=first.ids[0], v=editLayers(clickScene,first.values,{[a]:{shift:12}});
 const both=duplicateLayers(clickScene,v,['button',a],{full:true});
 const g=layerGraph(clickScene,both.values);
 const sounds=g.all.filter(n=>n.source==='sound');
 assert.equal(sounds.length,4);
 assert.deepEqual(sounds.map(n=>n.start),[20,32,20,32]);
 assert.deepEqual(sounds.map(n=>n.anchorId),['button',a,...both.ids]);
 assert.equal(g.all.filter(n=>n.audio&&n.source!=='sound').length,2);
 const deleted=editLayers(clickScene,both.values,{[a]:{deleted:true}});
 assert.deepEqual(layerGraph(clickScene,deleted).all.filter(n=>n.source==='sound'&&!n.removed).map(n=>n.anchorId),['button',...both.ids]);
 const visual=duplicateLayers(clickScene,empty(),['button']);
 assert.equal(layerGraph(clickScene,visual.values).all.filter(n=>n.source==='sound').length,1);
});

test('built-in cues require a matching visual anchor, time range and audio asset',()=>{
 for(const change of [{anchor:'missing'},{anchor:'music'},{link:'other'},{related:false},{to:20},{content:undefined}]){
  const objects=clickScene.objects.map(n=>n.id==='sound'?{...n,...change}:n);
  assert.throws(()=>layerGraph({...clickScene,objects},empty()),/音效 sound/);
 }
});

test('group copies retain nested cues, their own anchors, timing, locks and content overrides',()=>{
 const inner=groupLayers(clickScene,empty(),['panel','sound']);
 const outer=groupLayers(clickScene,inner.values,inner.ids);
 const source=editLayers(clickScene,{...outer.values,content:{sound:{asset:'custom.wav'}}},
   {panel:{shift:4},sound:{opacity:42,locked:true},[outer.ids[0]]:{shift:5,family:'vb-part-test'}});
 for(const options of [{},{subtree:true},{full:true},{detached:true},{source}]){
   const copy=duplicateLayers(clickScene,options.source?empty():source,outer.ids,options);
   const graph=layerGraph(clickScene,copy.values);
   const children=graph.all.filter(n=>graph.ancestors(n).some(p=>p.id===copy.ids[0]));
   assert.equal(children.length,4);
   const cue=children.find(n=>n.source==='sound'),visual=children.find(n=>n.source==='button');
   assert.equal(cue.anchorId,visual.id);
   assert.equal(cue.start,29);
   assert.equal(cue.opacity,42);
   assert(cue.locked&&!cue.removed);
   assert.equal(copy.values.content[cue.id].asset,'custom.wav');
   assert.equal(graph.all.filter(n=>n.source==='second-sound').length,1);
 }
});

test('a grouped cue with an external owner keeps its audible position without copying the owner',()=>{
 const grouped=groupLayers(clickScene,empty(),['sound','music']);
 const source=editLayers(clickScene,grouped.values,{button:{shift:8}});
 const copy=duplicateLayers(clickScene,source,grouped.ids,{subtree:true});
 const graph=layerGraph(clickScene,copy.values);
 const cue=graph.children.get(copy.ids[0]).find(n=>n.audio&&n.source==='sound');
 assert.equal(cue.start,28);
 assert.equal(cue.link,null);
 assert(!cue.removed);
 assert.equal(graph.all.filter(n=>n.source==='button').length,1);
});

test('随机定位按有序关键帧插值并保留首尾姿态',()=>{
  const keys=Array.from({length:500},(_,i)=>({f:i*3+2,x:i,y:-i,opacity:50,scale:100,ease:'linear'}));
  const node={id:'moving',keys,offset:0};
  for(const f of [1503,0,23,1002,5,2,1499,454,77]){
    const pose=sampleLayer(node,empty(),f);
    assert.equal(pose.x,Math.max(0,Math.min(499,(f-2)/3)));
    assert.equal(pose.y,-pose.x);
  }
});

test('中途调透明度不会重排原有位移、缩放或贝塞尔曲线的节奏',()=>{
 for(const ease of ['hold','in','out','smooth','linear',[.23,.08,.65,.92],[.95,.96,.05,.04]]){
  const keys=[{f:0,x:.2,y:20,scale:160,opacity:88,ease},{f:50,x:300.75,y:10.3,scale:50,opacity:77,ease:'linear'}];
  const values=editLayers(scene,empty(),{ball:{keys}});
  const original=layerGraph(scene,values).nodes.get('ball');
  const next=changePose(values,scene,original,17,{opacity:52.25});
  const edited=layerGraph(scene,next).nodes.get('ball');
  assert.equal(sampleLayer(edited,next,17).opacity,52.25);
  for(let f=0;f<=50;f++){
   const a=sampleLayer(original,values,f),b=sampleLayer(edited,next,f);
   for(const k of ['x','y','scale'])assert(Math.abs(a[k]-b[k])<.00001,ease+' '+k+' frame '+f);
  }
  assert.deepEqual(original.keys,keys);
 }
});

test('父组放大时，手动拖动与精修指令都能移动一个画面像素，保存后仍精确',()=>{
  const base={...empty(),scales:{group:400}};
  const graph=layerGraph(scene,base),ball=graph.nodes.get('ball');
  const check=values=>{
    const saved=JSON.parse(JSON.stringify(values));
    assert.deepEqual(validateRefinement(saved).positions.ball,[.25,0]);
    for(const f of [0,15,59]){
      assert.deepEqual(get(saved,f).get('ball').tr.pivot,[101,100]);
      assert.deepEqual(get(saved,f).get('other').tr.pivot,[100,100]);
    }
  };
  check(changePose(base,scene,ball,15,{x:.25,y:0}));
  check(applyRefineOperations(base,[{op:'move',id:'ball',value:[1,0]}],
    {scene,objects:graph.all,events:[],positionVersion:2,frame:15}).values);
});

test('清单轨道和精修轨道的副本均保留偏移量，复制后独立可调',()=>{
  const keys=[0,15,59].map(f=>({f,x:f+.25,y:f/2,scale:100,opacity:90,ease:'smooth'}));
  for(const fromManifest of [true,false]){
    const s={...scene,objects:[obj('point','Disc',fromManifest?{keys}:{})]};
    const base=fromManifest?empty():editLayers(s,empty(),{point:{keys}});
    const {values,ids:[id]}=duplicateLayers(s,base,['point']);
    const graph=layerGraph(s,values);
    assert.deepEqual(graph.nodes.get(id).keys,keys.map(k=>({...k,x:k.x+24,y:k.y+24})));
    if(fromManifest){
      const revised={...s,objects:[{...s.objects[0],keys:keys.map(k=>({...k,y:k.y+10}))}]};
      const shifted=layerGraph(revised,JSON.parse(JSON.stringify(values))).nodes.get(id);
      assert.equal(shifted.keys[1].y,keys[1].y+34);
      assert.equal(layerData(s,values).edits[id].keys,undefined);
    }
    const next=changePose(values,s,graph.nodes.get(id),15,{opacity:10});
    assert.deepEqual(layerGraph(s,next).nodes.get('point').keys,keys);
  }
});

test('固定种子逐帧核对四个姿态通道，修改任一通道不得重写另外三个',()=>{
  let seed=173;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  const channels=['x','y','opacity','scale'];
  for(let i=0;i<256;i++){
    const ease=Array.from({length:4},random);
    const end=12+Math.floor(random()*45),at=1+Math.floor(random()*(end-1)),field=channels[i%4];
    const keys=[{f:0,x:-27.125,y:.3,opacity:88.5,scale:190.75,ease},
      {f:end,x:273.375,y:100,opacity:50.25,scale:35.5,ease:'linear'}];
    const initial=editLayers(scene,empty(),{ball:{keys}});
    const node=layerGraph(scene,initial).nodes.get('ball');
    const edited=JSON.parse(JSON.stringify(changePose(initial,scene,node,at,{[field]:42.125})));
    const result=layerGraph(scene,edited).nodes.get('ball');
    const label='seed 173 / case '+i+' / '+field+' / frame '+at;
    assert(Math.abs(sampleLayer(result,edited,at)[field]-42.125)<1e-6,label);
    for(let f=0;f<=end;f++){
      const before=sampleLayer(node,initial,f),after=sampleLayer(result,edited,f);
      for(const k of channels)if(k!==field)assert(Math.abs(before[k]-after[k])<1e-6,label+' / '+k+' @ '+f);
    }
  }
});
