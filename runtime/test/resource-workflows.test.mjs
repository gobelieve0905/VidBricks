import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync,writeFileSync,mkdtempSync,cpSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {compileScene} from '../agent-scene.mjs';
import {resourceQuery} from '../../src/resource-query.mjs';
import {videoGuide} from '../../src/video-guide.mjs';
import {creationPrompt} from '../creation-context.mjs';
import {layerGraph,editLayers} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
import {createPart,detachParts,partKey,sharedFields,applyShared,importPart} from '../src/editor/custom-parts.mjs';
import {copyInstances} from '../src/editor/library-model.mjs';
import {peaks,sequences} from '../src/editor/media-inspect.mjs';
import {assistant} from '../assistant.mjs';
import {capturePart,installBundle,exportBundle} from '../resource-store.mjs';
import {unpack} from '../src/resource-package.mjs';

const directory=fileURLToPath(new URL('../../starter/',import.meta.url));
const load=name=>JSON.parse(readFileSync(directory+'vidbricks-'+name+'.json'));
const manifest=load('project'),base=load('refine'),scene=manifest.compositions[0];
const project=t=>{
  const root=mkdtempSync(join(tmpdir(),'vb-portable-anchor-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  cpSync(directory,root,{recursive:true,filter:source=>basename(source)!=='.vidbricks'});
  return root;
};

test('named component copies share editable child slots, and detached subtrees keep independent values',()=>{
  const a=createPart(scene,base,['scene:title','scene:artwork'],'图文');
  const b=copyInstances(scene,a.values,[a.id]);
  const graph=layerGraph(scene,b.values);
  const instances=[a.id,b.ids[0]].map(id=>graph.nodes.get(id));
  assert.equal(partKey(instances[0]),partKey(instances[1]));
  const bound={graph,describe:id=>({controls:graph.nodes.get(id).component==='Title'?[{key:'text',slot:'content',type:'text'}]:[]})};
  const field=sharedFields(bound,instances).find(f=>f.key==='text');
  const synced=applyShared(scene,b.values,field,'共享');
  for(const n of field.targets)assert.equal(contentValue(synced,n,'text'),'共享');
  const separated=detachParts(scene,synced,[b.ids[0]]);
  const nodes=layerGraph(scene,separated).nodes;
  assert.notEqual(partKey(nodes.get(a.id)),partKey(nodes.get(b.ids[0])));
  assert.notEqual(...field.targets.map(n=>nodes.get(n.id).family));
  const one=applyShared(scene,separated,{...field,targets:[field.targets[0]]},'新标题');
  assert.equal(contentValue(one,field.targets[1],'text'),'共享');
  assert.throws(()=>detachParts(scene,editLayers(scene,synced,{[a.id]:{locked:true}}),[a.id]));
});

test('共享子项按字段跳过锁与保护，旧目标不能覆盖新锁',()=>{
  const a=createPart(scene,base,['scene:title','scene:artwork'],'图册');
  const b=copyInstances(scene,a.values,[a.id]);
  const copy=b.ids[0];
  const locked=editLayers(scene,b.values,{'scene:title':{locked:true},'scene:artwork':{protect:['style']}});
  const graph=layerGraph(scene,locked);
  const bound={graph,describe:id=>({controls:graph.nodes.get(id).component==='Title'?[{key:'text',slot:'content',type:'text'}]:[]})};
  const fields=sharedFields(bound,[graph.nodes.get(a.id),graph.nodes.get(copy)]);
  const text=fields.find(f=>f.key==='text');
  assert.deepEqual(text.owners,[copy]);
  assert.ok(fields.every(f=>!f.owners.includes(a.id)));
  const next=applyShared(scene,locked,text,'书店精选');
  assert.equal(contentValue(next,text.targets[0],'text'),'书店精选');
  assert.equal(contentValue(next,graph.nodes.get('scene:title'),'text'),graph.nodes.get('scene:title').content.text);
  assert.throws(()=>applyShared(scene,editLayers(scene,next,{[copy]:{locked:true}}),text,'覆盖'),/锁定/);
  assert.equal(contentValue(next,text.targets[0],'text'),'书店精选');
});

test('portable components remap media files and identifiers and keep a new independent family',()=>{
  const a=createPart(scene,base,['scene:title','scene:artwork'],'图文');
  const part=capturePart(scene,{manifest,values:a.values},a.id);
  assert.deepEqual(part.assets,['artwork/sunrise.svg']);
  const file={kind:'image',name:'新文件',path:'Media/new.svg'};
  const {doc,root}=importPart({manifest,values:base},scene,5,{part,files:[file],name:'组件'});
  const graph=layerGraph(doc.manifest.compositions[0],doc.values);
  assert.equal(graph.nodes.get(root).cutIn,5);
  const members=graph.all.filter(n=>n.parentId===root);
  assert.equal(members.length,2);
  assert.equal(members.find(n=>n.component==='Artwork').content.asset.default,file.path);
  assert.throws(()=>capturePart(scene,{manifest:{...manifest,components:[{name:'Title'}]},values:a.values},a.id));
});

test('portable components preserve external anchor dependencies as explicit rebindable slots',()=>{
  const sceneWithAnchor=structuredClone(scene);
  sceneWithAnchor.objects.find(n=>n.id==='scene:artwork').link='cue-event';
  sceneWithAnchor.objects.push({id:'scene:cue',name:'按键音',component:'AgentSfx',family:'AgentSfx',audio:true,
    related:true,anchor:'scene:artwork',link:'cue-event',from:0,to:30,pivot:[0,0],content:{asset:{kind:'audio',default:'click.wav',options:[]}}});
  const created=createPart(sceneWithAnchor,base,['scene:cue'],'锚点声音');
  const part=capturePart(sceneWithAnchor,{manifest,values:created.values},created.id);
  assert.deepEqual(part.bindings,[{slot:'anchor-1',kind:'anchor',name:'展览图案',requiresLink:true}]);
  assert.equal(part.layers.find(row=>row.layer.id==='scene:cue').layer.anchorSlot,'anchor-1');
  assert.equal(Object.hasOwn(part.layers.find(row=>row.layer.id==='scene:cue').layer,'anchor'),false);
  const files=[{kind:'audio',path:'Audio/click.wav',name:'click.wav'}];
  const destination=structuredClone(scene);
  destination.objects.find(n=>n.id==='scene:artwork').link='existing-link';
  const targetManifest={...manifest,compositions:manifest.compositions.map(row=>row.id===destination.id?destination:row)};
  assert.throws(()=>importPart({manifest:targetManifest,values:base},destination,0,{part,files,name:'导入'}),/明确绑定或保留/);
  assert.throws(()=>importPart({manifest,values:base},scene,0,{part,files,name:'导入',bindings:{'anchor-1':'scene:artwork'}}),/没有可复用的关联轨道/);
  const bound=importPart({manifest:targetManifest,values:base},destination,0,{part,files,name:'导入',bindings:{'anchor-1':'scene:artwork'}});
  const graph=layerGraph(bound.doc.manifest.compositions.find(row=>row.id===scene.id),bound.doc.values);
  const inserted=graph.all.find(n=>n.parentId===bound.root);
  assert.equal(inserted.anchorId,'scene:artwork');
  assert.equal(inserted.link,'existing-link');
  const bindAt=(shift,frame)=>importPart({manifest:targetManifest,values:editLayers(destination,base,{'scene:artwork':{shift}})},destination,frame,
    {part,files,name:'同步',bindings:{'anchor-1':'scene:artwork'}});
  assert.throws(()=>bindAt(50,0),/重叠时段/);
  const aligned=bindAt(10,18);
  const live=aligned.doc.manifest.compositions[0];
  const at=shift=>layerGraph(live,editLayers(live,aligned.doc.values,{'scene:artwork':{shift}})).all.find(n=>n.parentId===aligned.root).cutIn;
  assert.equal(at(10),18);
  assert.equal(at(15),23);
  const independent=importPart({manifest,values:base},scene,0,{part,files,name:'独立导入',bindings:{'anchor-1':null}});
  const loose=layerGraph(independent.doc.manifest.compositions[0],independent.doc.values).all.find(n=>n.parentId===independent.root);
  assert.equal(loose.anchorId,undefined);
  assert.equal(loose.anchorSlot,'anchor-1');
  const roundtrip=capturePart(independent.doc.manifest.compositions[0],independent.doc,independent.root);
  assert.deepEqual(roundtrip.bindings,part.bindings);
  assert.throws(()=>importPart({manifest,values:base},scene,0,{part:roundtrip,files,name:'重绑',bindings:{'anchor-1':'scene:artwork'}}),/关联轨道/);
  for(const corrupt of [p=>p.bindings.push({...p.bindings[0]}),p=>p.bindings[0].requiresLink=false,
    p=>p.bindings[0].name='改名',p=>p.layers.find(t=>t.layer.anchorSlot).layer.anchor='scene:artwork']){
    const bad=structuredClone(part);corrupt(bad);
    assert.throws(()=>importPart({manifest,values:base},scene,0,{part:bad,files,name:'损坏',bindings:{'anchor-1':null}}),/依赖|锚点/);
  }
});

test('播客音乐段落：Agent 与手工插入复用相同槽，后声明的画面可绑定，独立时保留同步方式',async()=>{
  const track={id:'theme',name:'片头配乐',component:'Music',audio:true,from:0,to:60,pivot:[0,0],link:'music',
    anchor:'cover',related:true,sync:'start',props:{loop:true},content:{asset:{kind:'audio',default:'intro.wav',options:[{name:'主题',path:'intro.wav'}]}}};
  const show={id:'Podcast',animationVersion:1,duration:90,fps:30,width:800,height:600,objects:[
    {id:'cover',name:'本期封面',component:'Shape',link:'music',from:0,to:90,pivot:[300,300]},track]};
  const group=createPart(show,{},['theme'],'配乐');
  const part=capturePart(show,{manifest:{compositions:[show]},values:group.values},group.id);
  const portable=[{name:'主题曲',hash:'intro',part}],files=[{kind:'audio',path:'intro.wav',name:'主题'}];
  const [facts]=(await resourceQuery(directory,{resources:{version:1,portable}},{kind:'component',query:'主题曲'})).items;
  assert.deepEqual(facts.anchors,[{slot:'anchor-1',name:'本期封面',requiresLink:true}]);
  const config={id:'Book',settings:{width:640,height:360,fps:24,seconds:3},brief:'读书',files};
  assert.match(videoGuide('resources'),/anchorBindings/);
  const prompt=creationPrompt({...config,author:true,intent:{user:{prohibited:[]}}},{},[facts],[]);
  assert.match(prompt,/anchorBindings/);
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).projectResources[0].anchors,facts.anchors);
  const build=anchorBindings=>compileScene({objects:[{id:'opening',resourceId:'intro',anchorBindings},
    {id:'headline',kind:'text',text:'本周书单',link:'books'}]},config,portable).scene;
  assert.throws(()=>build(),/明确绑定/);
  assert.throws(()=>build({'anchor-1':'missing'}),/失效/);
  const linked=build({'anchor-1':'headline'});
  const agent=layerGraph(linked,{}).all.find(n=>n.audio);
  assert.equal(agent.anchorId,'headline');assert.equal(agent.link,'books');
  const separate=build({'anchor-1':null});
  const loose=layerGraph(separate,{}).all.find(n=>n.audio);
  assert.equal(loose.anchorId,undefined);assert.equal(loose.sync,'start');assert.equal(loose.to,48);
  const doc={manifest:{compositions:[separate]},values:{}};
  const manual=importPart(doc,separate,0,{part,files,name:'声音',bindings:{'anchor-1':'headline'}});
  const result=layerGraph(manual.doc.manifest.compositions[0],{}).all.find(n=>n.parentId===manual.root);
  assert.equal(result.anchorId,agent.anchorId);assert.equal(result.link,agent.link);
  const second=importPart(doc,separate,0,{part,files,name:'独立声音',bindings:{'anchor-1':null}});
  assert.equal(new Set(second.doc.manifest.compositions[0].objects.filter(n=>n.audio).map(n=>n.anchorSlot)).size,2);
});

test('portable component package round-trips an explicit external anchor slot across projects',async t=>{
  const source=project(t),target=project(t);
  const linked=structuredClone(scene);
  linked.objects.find(n=>n.id==='scene:artwork').link='source-link';
  linked.objects.push({id:'scene:cue',name:'提示音',component:'AgentSfx',family:'AgentSfx',audio:true,
    related:true,anchor:'scene:artwork',link:'source-link',from:0,to:30,pivot:[0,0],content:{asset:{kind:'audio',default:'click.wav',options:[]}}});
  const grouped=createPart(linked,base,['scene:cue'],'提示音组');
  const part=capturePart(linked,{manifest,values:grouped.values},grouped.id);
  writeFileSync(join(source,manifest.publicDir??'public','click.wav'),'offline audio fixture');
  const file=exportBundle(source,manifest,[{name:'提示音组',part}]);
  const data=unpack(readFileSync(file.location));
  const imported=await installBundle(target,manifest,data);
  const destination=structuredClone(scene);
  destination.objects.find(n=>n.id==='scene:artwork').link='target-link';
  const targetManifest={...manifest,compositions:manifest.compositions.map(row=>row.id===destination.id?destination:row)};
  const result=importPart({manifest:targetManifest,values:base},destination,12,{...imported.items[0],files:imported.files,
    bindings:{'anchor-1':'scene:artwork'}});
  const graph=layerGraph(result.doc.manifest.compositions.find(row=>row.id===scene.id),result.doc.values);
  const cue=graph.all.find(n=>n.parentId===result.root);
  assert.equal(cue.anchorId,'scene:artwork');
  assert.equal(cue.link,'target-link');
  assert.equal(cue.cutIn,12);
  assert.equal(cue.content.asset.default,imported.files[0].path);
});

test('sequence grouping respects gaps and folders, waveform keeps peaks across channels',()=>{
  const file=path=>({kind:'image',key:path,path,folder:''});
  const files=['f03.png','f01.png','f02.png','f05.png','f06.png','b/f07.png'].map(file);
  const runs=sequences(files);
  assert.equal(runs.size,3);
  assert.deepEqual(runs.get('f02.png').map(f=>f.key),['f01.png','f02.png','f03.png']);
  assert.deepEqual(peaks({numberOfChannels:2,getChannelData:c=>c?[0,-.5,0,0]:[0,.25,1,0]},2),[.5,1]);
});

test('organize rejects invalid folders once, pins file identities and scopes reuse to the selected installation',async t=>{
  const root=mkdtempSync(join(tmpdir(),'vb-organize-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  cpSync(join(directory,'public'),join(root,'public'),{recursive:true});
  const path='artwork/sunrise.svg';
  const body={action:'organize',agent:'demo',agentIdentity:'one',items:[{path,image:'/9j/AA=='}]};
  let calls=0;
  const ctx={directory:root,state:{job:{manifest}},signal:AbortSignal.timeout(3000),invoke:async({images,prompt})=>{
    calls++;assert.equal(images[0].mimeType,'image/jpeg');assert.match(prompt,/"image":1/);
    return JSON.stringify({items:[{index:0,path:'another.svg',name:'插画',folder:calls===1?'../bad':'背景',usage:'开场',tags:['晨光']}]});
  }};
  await assert.rejects(assistant(ctx,body),/资源描述无效/);
  assert.equal(calls,1,'无效分类不能自动重发');
  const answer=await assistant(ctx,body);
  assert.equal(answer.items[0].path,path);assert.equal(answer.items[0].meta.folder,'背景');assert.equal(calls,2);
  assert.deepEqual(await assistant(ctx,body),answer);assert.equal(calls,2);
  const switched={...body,agentIdentity:'two'};
  await assistant(ctx,switched);
  await assistant(ctx,switched);
  assert.equal(calls,3);
  await assistant(ctx,{...switched,agent:'other'});
  assert.equal(calls,4);
  for(const request of [{...body,agent:'external'},{...body,agentIdentity:undefined}]){
    await assistant(ctx,request);
    await assistant(ctx,request);
  }
  assert.equal(calls,8,'交接给原会话或缺少安装身份时不复用其他会话的分析');
  await assert.rejects(assistant(ctx,{...body,items:[{path:'../outside.png'}]}));
});
