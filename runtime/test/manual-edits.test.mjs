import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {prepare} from '../host.mjs';
import {editLayers} from '../../src/layers.mjs';
import {proposal,scopeFor,describeScope} from '../src/guard.mjs';
import {trackEdits,propertyChanges,conflictsWith,replacementConflicts} from '../src/manual-edits.mjs';
import {referenceScope} from '../src/editor/assistant-references.mjs';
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
