import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {prepare} from '../host.mjs';
import {editLayers,layerGraph} from '../../src/layers.mjs';
import {proposal,scopeFor,describeScope} from '../src/guard.mjs';
import {trackEdits,propertyChanges,conflictsWith,replacementConflicts,handoffReview} from '../src/manual-edits.mjs';
import {referenceScope,checkReferences} from '../src/editor/assistant-references.mjs';
import {preserveManual,mergeIndependent,mentionPacket} from '../agent-turn.mjs';
import {assistantContext} from '../assistant-context.mjs';

const directory=path.resolve(import.meta.dirname,'../../starter');
const state=await prepare({directory});
const {manifest,values,scene:{id}}=state.job;
const scene=manifest.compositions[0],doc={manifest,values};
const title='scene:title',art='scene:artwork';
const delta=(a,b)=>propertyChanges(a,b,id);
const manual=(a,b)=>trackEdits([],delta(a,b),true);
const set=(doc,id,patch)=>({...doc,values:editLayers(scene,doc.values,{[id]:patch})});
const text=(doc,value,options={kind:'all'})=>proposal(state.registry,doc,id,25,options,[{id:title,op:'text',value}]).next;

test('整片覆盖补查旧工程的实际变化，已标记项不重复提示，未改动字段不提示',()=>{
  const range=text(doc,'镜内文案',{kind:'range',from:10,to:30});
  const key={f:0,x:8,y:0,scale:100,opacity:80,ease:'linear'};
  const adjusted={manifest,values:{...values,positions:{[title]:[5,3]},scales:{[art]:120},
    timing:{'cards:highlight':28},content:{[art]:{asset:'artwork/night.svg'}}}};
  const edits=editLayers(scene,values,{}, {Platform:{tint:'#ff2233'}});
  for(const [before,layer,field] of [
    [range,title,'text'],[set(doc,title,{keys:[key]}),title,'keys'],
    [set(doc,title,{deleted:true}),title,'exists'],[{manifest,values:edits},'scene:platform','props'],
    [adjusted,null,'timing'],[adjusted,title,'x'],[adjusted,art,'scale'],
    [{manifest,values:{...values,content:adjusted.values.content}},art,'asset']
  ]){
    const hits=replacementConflicts(before,doc,id,[]);
    assert.ok(hits.some(c=>c.override&&c.layer===layer&&c.path[0]===field),field);
    const marks=manual(doc,before);
    assert.deepEqual(replacementConflicts(before,doc,id,marks),conflictsWith(marks,delta(before,doc)));
  }
  const sameText=text(doc,'手调文案');
  assert.deepEqual(replacementConflicts(sameText,set(sameText,title,{opacity:55}),id,[]),[]);
});

test('只有同层同属性有效值的覆盖发生冲突，坐标按轴识别',()=>{
  const moved={manifest,values:{...values,positions:{[title]:[0,8]}}};
  const marks=manual(doc,moved);
  assert.deepEqual(marks.map(m=>m.path),[['y']]);
  const shifted={manifest,values:{...values,positions:{[title]:[10,8]}}};
  for(const next of [moved,shifted,text(moved,'替换文字'),set(moved,art,{opacity:30})])
    assert.deepEqual(conflictsWith(marks,delta(moved,next)),[]);
  assert.equal(conflictsWith(marks,delta(moved,doc)).length,1);
  assert.deepEqual(trackEdits(marks,delta(moved,doc),true),[]);
});

test('跨镜头的局部 AI 修改仅清除已确认时段的手调归属',()=>{
  const edited=text(doc,'手调');
  const marks=manual(doc,edited);
  const range=(from,to)=>({kind:'range',from,to});
  const next=text(edited,'提议',range(10,30));
  const changes=delta(edited,next);
  const [hit]=conflictsWith(marks,changes);
  assert.deepEqual([hit.from,hit.to,hit.before,hit.value],[10,30,'手调','提议']);
  const retained=trackEdits(marks,changes,false);
  assert.deepEqual(handoffReview(edited,next,id,marks).retained,retained);
  assert.deepEqual(retained.map(m=>[m.from,m.to]),[[0,10],[30,90]]);
  assert.deepEqual(conflictsWith(retained,delta(next,text(next,'追改',range(12,25)))),[]);
  assert.equal(conflictsWith(retained,delta(next,text(next,'另一区间',range(30,40)))).length,1);
});

test('整组关键帧回写只提示真正改变的帧和属性，AI 自己的修改不计入手调',()=>{
  const key=(f,x)=>({f,x,y:0,opacity:100,scale:100,ease:'linear'});
  const a=set(doc,title,{keys:[key(0,0),key(40,10)]});
  const b=set(a,title,{keys:[key(0,0),key(40,20)]});
  const c=set(b,title,{keys:[key(0,2),key(40,20)]});
  const marks=manual(a,b);
  assert.deepEqual(marks.map(m=>m.path),[['keys','40','x']]);
  assert.deepEqual(conflictsWith(marks,delta(b,c)),[]);
  assert.deepEqual(trackEdits([],delta(a,b),false),[]);
  assert.equal(conflictsWith(marks,delta(b,a)).length,1);
});

test('@图层与镜头取交集，越界读写、未登记素材和重复镜头均受限',()=>{
  const shot={type:'shot',from:10,to:36},layer={type:'layer',id:title};
  const options=referenceScope({kind:'all'},[layer,shot]);
  assert.deepEqual(referenceScope({kind:'selection',ids:[title]},[shot]),options);
  const scope=scopeFor(scene,values,options,25);
  assert.deepEqual(scope.ids,[title]);
  assert.deepEqual([scope.from,scope.to],[10,36]);
  assert.throws(()=>referenceScope({kind:'all'},[shot,shot]),/镜头/);
  assert.throws(()=>scopeFor(scene,values,{...options,targets:['unknown']}),/选择/);
  const result=proposal(state.registry,doc,id,25,options,[{op:'move',id:art,value:[10,10]}]);
  assert.deepEqual(result.outside,[art]);
  const input={doc,prompt:'@图片',references:[{type:'asset',token:'@图片',path:'../unknown.png'}]};
  assert.throws(()=>assistantContext(directory,input,scene,scope,[]),/引用/);
});

test('素材引用按登记路径传递，选择与对话无需读取其他工程历史',()=>{
  const scope=scopeFor(scene,values,{kind:'selection',ids:[art]},25);
  const objects=describeScope(scene,values,scope,25);
  const references=[{type:'asset',token:'@晨光',path:objects[0].assets[0]}];
  const context=assistantContext(directory,{doc,references,prompt:'改成 @晨光'},scene,scope,objects);
  assert.deepEqual(context.conversation,[]);
  assert.equal(context.references[0].path,objects[0].assets[0]);
  assert.equal(context.withMedia([]),doc);
});

test('保留手调后只采用其他图层或同一图层的独立通道，冲突不可拆时原稿不变',()=>{
  for(const [target,offset] of [[art,19],[title,42]]){
    const before=text(doc,'保留我的标题');
    const candidate=text(before,'新提议');
    const next={...candidate,values:{...candidate.values,
      positions:{...candidate.values.positions,[target]:[offset,0]}}};
    const hits=conflictsWith(manual(doc,before),delta(before,next));
    assert(hits.length);
    const saved=JSON.stringify(before);
    const independent=preserveManual(before,next,id,hits);
    assert.deepEqual(independent.values.positions[target],[offset,0]);
    assert.deepEqual(delta(before,independent).map(c=>[c.layer,c.path[0]]),[[target,'x']]);
    assert.throws(()=>preserveManual(before,candidate,id,hits),/安全拆分/);
    assert.equal(JSON.stringify(before),saved);
  }
});

import {createAgentDraft} from '../../src/agent-draft.mjs';
test('原生文件与界面精修使用同一选区和保护规则，不能夹带其他对象或绕过审图',async()=>{
  for(const [target,op,value] of [[title,'text','活动时间变更'],[art,'position',[18,21]]]){
    const scope={kind:'selection',ids:[target]};
    const expected=proposal(state.registry,doc,id,25,scope,[{id:target,op,value}]);
    for(const approval of [false,true]){
      const agent=await createAgentDraft({root:directory,id,doc,frame:25,scope,requireDesignApproval:approval,
        signal:AbortSignal.timeout(5000),prompt:'调整指定对象'});
      try{
        const actual=agent.fromFiles(structuredClone(expected.next),state.registry);
        assert.equal(!!actual.previewOnly,approval,actual.issue);
        assert.equal(actual.checked,false);
        if(!approval)assert.deepEqual(actual.next,expected.next);
        const outside=structuredClone(expected.next);
        outside.values.positions[target===art?title:art]=[10,20];
        assert(agent.fromFiles(outside,state.registry).previewOnly);
        const other=structuredClone(expected.next);
        other.manifest.compositions[0].name='another version';
        assert(agent.fromFiles(other,state.registry).previewOnly);
      }finally{agent.close();}
    }
  }
});


test('分轴复核和部分采用保留同一实例的其他手调，无法拆开的关键帧不进入草稿',()=>{
  const move=(x,y)=>({manifest,values:{...values,positions:{[art]:[x,y]}}});
  const local=move(19,0),preview=move(0,27);
  assert.deepEqual(mergeIndependent(id,doc,local,preview).values.positions[art],[19,27]);
  assert.throws(()=>mergeIndependent(id,doc,local,move(32,27)),/变化/);
  const both=move(32,27);
  const review=handoffReview(local,both,id,manual(doc,local));
  assert.deepEqual(review.hits.map(h=>h.path),[['x']]);
  assert.deepEqual(preserveManual(local,both,id,review.hits).values.positions[art],[19,27]);
  const key={f:10,x:25,y:0,scale:100,opacity:90,ease:'linear'};
  const track=set(doc,art,{keys:[key]});
  assert.throws(()=>preserveManual(doc,track,id,[],[delta(doc,track)[0]]),/安全拆分/);
  assert.deepEqual(local.values.positions[art],[19,0]);
});

test('属性勾选首次写入图层覆盖，另一处文案、旧稿和选区外的实例不变',()=>{
  const next=set(text(doc,'展厅开放'),art,{opacity:62});
  const requested=delta(doc,next).filter(c=>c.layer===art);
  const part=preserveManual(doc,next,id,[],requested);
  assert.deepEqual(delta(doc,part),requested);
  assert.deepEqual(part.values.layers[id].components,{});
  assert.throws(()=>preserveManual(doc,next,id,[],[{...requested[0],from:1}]),/安全拆分/);
  assert.equal(delta(doc,next).length,2);
});

test('只读参照跟随请求送达，不接管选区，包含参照子层的组也不能作为目标',()=>{
  const reference={type:'layer',id:'cards:a:tile',referenceOnly:true};
  const refs=mentionPacket([reference]),graph=layerGraph(scene,values);
  assert.deepEqual(refs,[reference]);
  const scope=referenceScope({kind:'selection',ids:[title]},refs);
  assert.deepEqual(scope,{kind:'selection',ids:[title]});
  checkReferences(refs,scopeFor(scene,values,scope,22),graph);
  for(const restricted of [{kind:'selection',ids:['cards:a']},{kind:'all'},{kind:'range',from:0,to:50}]){
    assert.throws(()=>checkReferences(refs,scopeFor(scene,values,restricted,22),graph),/仅参考/);
  }
  const write=proposal(state.registry,doc,id,22,scope,[{op:'position',id:reference.id,value:[1,1]}]);
  assert(write.outside.includes(reference.id)&&!write.next);
});

test('分组示意图与教程声音分别追踪父级位置和跟随时段，保留子层和音量归属',()=>{
  const child='cards:a:tile',group='cards:a';
  const local={manifest,values:{...values,positions:{[child]:[0,8]}}};
  const next={manifest,values:{...local.values,positions:{...local.values.positions,[group]:[0,15]}}};
  const marks=manual(doc,local);
  const result=handoffReview(local,next,id,marks);
  assert(result.affected.includes(child));
  assert(result.hits.some(h=>h.dependent===child&&h.layer===group));
  assert.deepEqual(trackEdits(marks,result.changes,false),marks);
  const lesson={id,layerVersion:1,layerEntry:scene.layerEntry,fps:25,width:800,height:600,duration:100,objects:[
    {id:'cursor',name:'操作指针',component:'Shape',pivot:[50,50],link:'click',from:0,to:80},
    {id:'cue',name:'按键音',component:'AgentSfx',pivot:[0,0],audio:true,related:true,
      anchor:'cursor',link:'click',from:6,to:14,content:{asset:{kind:'audio',default:'click.wav',options:[]}}}
  ]};
  const base={manifest:{...manifest,compositions:[lesson]},values:{}};
  const volume={...base,values:editLayers(lesson,{}, {cue:{opacity:42}})};
  const offset={...base,values:editLayers(lesson,volume.values,{cursor:{shift:7}})};
  const linked=handoffReview(volume,offset,id,manual(base,volume));
  const sound=linked.effects.find(e=>e.layer==='cue');
  assert.deepEqual([sound.before,sound.value],[[6,14],[13,21]]);
  assert(linked.hits.some(h=>h.dependent==='cue'));
  const shift={...base,values:editLayers(lesson,{}, {cursor:{shift:7}})};
  assert.throws(()=>mergeIndependent(id,base,volume,shift),/操作指针/);
  const cut={...base,manifest:{...manifest,compositions:[{...lesson,duration:60}]}};
  const shorter=handoffReview(base,cut,id);
  assert.deepEqual(shorter.duration,[100,60]);
  assert.equal(shorter.removed,false);
});
