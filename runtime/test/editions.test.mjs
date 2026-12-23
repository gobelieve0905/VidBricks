import test from 'node:test';
import assert from 'node:assert/strict';
import {schema} from '../src/schema.mjs';
import {validateProject} from '../src/contract.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {root} from '../build.mjs';
import {addLayer} from '../src/insert.mjs';
import {addEdition,bind,changeEdition,production,projectView,ownChanges,resetEdit,setVariable,variableValue} from '../src/editions.mjs';

const manifest=readProjectManifest(root),id=manifest.compositions[0].id;
const original={manifest,values:readRefinement(root).values};
const title='scene:title',price={field:'text',ids:[title]};
const check=doc=>validateProject(schema(doc.manifest),doc.manifest,doc.values).get(id);
test('多个版本从母版继承，字段冲突保留局部值，支持确认和重置',()=>{
  let master=bind(original,id,'价格','text',[title]);
  const choices=[];
  for(let i=0;i<5;i++){
    const made=addEdition(master,id,'variant','开头 '+i);master=made.doc;
    choices.push({variant:made.item.id});
  }
  const choice=choices[1];
  master=changeEdition(master,id,choice,master,setVariable(master,id,price,'本地文案'));
  assert.equal(ownChanges(master,id,choice).length,1);
  master=setVariable(master,id,price,'新价格');
  const issues=[];
  for(const c of choices){
    const view=projectView(master,id,c,issues);
    assert.equal(variableValue(view,id,price),c===choice?'本地文案':'新价格');
    check(view);
  }
  assert.equal(issues.length,1);
  master=resetEdit(master,id,choice,0,true);
  const clean=[];
  projectView(master,id,choice,clean);assert.equal(clean.length,0);
  master=resetEdit(master,id,choice,0);
  assert.equal(variableValue(projectView(master,id,choice),id,price),'新价格');
  assert.equal(production(master,id).variables.length,1);
});
test('版本独有的图层保留 ID，母版新增不会覆盖它，单项重置恢复继承',()=>{
  const {doc,item}=addEdition(original,id,'variant','另一版');
  const choice={variant:item.id};
  const added=addLayer(doc,id,{kind:'text',text:'新价格'});
  let saved=changeEdition(doc,id,choice,doc,added.doc);
  const master=addLayer(saved,id,{kind:'rectangle'});
  saved=JSON.parse(JSON.stringify(master.doc));
  const graph=check(projectView(saved,id,choice)).graph;
  assert(graph.nodes.has(added.id)&&graph.nodes.has(master.id));
  assert(!check(saved).graph.nodes.has(added.id));
  const reset=resetEdit(saved,id,choice,0);
  assert(!check(projectView(reset,id,choice)).graph.nodes.has(added.id));
});
test('同色绑定在手改时双向传播，冲突可撤回，解绑前不能重复绑定',()=>{
  const a='cards:a:disc',b='cards:b:disc',tint={field:'tint',ids:[a,b]};
  const linked=bind(original,id,'品牌色',tint.field,tint.ids);
  const next=changeEdition(linked,id,{},linked,setVariable(linked,id,{...tint,ids:[b]},'#123456'));
  assert.equal(variableValue(next,id,tint),'#123456');
  assert.throws(()=>bind(next,id,'新色',tint.field,[a]),/重复/);
  check(next);
});
test('AI 预览前检查全部变量绑定目标的选区和保护',async()=>{
  const {proposal,protection}=await import('../src/guard.mjs');
  const a='cards:a:disc',b='cards:b:disc',ids=[a,b];
  const linked=bind(original,id,'品牌色','tint',ids);
  const operation={op:'layer',id:a,value:{props:{tint:'#55239a'}}};
  const run=(doc,ids)=>proposal(schema(doc.manifest),doc,id,15,{kind:'selection',ids},[operation]);
  assert.deepEqual(run(linked,[a]).outside,[b]);
  const values=protection(linked.manifest.compositions[0],linked.values,[b],['style'],true);
  assert(run({...linked,values},ids).conflicts.length);
  assert.equal(run(linked,ids).next.values.layers[id].edits[b].props.tint,'#55239a');
});

import {checkExperiment} from '../variants.mjs';
import {translate} from '../translation.mjs';
test('实验变量只改变指定通道，拒绝额外位移，母版和未选版本保持原值',()=>{
  const variant=addEdition(original,id,'variant','A');
  const other=addEdition(variant.doc,id,'variant','B');
  const choice={variant:variant.item.id};
  const view=projectView(other.doc,id,choice);
  const desired=setVariable(view,id,price,'活动标题');
  const saved=changeEdition(other.doc,id,choice,view,desired);
  const result=projectView(saved,id,choice);
  checkExperiment(view,result,id,price);
  assert.throws(()=>checkExperiment(view,{...result,values:{...result.values,positions:{...result.values.positions,[title]:[19,1]}}},id,price),/实验变量/);
  assert.equal(variableValue(saved,id,price),variableValue(original,id,price));
  assert.equal(variableValue(projectView(saved,id,{variant:other.item.id}),id,price),variableValue(original,id,price));
});
test('术语表只随选中语言发送，翻译不影响母版和其余语言',async()=>{
 const en=addEdition(original,id,'locale','English',{glossary:'特惠 = Special offer'});
 const es=addEdition(en.doc,id,'locale','Español',{glossary:'特惠 = Oferta'});
 for(const item of [en.item,es.item]){
   const result=await translate({ask:async(ctx,instruction,payload,validate)=>{
     assert.equal(payload.glossary,item.glossary);
     assert.match(instruction,/glossary/);
     return validate({items:payload.items.map(({key,text})=>({key,text}))});
   }},{id,doc:es.doc,locale:item.id});
   assert(result.count>0);
 }
 assert(!production(es.doc,id).locales.some(row=>Object.keys(row.translations??{}).length));
});
import {setVariantValues} from '../src/editions.mjs';
test('可向指定创意版本投放新素材或文字，漏选版本和母版不变，失效目标使整批撤回',()=>{
  for(const [field,key,value] of [['text',title,'新版活动'],['asset','scene:artwork','artwork/night.svg']]){
    let doc=bind(original,id,'单一变量',field,[key]);
    const binding=production(doc,id).variables[0];
    const versions=[];
    for(const name of ['A','B','C']){
      const added=addEdition(doc,id,'variant',name);
      doc=added.doc;versions.push(added.item.id);
    }
    const before=variableValue(doc,id,binding);
    const after=setVariantValues(doc,id,binding.id,[versions[0],versions[2]],value);
    assert.equal(variableValue(after,id,binding),before);
    for(const [i,variant] of versions.entries()){
      const view=projectView(after,id,{variant});
      check(view);
      assert.equal(variableValue(view,id,binding),i===1?before:value);
    }
    assert.throws(()=>setVariantValues(doc,id,binding.id,[versions[0],'missing'],value),/版本/);
    assert.equal(variableValue(projectView(doc,id,{variant:versions[0]}),id,binding),before);
  }
});
