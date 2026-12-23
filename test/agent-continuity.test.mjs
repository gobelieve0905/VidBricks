import {test} from 'node:test';
import assert from 'node:assert/strict';
import {turnUsage,combineUsage} from '../src/native-usage.mjs';
import {modelUsage} from '../src/model-usage.mjs';
import {reviewCoverage} from '../runtime/review-scope.mjs';
import {visualKey} from '../runtime/agent-review.mjs';
import {outputRevision} from '../runtime/control-audit.mjs';
import {deliveryIssue,assertDelivery} from '../src/design-review.mjs';
import {frameIssue} from '../runtime/creation-diagnostics.mjs';
import {propertyChanges} from '../runtime/src/manual-edits.mjs';
import {layerGraph,editLayers,editMembers,translateSelection,setEditGroup,shiftSelection,duplicateLayers,scaleWholeTrack,sampleLayer,validateLayers} from '../src/layers.mjs';

const row=(id,from,to,extra)=>({id,name:id,component:'Shape',pivot:[90,40],from,to,scalable:true,...extra});
const pose=(f,x)=>({x,y:2,scale:100,f,opacity:80,ease:'linear'});
for(const [topic,cut] of [['Product',21],['Subtitle',10]]){
  test(topic+' · 跨段移动保持轨道、遮挡和单层编辑，重开保留关联，撤销与副本独立',()=>{
    const scene={id:topic,layerEntry:'src/Stage.tsx',width:300,height:160,fps:24,duration:60,layerVersion:1,animationVersion:1,objects:[
      row('a',0,cut,{keys:[pose(0,0),pose(cut-1,3)]}),row('middle',0,60),row('b',cut,60)]};
    const doc=values=>({manifest:{runtimeVersion:1,entry:'src/index.tsx',compositions:[scene]},values});
    const base={positions:{}};
    const linked=setEditGroup(scene,base,['a','b'],true);
    validateLayers(linked.layers);
    const graph=layerGraph(scene,JSON.parse(JSON.stringify(linked))),ids=editMembers(graph,'a');
    assert.deepEqual(ids,['b','a']);
    assert.deepEqual(editMembers(layerGraph(scene,base),'a'),['a']);
    assert.equal(propertyChanges(doc(base),doc(linked),topic).filter(x=>x.path[0]==='editGroup').length,2);
    const moved=translateSelection(scene,linked,graph,ids,1,8,-5);
    const after=layerGraph(scene,moved);
    assert.deepEqual(after.nodes.get('a').keys.map(k=>[k.x,k.y]),[[8,-3],[11,-3]]);
    assert.deepEqual(moved.positions.b,[8,-5]);
    assert.equal(moved.positions.middle,undefined);
    const shifted=layerGraph(scene,shiftSelection(scene,moved,ids,2));
    assert.equal(shifted.nodes.get('a').start,2);
    assert.equal(shifted.nodes.get('b').start,cut+2);
    const copy=duplicateLayers(scene,moved,ids);
    const copied=layerGraph(scene,copy.values);
    assert.deepEqual(new Set(editMembers(copied,copy.ids[0])),new Set(copy.ids));
    const one=setEditGroup(scene,moved,['b'],false);
    assert.deepEqual(editMembers(layerGraph(scene,one),'a'),['a']);
    const locked=editLayers(scene,moved,{b:{locked:true}});
    assert.throws(()=>translateSelection(scene,locked,layerGraph(scene,locked),ids,2,3,1),/解锁/);
    assert.throws(()=>setEditGroup(scene,locked,ids,false));
    assert.deepEqual(graph.nodes.get('a').keys.map(k=>k.x),[0,3]);
    for(const n of [graph.nodes.get('a'),graph.nodes.get('b')]){
      const tiny=scaleWholeTrack(linked,scene,n,n.from,0.3);
      assert.equal(sampleLayer(layerGraph(scene,tiny).nodes.get(n.id),tiny,n.from).scale,0.3);
      const zero=scaleWholeTrack(linked,scene,n,n.from,0);
      const restored=scaleWholeTrack(zero,scene,layerGraph(scene,zero).nodes.get(n.id),n.from,25);
      assert.equal(sampleLayer(layerGraph(scene,restored).nodes.get(n.id),restored,n.from).scale,25);
    }
  });
  test(topic+' · 中段缺失、未返回的帧和未判断项目不计入复核',()=>{
    const scene={duration:cut};
    const partial=reviewCoverage({scene,frames:[0,cut-1],observed:[1],verdict:{evidence:{
      motion:{frames:[0,1,5,cut-1],pass:true},art:{frames:[0],pass:null}}}});
    assert.deepEqual(partial.longestGap,{from:2,to:cut-1});
    assert.deepEqual(partial.categories.motion.unavailable,[5]);
    assert.equal(partial.scope,'sampled');
    const compact=reviewCoverage({scene,frames:[1],sheets:[],verdict:{evidence:{art:{frames:[1],pass:true}}}});
    assert.equal(compact.scope,'no-review');
    const frames=Array.from({length:cut},(_,i)=>i);
    const full=reviewCoverage({scene,frames,verdict:{outcomes:[{frames,pass:true}]}});
    assert.equal(full.scope,'all-frames-reported');
    assert.equal(full.fullAcceptance,'unverified');
    assert.equal(reviewCoverage({scene,frames}).scope,'no-review');
  });
}
test('声音随锚点只移动一次，可解除后独立调整',()=>{
  const scene={id:'Action',layerVersion:1,animationVersion:1,duration:80,objects:[
    row('marker',0,60,{link:'impact'}),row('cue',10,15,{component:'AgentSfx',anchor:'marker',link:'impact',related:true,audio:true,
      content:{asset:{kind:'audio',default:'sound.wav',options:[{path:'sound.wav',name:'sound'}]}}})]};
  const moved=shiftSelection(scene,{},['marker','cue'],3);
  assert.equal(layerGraph(scene,moved).nodes.get('cue').start,13);
  const detached=editLayers(scene,moved,{cue:{link:null,shift:3}});
  assert.equal(layerGraph(scene,shiftSelection(scene,detached,['marker'],4)).nodes.get('cue').start,13);
});
test('音量单改只复用画面，换源、画面或自绘数据使缓存失效',()=>{
  for(const id of ['Speech','Showcase']){
    const scene={id,objects:[{audio:true,component:'Music',opacity:5},{component:'Title',opacity:50}]};
    const snapshot={job:{scene,manifest:{compositions:[scene]},values:{}},assets:new Map(),script:'code'};
    const output=outputRevision(snapshot),pixels=visualKey(snapshot);
    scene.objects[0].opacity=8;
    assert.notEqual(outputRevision(snapshot),output);
    assert.equal(visualKey(snapshot),pixels);
    scene.objects[1].opacity=40;
    assert.notEqual(visualKey(snapshot),pixels);
    scene.objects[1].opacity=50;
    snapshot.assets.set('image',['png',Buffer.from('changed')]);
    assert.notEqual(visualKey(snapshot),pixels);
    snapshot.job.manifest.art=true;
    assert.equal(visualKey(snapshot),outputRevision(snapshot));
  }
});
test('完整但未复核的候选可手动接手，自动交付和设计确认保持约束',()=>{
  const task={delivery:{revision:'rev',issue:'未复核'}};
  assert.equal(deliveryIssue(task,null,'rev',{manual:true}),undefined);
  assert.throws(()=>assertDelivery(task,null,'rev'),/未复核/);
  assert.ok(deliveryIssue(task,{deferred:'缺文件'},'rev',{manual:true}));
  assert.ok(deliveryIssue({...task,requireDesignApproval:true},null,'rev',{manual:true}));
});
test('诊断包含对象、路径、实际值、单位及范围，不将小值改为百分制的百倍',()=>{
  for(const scale of [0,0.001,1,400])assert.equal(frameIssue('a',[{f:0,scale}],0,0,2),undefined);
  const err=frameIssue('b',[{f:1,scale:-1}],0,0,2);
  assert.deepEqual([err.object,err.field,err.actual,err.allowed,err.unit],['b','keys[0].scale',-1,[0,400],'%']);
  assert.deepEqual(frameIssue('c',[{f:3}],0,1,3).allowed,[1,2]);
});
test('会话历史不重复累计，区分末次、缓存、重发、工具和等待时间',()=>{
  const tally=turnUsage(true),last={totalTokens:30,cachedInputTokens:12,inputTokens:22,outputTokens:8};
  const total={totalTokens:330,cachedInputTokens:112,inputTokens:222,outputTokens:108};
  tally({total,last});tally({total,last});
  const usage=tally({total:{...total,totalTokens:370,inputTokens:252,outputTokens:118},last:{totalTokens:40}});
  assert.equal(usage.totalTokens,70);assert.equal(usage.last.totalTokens,40);
  assert.equal(usage.cachedInputTokens,12);assert.equal(usage.updates,2);
  assert.equal(combineUsage(usage,turnUsage()({last})).totalTokens,100);
  const meter=modelUsage();
  meter.observe({phase:'nativeUsage',usage,permissionMs:2,nativeTurnMs:200});
  meter.observe({phase:'taskTransport',queueMs:1,packageMs:6});
  meter.observe({phase:'toolFinished',timings:{visualMs:15},images:3,elapsedMs:60});
  const m=meter.snapshot();
  assert.deepEqual([m.calls,m.input,m.cacheRead,m.output,m.tools,m.images],[2,52,12,18,1,3]);
  assert.equal(m.timings.visualMs,15);assert.equal(m.timings.modelMs,null);
});
