import {test} from 'node:test';
import assert from 'node:assert/strict';
import {schema} from '../src/schema.mjs';
import {validateProject} from '../src/contract.mjs';
import {assertFresh,proposal,scopeFor,protection} from '../src/guard.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {differences,patch} from '../../src/changes.mjs';
import {editLayers} from '../../src/layers.mjs';
import {root} from '../build.mjs';

const manifest=readProjectManifest(root),scene=manifest.compositions[0];
const registry=schema(manifest),id=scene.id,price='scene:title',product='cards:a:tile';
const values=readRefinement(root).values;
const original={manifest,values};
const select=ids=>({kind:'selection',ids});
const run=(doc,options,operations)=>proposal(registry,doc,id,25,options,operations);
const modify=(id,value)=>({id,value,op:'layer'});
const bound=doc=>validateProject(registry,doc.manifest,doc.values).get(id);
const sample=(graph,f)=>graph.frame(f).visuals.map(({row,input})=>[row.id,row.time,row.tr,row.alpha,input]);
test('single and multi scopes, group inheritance and protected property collisions are checked before editing',()=>{
  const doc={manifest,values:protection(scene,{...values,positions:{[product]:[61,17]},scales:{[product]:125}},
    [product],['position','scale'],true)};
  const before=JSON.stringify(doc);
  assert.deepEqual(scopeFor(scene,values,select(['cards:a'])).ids,['cards:a','cards:a:disc',product]);
  const move={id:product,op:'move',value:[14,-30]};
  assert.match(run(doc,select([product]),[move]).conflicts.join(''),/位置/);
  assert.match(run(doc,select(['cards:a']),[{...move,id:'cards:a'}]).conflicts.join(''),/位置/);
  assert.deepEqual(run(doc,select([price]),[move]).outside,[product]);
  const component={op:'component',id:'Tile',value:{tint:'#424242'}};
  assert(run(doc,select([product]),[component]).outside.includes('cards:b:tile'));
  const edit=run(doc,select([price,product]),[modify(product,{animation:{enter:{type:'scaleIn',duration:20}}}),
    {op:'text',id:price,value:'新的标题'}]);
  assert.deepEqual(edit.next.values.positions,doc.values.positions);
  assert.deepEqual(edit.next.values.scales,doc.values.scales);
  assert.equal(edit.changes.length,2);
  assert.equal(JSON.stringify(doc),before);
});
test('bounded rewrites preserve all exterior transforms and keyframes through serialization',()=>{
  const keys=[{f:0,x:0,y:0,scale:100,opacity:100,ease:'linear'},{f:85,x:51,y:20,scale:108,opacity:76,ease:'smooth'}];
  const doc={manifest,values:editLayers(scene,values,{[price]:{keys}})};
  const result=run(doc,{kind:'range',from:20,to:40},[{op:'text',id:price,value:'区间文案'},modify(product,{opacity:40})]);
  const reopened=JSON.parse(JSON.stringify(result.next));
  assert.deepEqual(reopened.values.layers[id].edits[price].keys,keys);
  const a=bound(doc),b=bound(reopened);
  for(let f=0;f<90;f++){
    if(f<20||f>=40)assert.deepEqual(sample(b,f),sample(a,f));
    else assert.equal(b.frame(f).visuals.find(v=>v.row.id===price).input.text,'区间文案');
  }
  assert.throws(()=>run(doc,{kind:'range',from:-2,to:1},[]),/区间/);
});
test('draft identity includes generation, saved version and active edition, even after undo',()=>{
  const base={version:'a',generation:3,revision:4,choice:{ratio:'tall'}};
  assertFresh(base,base);
  for(const replacement of [{generation:5},{version:'b'},{revision:6},{choice:{ratio:'wide'}}])
    assert.throws(()=>assertFresh(base,{...base,...replacement}),/草稿已变化/);
});
test('sparse overrides retain unrelated master fields and refuse prototype keys',()=>{
  const before={a:{b:3,c:1}},after={a:{b:4,c:1},z:{e:[]}};
  assert.deepEqual(patch({a:{b:3,c:7}},differences(before,after)),{a:{b:4,c:7},z:{e:[]}});
  assert.throws(()=>patch(before,[{path:['__proto__','value'],value:true}]),/无效/);
});

test('按帧精修只改指定通道，沿用锁与保护并只回传对应帧摘要',()=>{
  const keys=Array.from({length:40},(_,f)=>({f,x:f+.125,y:f,opacity:70,scale:100,ease:'linear'}));
  const attempt=(protect,keyEdits)=>run({manifest,values:editLayers(scene,values,{[product]:{keys,protect}})},
    select([product]),[{op:'layer',id:product,value:{keyEdits}}]);
  const updates=[{f:8,x:22.25}];
  const result=attempt(['style','scale'],updates);
  const edited=result.next.values.layers[id].edits[product].keys;
  assert.deepEqual(edited,keys.map(k=>k.f===8?{...k,x:22.25}:k));
  assert.deepEqual(JSON.parse(result.changes[0].after),[edited[8]]);
  for(const key of ['position','animation'])assert.ok(attempt([key],updates).conflicts.length);
  assert.ok(attempt(['style'],[{f:8,opacity:12}]).conflicts.length);
  assert.ok(attempt(['animation'],[{f:8,ease:'smooth'}]).conflicts.length);
  for(const invalid of [[{f:8,x:8.125}],[...updates,...updates],[{f:90,x:22}],[{f:8,opacity:120}]])
    assert.throws(()=>attempt([],invalid));
});

test('动画保护对直接移动、定位、缩放、透明度和稀疏关键帧指令一致，静态层仍可移动',()=>{
  const keys=[0,40].map(f=>({f,x:f,y:0,scale:100,opacity:100,ease:'linear'}));
  const doc=track=>({manifest,values:editLayers(scene,values,{[product]:{keys:track,protect:['animation']}})});
  const move={op:'move',id:product,value:[1,0]};
  for(const op of [move,{...move,op:'position'},{...move,op:'scale',value:120},
    modify(product,{opacity:77}),modify(product,{keyEdits:[{f:0,x:12}]})]){
    assert.match(run(doc(keys),select([product]),[op]).conflicts.join(''),/动画已保护/,op.op);
  }
  assert.ok(run(doc([]),select([product]),[move]).next);
});

test('改变带动作音效的主体姿态不要求音轨写权限，改变时序时仍检查音轨',async()=>{
  const {inspectChanges}=await import('../src/guard.mjs');
  const keys=[0,24].map(f=>({f,x:f,y:0,scale:100,opacity:100,ease:'linear'}));
  const item={id:'mark',name:'mark',component:'Shape',pivot:[0,0],link:'event',keys,scalable:true};
  const sound={id:'cue',name:'click',component:'Audio',audio:true,anchor:'mark',link:'event',
    related:true,from:0,to:12,pivot:[0,0],locked:true};
  const local={id:'Test',duration:30,objects:[item,sound],timing:{duration:30,events:[{id:'event',name:'click',min:0,max:25,base:10}]}};
  const inspect=(op,value)=>inspectChanges(local,{},select(['mark']),[{id:'mark',op,value}]);
  for(const [op,value] of [['move',[.5,0]],['scale',50],['layer',{opacity:90}],['layer',{keyEdits:[{f:0,x:1}]}]]){
    assert.deepEqual(inspect(op,value),{affected:['mark'],conflicts:[],outside:[]});
  }
  assert.deepEqual(inspect('layer',{shift:1}).outside,['cue']);
  const alias=inspect('frame',15);
  assert.deepEqual(alias,inspectChanges(local,{},select(['mark']),[{id:'event',op:'frame',value:15}]));
  assert.deepEqual(alias.outside,['cue']);
  assert.match(alias.conflicts.join(' '),/锁定/);
});
