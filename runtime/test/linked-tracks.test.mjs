import {rangeValues} from '../src/guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {compileScene} from '../agent-scene.mjs';
import {creationImpact} from '../src/creation-impact.mjs';
import {example,settings,prompt,revisionCase} from './creation-case.mjs';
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

for(const variant of ['size','mixed','four'])test('P2-A 保护机制 · '+variant,()=>{
  const doc=document(compile(revisionCase()));
  if(variant==='size')doc.values=editLayers(first(doc),{}, {sky:{locked:true}});
  const copy=structuredClone(doc),candidate=compile(revisionCase(variant));
  const prompt=variant==='four'?'这次让四个飞进去':'只放大第 23 个球';
  const next=mergeTracks(doc,'A',candidate,{prompt});
  assert.deepEqual(doc,copy);
  const final=first(next);
  assert.deepEqual(row(final,'sky'),row(first(doc),'sky'));
  assert.deepEqual(row(final,'bgm'),row(first(doc),'bgm'));
  if(variant==='four'){
    assert.equal(final.timing.events[0].sources.length,4);
    assert(layerFrame(layerGraph(final,next.values),next.values,61).nodes.get('gel-13').visible);
    for(const id of ['spark','sound','merged'])assert.equal(row(final,id).from,60);
  }else{
    assert.deepEqual(row(final,'gel-23'),{...row(first(doc),'gel-23'),size:[52,52]});
    assert.deepEqual(next.values,doc.values);
  }
});
test('P2-A 只改尺寸不能夹带背景变色，即使依赖完全相同',()=>{
  const doc=document(compile(revisionCase())),candidate=compile(revisionCase('size'));
  row(candidate,'sky').props.tint='#ff0000';
  const next=mergeTracks(doc,'A',candidate,{prompt:'放大第23个球'});
  assert.equal(row(first(next),'sky').props.tint,'#162346');
});
test('P2-A 只读差异区分夹带、三方冲突和父组真实影响路径',()=>{
  const doc=document(compile(revisionCase())),before=structuredClone(doc),p=compile(revisionCase('mixed'));
  const ask={prompt:'放大第 23 个球'};
  const report=creationImpact(doc,'A',p,ask);
  assert.deepEqual(report.entries.filter(e=>e.kind==='direct').map(e=>e.path),[['size']]);
  assert(report.entries.some(e=>e.id==='bgm'&&e.kind==='outside'&&e.path[0]==='delete'));
  assert(report.entries.some(e=>e.id==='sky'&&e.kind==='outside'&&e.path.join('.')==='props.tint'));
  const current=structuredClone(doc);row(first(current),'gel-23').size=[45,45];
  assert(creationImpact(doc,'A',p,ask,current).entries.some(e=>e.kind==='conflict'));
  assert.deepEqual(doc,before);
  const group=compile(revisionCase());
  row(group,'float').keys=[{f:0,x:30,y:0,scale:100,opacity:100,ease:'linear'}];
  doc.values=editLayers(first(doc),{},{'gel-23':{locked:true}});
  const indirect=creationImpact(doc,'A',group,{prompt:'调整 float 关键帧'}).entries;
  const hit=indirect.find(e=>e.id==='gel-23');
  assert.deepEqual(hit.via,['float','gel-23']);
  assert.equal(hit.kind,'conflict');
  assert.deepEqual([hit.from,hit.to],[0,90]);
  assert(hit.fields.includes('tr'));
});

test('P2-A 非关联工程保留锁、同组手改与独立轨道，直接和间接冲突均拒绝',()=>{
  const doc=document(compile(revisionCase())),candidate=compile(revisionCase('mixed'));
  const request={prompt:'放大第 23 个球'};
  doc.values=editLayers(first(doc),{content:{'gel-23':{asset:'gel-2.svg'}}},{sky:{locked:true},'gel-24':{effects:[{id:'shared'}]}});
  const baked=plan(doc,'object',{ids:['gel-24']}).next;
  const merged=mergeTracks(baked,'A',candidate,request);
  assert.deepEqual(merged.values,baked.values);
  assert.deepEqual(first(merged).trackState,first(baked).trackState);
  delete first(doc).trackIds;delete candidate.trackIds;
  const plain=mergeTracks(doc,'A',candidate,request);
  assert.deepEqual(row(first(plain),'gel-23').size,[52,52]);
  assert.deepEqual(plain.values,doc.values);
  doc.values=editLayers(first(doc),doc.values,{'gel-23':{locked:true}});
  assert.throws(()=>mergeTracks(doc,'A',candidate,request),/gel-23.*第 0 帧.*锁定/);
  row(candidate,'float').keys=[{f:0,x:10,y:0,scale:100,opacity:100,ease:'linear'}];
  assert.throws(()=>mergeTracks(doc,'A',candidate,{prompt:'移动 float 的关键帧'}),/float → gel-23.*第 0 帧.*锁定/);
  row(candidate,'gel-23').component='Title';
  assert.throws(()=>mergeTracks(doc,'A',candidate,request),/含义变化/);
});
test('P2-A 单次来源可增可减，调速后保留时钟，丢失第五个对象、错绑及永久改动不放行',()=>{
  const base=document(compile(revisionCase())),candidate=compile(revisionCase('four'));
  const speed=plan(base,'speed',{speed:1.25}).next;
  const change={prompt:'这次让四个飞进去'};
  const four=mergeTracks(speed,'A',candidate,change);
  assert.equal(first(four).timing.events[0].base,48);
  assert.equal(row(first(four),'sound').from,48);
  assert.equal(row(first(four),'gel-13').to,90);
  const five=mergeTracks(four,'A',compile(revisionCase()),{prompt:'这次让五个飞进去'});
  assert.equal(first(five).timing.events[0].sources.length,5);
  assert.equal(row(first(five),'gel-13').to,48);
  assert.throws(()=>mergeTracks(base,'A',candidate,{prompt:'以后每次四个都融合'}),/永久规则/);
  for(const bad of [
    p=>row(p,'gel-13').to=60,p=>p.timing.events[0].targets=['sound'],p=>p.timing.events[0].sources.pop(),
    p=>p.objects=p.objects.filter(n=>n.id!=='gel-13')
  ]){
    const copy=structuredClone(candidate);bad(copy);
    assert.throws(()=>mergeTracks(base,'A',copy,change),/第 60 帧/);
  }
  base.values=editLayers(first(base),{}, {'gel-13':{locked:true}});
  assert.throws(()=>mergeTracks(base,'A',candidate,change),/gel-13.*锁定/);
});
test('P2-A 共享定义、跨合成调用者、排序、改组和新增只报告，不传播修改',()=>{
  const base=document(compile(revisionCase()));
  const other={...first(base),id:'other',objects:[{...row(first(base),'sky'),id:'elsewhere',effects:[{id:'vb-shared'}]}],timing:{duration:90,events:[]}};
  delete other.trackIds;
  base.manifest.compositions.push(other);
  const proposal=compile(revisionCase('size'));
  proposal.effectDefinitions=[{id:'shared'}];
  row(proposal,'gel-24').parentId=undefined;
  proposal.objects.reverse();
  proposal.objects.push({...row(proposal,'sky'),id:'extra'});
  const request={prompt:'放大第 23 个球'};
  const {entries,shared}=creationImpact(base,'A',proposal,request);
  for(const key of ['parentId','order','add','effectDefinitions'])assert(entries.some(e=>e.path[0]===key&&e.kind==='outside'));
  assert(shared.some(e=>e.id==='elsewhere'&&e.composition==='other'));
  const result=mergeTracks(base,'A',proposal,request);
  assert.deepEqual(result.manifest.compositions[1],other);
  assert.equal(row(first(result),'gel-24').parentId,'float');
  assert(!row(first(result),'extra'));
});

const local=(doc,prompt,change)=>{
  const s=structuredClone(first(doc));
  change(s);
  return mergeTracks(doc,'A',s,{prompt});
};
const remove=(s,id)=>{s.objects=s.objects.filter(n=>n.id!==id);};
test('P2-A 局部增删、重组按指定 ID，保护锁、引用和事件',()=>{
  const doc=document();
  doc.values=editLayers(first(doc),{}, {sky:{locked:true}});
  const created=local(doc,'新增图层 badge',s=>s.objects.push({...row(s,'sky'),id:'badge'},{...row(s,'sky'),id:'extra'}));
  assert(!row(first(created),'extra'));
  const moved=local(created,'把 badge 移入 float 组',s=>row(s,'badge').parentId='float');
  assert.equal(nodes(moved).get('badge').parentId,'float');
  const deleted=local(moved,'删除对象 badge',s=>remove(s,'badge'));
  assert.deepEqual(first(deleted).objects,first(doc).objects);
  assert(!nodes(deleted).has('badge'));
  for(const [id,reason] of [['sky',/锁定/],['sound',/fusion/],['float',/引用/],['gel-1',/fusion/]])
    assert.throws(()=>local(doc,'删除 '+id,s=>remove(s,id)),reason);
  assert(nodes(doc).get('sky').disabled);
});
test('P2-A 只覆盖指定帧和通道，烘焙、独立轨道及副本不受外溢影响',()=>{
  const doc=document();
  doc.values=editLayers(first(doc),{}, {copy23:{source:'gel-23'},'gel-23':{keys:row(first(doc),'gel-23').keys.map(k=>({...k,y:25}))}});
  for(const action of ['object','property']){
    const baked=plan(doc,action,{field:'x'}).next;
    const next=local(baked,'第 10 到 19 帧改 gel-23 的 X轴关键帧',s=>row(s,'gel-23').keys.forEach(k=>{k.x=50;k.y=70;}));
    assert.deepEqual(first(next).trackState,first(baked).trackState);
    for(let f=0;f<90;f++){
      const v=rangeValues(first(next),next.values,f),view={...next,values:v};
      assert.equal(sample(view,f).x,f>=10&&f<20?50:sample(baked,f).x);
      assert.equal(sample(view,f).y,25);
      assert.deepEqual(sample(view,f,'copy23'),sample(baked,f,'copy23'));
    }
  }
  const sized=local(doc,'放大 gel-23',s=>row(s,'gel-23').size=[60,60]);
  assert.deepEqual(nodes(sized).get('gel-23').size,[60,60]);
  assert.deepEqual(nodes(sized).get('copy23').size,[36,36]);
  assert.throws(()=>local(sized,'放大 gel-23',s=>row(s,'gel-23').size=[50,50]),/尺寸与要求不符/);
  const reset=local(sized,'缩小 gel-23',s=>row(s,'gel-23').size=[36,36]);
  assert.deepEqual(nodes(reset).get('gel-23').size,[36,36]);
  assert.throws(()=>local(doc,'第 99 帧放大 gel-23',()=>{}),/越界/);
});
test('P2-A 复制、拆分、合并记录来源并迁移同义精修，拒绝混合不同手调',()=>{
  const doc=plan(document(),'property',{field:'x'}).next;
  doc.values.content={'gel-23':{asset:'gel-2.svg'}};
  const create=(s,id)=>s.objects.push({...row(s,'gel-23'),id});
  const copy=local(doc,'复制 gel-23 为 twin',s=>create(s,'twin'));
  assert.deepEqual(first(copy).lineage.twin.sources,['gel-23']);
  assert.deepEqual(first(copy).trackState.masks.twin,first(doc).trackState.masks['gel-23']);
  const split=local(doc,'拆分 gel-23 为 left、right',s=>{create(s,'left');create(s,'right');remove(s,'gel-23');});
  assert.deepEqual(split.values.content.left,doc.values.content['gel-23']);
  const join=()=>local(split,'合并 left、right 为 both',s=>{
    s.objects.push({...row(s,'left'),id:'both'});remove(s,'left');remove(s,'right');
  });
  const joined=join();
  assert.deepEqual(first(joined).lineage.both.sources,['left','right']);
  assert.deepEqual(joined.values.content,{both:{asset:'gel-2.svg'}});
  split.values.content.left.asset='gel-1.svg';
  assert.throws(join,/精修/);
});
test('P2-A 直接点名手工副本时只覆盖实例',()=>{
  const doc=document();
  doc.values=editLayers(first(doc),{}, {twin:{source:'gel-23',name:'独立副本'},'gel-23':{locked:true}});
  const next=local(doc,'放大 twin',s=>s.objects.push({...row(s,'gel-23'),id:'twin',name:'独立副本',size:[56,56]}));
  assert.deepEqual(nodes(next).get('twin').size,[56,56]);
  assert.deepEqual(nodes(next).get('gel-23').size,[36,36]);
  assert.deepEqual(first(next),first(doc));
});
