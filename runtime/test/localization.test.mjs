import test from 'node:test';
import assert from 'node:assert/strict';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {root} from '../build.mjs';
import {addEdition,changeEdition,translationTable,projectView,setVariable,variableValue,production} from '../src/editions.mjs';
import {mergeTranslation,needsReview,translateBatch,subtitleLines} from '../src/localization.mjs';
import {proposal} from '../src/guard.mjs';
import {autoSize} from '../src/text-fit.mjs';
import {schema} from '../src/schema.mjs';

const master={manifest:readProjectManifest(root),values:readRefinement(root).values};
const scene=master.manifest.compositions[0],id=scene.id,title={field:'text',ids:['scene:title']};
test('人工译文锁保留校对结果，原文变动后提示复核，AI 精修也遵循锁',()=>{
  const [row]=translationTable(master,id);
  const fixed=mergeTranslation(null,row,'Gallery',true);
  const translations=translateBatch({[row.key]:fixed},[row],{items:[{key:row.key,text:'Ignored'}]});
  assert.equal(translations[row.key],fixed);
  const {doc,item}=addEdition(master,id,'locale','English',{translations});
  const changed=setVariable(doc,id,title,'春日展览');
  assert(needsReview(fixed,translationTable(changed,id)[0]));
  const choice={locale:item.id};
  const view=projectView(changed,id,choice);
  assert.equal(variableValue(view,id,title),'Gallery');
  assert(proposal(schema(view.manifest),view,id,20,{kind:'all'},[{op:'text',id:row.id,value:'Ignore lock'}]).conflicts.length);
  const revised=changeEdition(changed,id,choice,view,setVariable(view,id,title,'Spring'));
  const human=production(revised,id).locales[0].translations[row.key];
  assert.deepEqual(production(revised,id).locales[0].changes,[]);
  assert.equal(human.text,'Spring');assert(human.locked);
  assert(!needsReview(human,translationTable(changed,id)[0]));
});
test('各创意的翻译按对应原文绑定，组合继承公共译文',()=>{
  const {doc:a,item:variant}=addEdition(master,id,'variant','变体');
  const creative=changeEdition(a,id,{variant:variant.id},a,setVariable(a,id,title,'另一个开头'));
  const rows=translationTable(creative,id);
  assert.equal(rows.length,2);
  const translations=Object.fromEntries(rows.map(r=>[r.key,mergeTranslation(undefined,r,r.variant?'Variation':'Original')]));
  const {doc,item}=addEdition(creative,id,'locale','English',{translations});
  assert.equal(variableValue(projectView(doc,id,{locale:item.id}),id,title),'Original');
  assert.equal(variableValue(projectView(doc,id,{variant:variant.id,locale:item.id}),id,title),'Variation');
});
test('字幕支持帧号及多行 SRT，超界和重叠均可定位',()=>{
  assert.deepEqual(subtitleLines('1\n00:00:00,000 --> 00:00:01,500\n第一行\n第二行',scene),[{from:0,to:45,text:'第一行\n第二行'}]);
  assert.deepEqual(subtitleLines('6 30 字幕',scene),[{from:6,to:30,text:'字幕'}]);
  assert.throws(()=>subtitleLines('5 29 字幕\n23 40 重叠',scene),/重叠/);
  assert.throws(()=>subtitleLines('0 95 超长',scene),/超出/);
});

test('语言字框只适配继承字号，关闭适配、手动字号和片段字号保留原值',()=>{
  for(const fit of [true,false]){
    const [source]=translationTable(master,id);
    const translations={[source.key]:mergeTranslation(null,source,'A longer translation',true)};
    const {doc,item}=addEdition(master,id,'locale','en',{translations,type:{fit}});
    const view=projectView(doc,id,{locale:item.id});
    const localized=view.manifest.compositions[0];
    const typography=view.values.layers[id].edits[source.id].typography;
    const row={id:source.id,typography};
    assert.equal(autoSize(localized,row),fit?28:undefined);
    assert.equal(autoSize(localized,{...row,disabled:true}),undefined);
    assert.equal(autoSize(localized,{...row,typography:{...typography,style:{fontSize:29}}}),undefined);
    const runs=[{from:0,to:1,style:{fontSize:40}}];
    assert.equal(autoSize(localized,{...row,typography:{...typography,runs}}),undefined);
    assert.equal(scene.localeFit,undefined);
    assert.equal(production(doc,id).locales[0].changes.length,0);
  }
});
