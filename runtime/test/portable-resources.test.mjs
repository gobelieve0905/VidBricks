import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {prepare} from '../host.mjs';
import {assistant} from '../assistant.mjs';
import {resourceStore,capturePart,installBundle,exportBundle} from '../resource-store.mjs';
import {pack,unpack} from '../src/resource-package.mjs';
import {captureDrawing,stageDrawing} from '../src/portable-drawing.mjs';
import {createPart,importPart} from '../src/editor/custom-parts.mjs';
import {patchStack,templates,extractKeys,checkEffect,sampleEffects} from '../src/effects.mjs';
import {editProject} from '../src/edit.mjs';
import {validateProject} from '../src/contract.mjs';
import {listMedia} from '../media-library.mjs';

const directory=path.resolve(import.meta.dirname,'../../starter');
const state=await prepare({directory});
const {manifest,values}=state.job,scene=manifest.compositions[0];
const doc={manifest,values};
function project(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(directory,root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});return root;
}
test('组件携带素材、独立效果、层级与相对时间，重复导入去重，移除来源后仍可渲染',async t=>{
  const source=project(t),target=project(t);
  const group=createPart(scene,values,['scene:title','scene:artwork'],'演示');
  const current=patchStack({...doc,values:group.values},scene.id,['scene:title'],()=>[templates[1]]);
  const part=capturePart(scene,current,group.id);
  const output=exportBundle(source,manifest,[{part,name:'演示'}]);
  assert.match(output.file,/\.vbcomponent$/);
  const data=unpack(fs.readFileSync(output.location));
  fs.rmSync(source,{recursive:true});
  const first=await installBundle(target,manifest,data);
  const second=await installBundle(target,manifest,data);
  assert.equal(second.files[0].reused,true);
  assert.equal(first.items[0].hash,second.items[0].hash);
  const inserted=importPart(doc,scene,0,{...first.items[0],files:first.files});
  const bound=validateProject(state.registry,inserted.doc.manifest,inserted.doc.values).get(scene.id);
  assert.ok(bound.frame(15).visuals.some(v=>v.row.fx?.filter.includes('drop-shadow')));
  assert.equal(listMedia(target,manifest).filter(t=>t.path.startsWith("Media/")).length,1);
});
test('独立效果、合集、按需导入、校验和、拒绝目录穿越及中途失败回滚',async t=>{
  const root=project(t);
  const items=templates.slice(0,2).map(effect=>({name:effect.name,effect}));
  const single=exportBundle(root,manifest,items.slice(0,1));
  assert.match(single.file,/\.vbeffect$/);
  const bundle=exportBundle(root,manifest,items);
  assert.match(bundle.file,/\.vbpack$/);
  const raw=fs.readFileSync(bundle.location);
  const result=await resourceStore(root,state,{action:'import',bytes:raw.toString('base64'),selected:[1]});
  assert.equal(result.items.length,1);assert.deepEqual(result.items[0].effect,templates[1]);
  raw[55]^=1;assert.throws(()=>unpack(raw));
  assert.throws(()=>unpack(pack({schema:3}).subarray(0,40)));
  const data={items:[{path:'a.png',name:'one'},{path:'b.png',name:'two'}],media:[{file:'a.png',bytes:'AQ=='},{file:'b.png',bytes:''}]};
  await assert.rejects(installBundle(root,manifest,data));
  assert.equal(listMedia(root,manifest).filter(t=>t.path.startsWith("Media/")).length,0);
  data.media[0].file='../a.png';
  await assert.rejects(installBundle(root,manifest,data));
});
test('AI 按工程 ID 调用效果，保留原值并按秒采样，随机轨迹可复现',()=>{
  const plan={...manifest,resources:{version:1,portable:[{effect:templates[0],hash:'test',name:'弹跳'}]}};
  const out=editProject(state.registry,plan,values,scene.id,0,[{op:'layer',id:'scene:title',value:{effect:{id:'test',params:{strength:1.5}}}}]);
  const bound=validateProject(state.registry,plan,out.values).get(scene.id);
  assert.equal(bound.graph.nodes.get('scene:title').effects[0].strength,1.5);
  assert.equal(templates[0].strength,1);
  for(const fps of [24,30,60])assert.deepEqual(sampleEffects([templates[3]],fps/2/fps,100,50),sampleEffects([templates[3]],.5,100,50));
  assert.throws(()=>checkEffect({...templates[0],type:'program',program:{x:['eval',1]}}));
  assert.throws(()=>checkEffect({...templates[1],color:'url(example)'}));
});
test('关键帧保留相对偏移和缓动，AI 提取仅生成受限表达式',async()=>{
  const a={f:30,x:100,y:100,scale:100,opacity:100,ease:'in'};
  const f=extractKeys([a,{...a,f:60,x:200}],30,'位移');
  assert.match(sampleEffects([f],.5,100,100).transform,/25px/);
  const fx=await assistant({directory,state,signal:AbortSignal.timeout(3000),invoke:async()=>JSON.stringify({name:'旋转',duration:1,program:{rotate:['mul',360,'p']}})},
    {action:'extractEffect',id:scene.id,target:'scene:title',doc,prompt:'只保留旋转'});
  assert.match(sampleEffects([fx],.5,50,50).transform,/180deg/);
});
test('独立绘制模块仅在审阅后暂存到新命名空间',async t=>{
  const target=project(t),part={layers:[{layer:{component:'Ribbon'}}]};
  part.drawing=await captureDrawing(directory,manifest,part);
  assert.match(part.drawing.source,/function Ribbon/);
  const result=await stageDrawing(target,doc,part);
  assert.match(result.manifest.art,/^src\/ai-/);
  assert.match(result.part.layers[0].layer.component,/^Portable/);
  assert.ok(!fs.existsSync(path.join(target,result.manifest.art)));
});

test('Agent 生成场景按 ID 实例化工程组件并复用效果，模型无需源码',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const group=createPart(scene,values,['scene:title'],'标题');
  const part=capturePart(scene,{manifest,values:group.values},group.id);
  const portable=[{hash:'title',part,name:'标题'},{hash:'fx',effect:templates[0],name:'弹跳'}];
  const program={objects:[{id:'hero',resourceId:'title',effects:[{id:'fx'}]}]};
  const config={id:'Spot',settings:{width:800,height:600,fps:30,seconds:5},brief:'弹跳',files:[]};
  const out=compileScene(program,config,portable);
  assert.equal(out.scene.objects.length,3);
  assert.equal(out.scene.objects[0].effects[0].name,'Q 弹入场');
  assert.ok(out.scene.objects.some(n=>n.component==='Title'));
});

test('创建时声明的效果进入当前工程，分页检索不传源码，等时刻跨帧率一致',async()=>{
  const {compileScene}=await import('../agent-scene.mjs');
  const {replaceScene}=await import('../src/story.mjs');
  const {searchResources}=await import('../../src/resources.mjs');
  const effect={id:'jump',name:'小跳',duration:1,program:{y:['mul',-20,'p']}};
  const config={id:scene.id,settings:{width:640,height:360,fps:24,seconds:3},brief:'动画',files:[]};
  const program={objects:[{kind:'text',text:'A',id:'title',effects:[{id:'jump'}]}],effectDefinitions:[effect]};
  const created=replaceScene(doc,scene.id,compileScene(program,config).scene);
  const summary=searchResources(created.manifest,{query:'小跳',kind:'effect'});
  assert.equal(summary.total,1);
  assert.equal(summary.items[0].id,'jump');
  assert.equal(Object.hasOwn(summary.items[0],'program'),false);
  for(const fps of [24,30,60]){
    const plan=structuredClone(created.manifest);
    plan.compositions[0].fps=fps;
    const frame=validateProject(state.registry,plan,created.values).get(scene.id).frame(fps/2);
    assert.match(frame.visuals[0].row.fx.transform,/-10px/);
  }
});

test('共享参数跨效果联动，锁定时整体拒绝，批量替换保留时序并断开共享',async()=>{
  const {batchEffects}=await import('../src/effects.mjs');
  const {layerGraph,editLayers}=await import('../../src/layers.mjs');
  const ids=['scene:title','scene:artwork'],refs=ids.map(layer=>({layer,index:0}));
  const start=patchStack(doc,scene.id,ids,(_,i)=>[{...templates[i+1],delay:i}]);
  const effect=(d,i)=>layerGraph(scene,d.values).nodes.get(ids[i]).effects[0];
  const linked=batchEffects(start,scene.id,refs,{mode:'link',key:'color',value:'#123456'});
  const edit={mode:'edit',value:{...effect(linked,0),color:'#ff0000'}};
  const changed=batchEffects(linked,scene.id,[refs[0]],edit);
  assert.equal(effect(changed,1).color,'#ff0000');
  assert.equal(effect(linked,1).color,'#123456');
  const locked={...linked,values:editLayers(scene,linked.values,{[ids[1]]:{locked:true}})};
  assert.throws(()=>batchEffects(locked,scene.id,[refs[0]],edit),/锁定/);
  assert.equal(effect(locked,0).color,'#123456');
  const replaced=batchEffects(changed,scene.id,refs,{mode:'replace',replacement:templates[3]});
  assert.equal(effect(replaced,1).delay,1);
  assert.equal(effect(replaced,0).shared,undefined);
  assert.equal(effect(replaced,1).type,'burst');
  assert.throws(()=>batchEffects(start,scene.id,refs,{mode:'link',key:'strength',value:Infinity}),/强度/);
  assert.throws(()=>batchEffects(start,scene.id,refs,{mode:'link',key:'count',value:2}),/不支持/);
});
test('P2-B 未分类组件结构检查、代码隔离、资源描述及跨工程保留',async t=>{
  const {creationIntent,resourceScope}=await import('../creation-intent.mjs');
  const {searchResources}=await import('../../src/resources.mjs');
  const group=createPart(scene,values,['scene:title'],'标题');
  const part=capturePart(scene,{manifest,values:group.values},group.id);
  const row={name:'普通标题',hash:'title',part};
  const portable=[row,{...row,hash:'code',part:{...part,drawing:{source:'throw Error()'}}},
    {...row,hash:'broken',part:{...part,root:'absent'}}];
  const scope=resourceScope({manifest:{...manifest,resources:{version:1,portable}}},creationIntent({prompt:'标题外观'}),[]);
  assert.deepEqual(scope.portable.map(t=>t.hash),['title']);
  assert(scope.catalog[1].requiresReview&&!scope.catalog[1].usable);
  const [found]=searchResources(scope.workspace.manifest).items;
  assert.equal(found.category,'component');
  assert.equal(found.createsEvents,false);
  assert(found.slots.some(s=>s.endsWith('.text')));
  assert.equal(found.objects.length,2);
  const output=exportBundle(project(t),manifest,[{...row,category:'generic',dependencies:['ref']}]);
  const data=unpack(fs.readFileSync(output.location));
  data.items[0].summary={createsEvents:true};
  const [copy]=(await installBundle(project(t),manifest,data)).items;
  assert.equal(copy.category,'generic');
  assert.deepEqual(copy.summary.dependencies.resources,['ref']);
  assert.equal(copy.summary.createsEvents,false);
});

import {refineStar,stars} from '../src/decoration.mjs';
import {setDetail} from '../src/effect-detail.mjs';
test('T4.5 精修参数和拆出成员跨工程复用，不携带额外脚本',async t=>{
  const source=project(t),target=project(t);
  const group=createPart(scene,values,['scene:title','scene:artwork'],'星光');
  const burst={...templates[3],count:500};
  const effect=refineStar(burst,stars(burst)[302].key,{}, {x:11,y:9,from:0,to:1});
  const current=patchStack({...doc,values:group.values},scene.id,['scene:title'],()=>[effect,setDetail(templates[1],60)]);
  const part=capturePart(scene,current,group.id);
  const output=exportBundle(source,manifest,[{part,name:'星光'}]);
  const data=unpack(fs.readFileSync(output.location));
  fs.rmSync(source,{recursive:true});
  const installed=await installBundle(target,manifest,data);
  const inserted=importPart(doc,scene,0,{...installed.items[0],files:installed.files});
  const bound=validateProject(state.registry,inserted.doc.manifest,inserted.doc.values).get(scene.id);
  const fx=bound.frame(6).visuals.find(v=>v.row.fx?.overlays.length===500).row.fx;
  assert.match(fx.overlays[302].transform,/translate\(11px,9px\)/);
  assert.match(fx.filter,/drop-shadow/);
  const broken=structuredClone(data);
  broken.items[0].part.layers.find(n=>n.effects?.length).effects[0].members[0].script='arbitrary';
  await assert.rejects(installBundle(target,manifest,broken),/成员/);
});

test('直接分享只打包所选素材及依赖，不写导出文件，拒绝源码和超限包',async t=>{
  const root=project(t),folder=path.join(root,manifest.publicDir??'public');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'chosen.wav'),'sample');
  fs.writeFileSync(path.join(folder,'other.wav'),'unrelated');
  const items=[{name:'音效',path:'chosen.wav'},{name:'动效',effect:templates[0]}];
  const prepareShare=items=>resourceStore(root,state,{action:'prepareShare',items,name:'测试'});
  const result=await prepareShare(items);
  assert.equal(result.file,'测试.vbpack');
  assert.deepEqual(result.contents,{items:['音效','动效'],media:['chosen.wav']});
  const data=unpack(Buffer.from(result.bytes,'base64'));
  assert.deepEqual(data.media.map(x=>x.file),['chosen.wav']);
  await assert.rejects(prepareShare([{name:'源码',part:{drawing:{},assets:[]}}]),/绘制源码/);
  fs.writeFileSync(path.join(folder,'chosen.wav'),Buffer.alloc(12*1024*1024));
  await assert.rejects(prepareShare(items),/16 MiB/);
  assert(!fs.existsSync(path.join(root,'Exports')));
});
