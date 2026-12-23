import {test} from 'node:test';
import assert from 'node:assert/strict';
import {register,legacyRegistry,validateProject} from '../src/contract.mjs';
import {editProject} from '../src/edit.mjs';
import {editLayers} from '../../src/layers.mjs';
import {loadArt,base,spec} from './build.mjs';
import {tileA,tileB,tint,shared,title,artwork,audioScene} from './fixtures.mjs';

const {default:registry} = await loadArt();
const [scene] = spec.compositions;
const bound = (values,plan=spec,art=registry)=>validateProject(art,plan,values).get(scene.id);
const edit = (values,...operations)=>editProject(registry,spec,values,scene.id,18,operations).values;
const colors = values=>[tileA,tileB].map(id=>bound(values).graph.nodes.get(id).props.tint);
const copy = (id,value)=>({op:'duplicate',id,value});

test('registration, component versions, missing fields and cross-composition identities fail closed',()=>{
  const tile = registry.get('Tile');
  assert.throws(()=>register([tile,tile]),/重复/);
  assert.throws(()=>register([{...tile,render:null}]),/唯一实现/);
  assert.throws(()=>register([{...tile,version:0}]),/版本/);
  const versions = Object.fromEntries([...registry].map(([name,d])=>[name,d.version]));
  bound(base,{...spec,componentVersions:versions});
  assert.throws(()=>bound(base,{...spec,componentVersions:{...versions,Tile:2}}),/Tile.*版本/);
  assert.throws(()=>bound(base,{...spec,componentVersions:{}}),/缺少组件版本/);
  const missing = new Map(registry);
  missing.delete('Tile');
  assert.throws(()=>bound(base,spec,missing),/LayeredScene.*cards:a:tile.*Tile/);
  const changed = structuredClone(spec);
  changed.compositions[0].objects.find(o=>o.id===tileA).props = {fill:'#abcdef'};
  assert.throws(()=>bound(base,changed),/LayeredScene.*cards:a:tile.*fill/);
  assert.throws(()=>bound(base,{...spec,compositions:[scene,{...scene,id:'Other'}]}),/实例 ID 重复/);
});

test('instance and family patches inherit independently, shared preview exposes overrides, null resets',()=>{
  const draft = edit(base,tint('#ff5533'),title,artwork);
  assert.deepEqual(colors(draft),['#ffc45e','#ff5533']);
  assert.deepEqual(bound(draft).shared('Tile'),[
    {id:tileA,locked:false,overrides:[]},{id:tileB,locked:false,overrides:['tint']}]);
  const both = edit(draft,shared('#224466'));
  assert.deepEqual(colors(both),['#224466','#ff5533']);
  const scaled = edit(base,{op:'component',id:'Tile',value:{scale:150}});
  assert.equal(scaled.scales[tileA],150);
  assert.equal(scaled.scales[tileB],150);
  const reset = edit(both,tint(null),{...title,value:null},{...artwork,value:null});
  assert.deepEqual(colors(reset),['#224466','#224466']);
  assert.deepEqual(reset.content,{});
  assert.deepEqual(reset.layers[scene.id].edits[tileB].props,{});
  assert.deepEqual(colors(edit(reset,shared(null))),colors(base));
  const input = bound(reset).frame(18).visuals.find(v=>v.row.id==='scene:title').input;
  assert.equal(input.text,'设计展厅');
  assert.equal(input.color,'#f5f2ea');
});

test('shared changes only target this composition and exact family',()=>{
  const source = scene.objects.find(o=>o.id===tileB);
  const other = {...scene,id:'Other',objects:[{...source,parentId:undefined,id:'other'}]};
  const plan = {...spec,compositions:[scene,other]};
  const values = editProject(registry,plan,base,scene.id,18,[shared('#224466')]).values;
  assert.equal(validateProject(registry,plan,values).get('Other').graph.nodes.get('other').props.tint,'#7fead8');
});

test('visual/full copies follow their family, detached preserves defaults, title copies keep their content',()=>{
  const start = edit(base,shared('#224466'),title);
  for (const mode of ['visual','full','detached']) {
    const draft = edit(start,copy(tileB,mode));
    const duplicate = bound(draft).graph.all.find(row=>row.source===tileB && row.id!==tileB);
    assert.equal(duplicate.props.tint,'#224466');
    assert.equal(duplicate.family==='Tile',mode!=='detached');
    const next = edit(draft,shared('#abcdef'));
    assert.equal(bound(next).graph.nodes.get(duplicate.id).props.tint,mode==='detached'?'#224466':'#abcdef');
  }
  const draft = edit(start,copy(title.id,'visual'));
  const duplicate = bound(draft).graph.all.find(row=>row.source===title.id && row.id!==title.id);
  const next = edit(draft,{...title,id:duplicate.id,value:'副本标题'});
  assert.equal(next.content[duplicate.id].text,'副本标题');
  assert.equal(next.content[title.id].text,title.value);
});

test('full copies bind the copied sound to the copy, other modes omit it',()=>{
  const plan = {...spec,compositions:[audioScene]};
  for (const mode of ['visual','detached','full']) {
    const result = editProject(registry,plan,base,audioScene.id,0,[copy('challenge',mode)]);
    const view = validateProject(registry,plan,result.values).get(audioScene.id);
    const cues = view.frame(51).cues;
    assert.equal(cues.length,mode==='full'?2:1);
    if (mode==='full') {
      const duplicate = view.graph.nodes.get(cues.find(c=>c.id!=='fx').id);
      assert.equal(duplicate.anchorId,result.changes[0].after);
    }
  }
});

test('AI proposals are atomic for unknown, wrong type, locked, invalid color, asset and out-of-bounds edits',()=>{
  const original = structuredClone(base);
  for (const bad of [
    {...tint(''),value:{props:{fill:'#000000'}}},tint('red'),tint(3),{...tint(''),value:{props:null}},
    {...artwork,value:'artwork/missing.svg'},{op:'color',id:title.id,value:'red'},
    {op:'scale',id:tileB,value:401},{op:'frame',id:'cards:highlight',value:51},
    {op:'layer',id:tileB,value:{opacity:101}},shared('#00000g')
  ]) {
    assert.throws(()=>edit(base,title,bad));
    assert.deepEqual(base,original);
  }
  const lock = {op:'layer',id:'cards:b',value:{locked:true}};
  const locked = edit(base,lock);
  assert.deepEqual(bound(locked).describe(tileB),{controls:[],parameters:[]});
  assert.throws(()=>edit(locked,title,tint('#ffffff')),/不可编辑/);
  assert.throws(()=>edit(base,title,lock,shared('#224466')),/锁定/);
  assert.deepEqual(base,original);
});

test('controls and AI parameters use the same constraints, defaults and read-only flags',()=>{
  const source = {id:'meter',name:'仪表',component:'Meter',pivot:[0,0],
    props:{speed:4,variant:'b',enabled:true,code:'fixed'},ranges:{speed:[2,10]},options:{variant:['a','b']}};
  const plan = {...spec,compositions:[{...scene,objects:[source]}]};
  const props = {
    speed:{type:'number',default:5,range:[3,7]},
    variant:{type:'string',default:'b',options:['b','c']},
    enabled:{type:'boolean',default:true},code:{type:'string',default:'fixed',editable:false},
    missing:{type:'number',default:42}
  };
  const art = register([{name:'Meter',version:1,render:()=>null,content:{},props:Object.fromEntries(
    Object.entries(props).map(([label,field])=>[label,{label,editable:true,...field}]))}]);
  const view = bound(base,plan,art);
  const {controls,parameters} = view.describe(source.id);
  assert.deepEqual(controls.map(f=>f.control),['number','select','checkbox']);
  assert.deepEqual(controls.map(f=>f.key),parameters.map(p=>p.key));
  assert.deepEqual(controls[0].range,[3,7]);
  assert.deepEqual(parameters[0].range,[3,7]);
  assert.deepEqual(parameters[1].options,['b']);
  assert.equal(view.frame(0).visuals[0].input.props.missing,42);
  const patch = props=>({op:'layer',id:source.id,value:{props}});
  for (const props of [{speed:8},{speed:NaN},{speed:Infinity},{variant:'a'},{missing:1},{code:'fixed'},{enabled:1}]) {
    assert.throws(()=>editProject(art,plan,base,scene.id,0,[{op:'move',id:source.id,value:[5,5]},patch(props)]),
      /LayeredScene.*meter/);
  }
  const hidden = editLayers(plan.compositions[0],base,{meter:{props:{speed:5}}},{Meter:{speed:8}});
  assert.throws(()=>bound(hidden,plan,art),/meter.*speed.*范围/);
  source.ranges.speed=[8,12];
  assert.throws(()=>bound(base,plan,art),/meter.*speed.*交集/);
});

test('legacy adapter preserves dynamic pivots, source clock, nodes and original context',()=>{
  const parts = Object.fromEntries(scene.objects.map(o=>[o.component,()=>null]));
  const legacy = legacyRegistry(parts,scene.objects);
  const view = bound(base,spec,legacy);
  const {input} = view.frame(18,{pivot:(row,t)=>row.id===tileB?[t,10]:row.pivot}).visuals.find(v=>v.row.id===tileB);
  assert.deepEqual(input.row.pivot,[18,10]);
  assert.equal(input.nodes.get(tileB),input.row);
  assert.equal(input.scene,scene);
  assert.equal(input.values,base);
  assert.equal(input.time,18);
});

test('精修透明度写入实际采样帧，保留其他通道的小数与其他帧，读回当前姿态',async()=>{
  const {describeScope}=await import('../src/guard.mjs');
  const keys=[0,18,36].map(f=>({f,x:1.125+f,y:4.375,scale:82.375,opacity:95.5,ease:'linear'}));
  const initial=editLayers(scene,base,{[tileB]:{keys}});
  const data=edit(initial,{op:'layer',id:tileB,value:{opacity:23.5}});
  const [state]=describeScope(scene,data,{ids:[tileB]},18);
  assert.deepEqual(state.keys,keys.map(k=>k.f===18?{...k,opacity:23.5}:k));
  assert.deepEqual([state.opacity,state.scale,...state.offset],[23.5,82.375,19.125,4.375]);
  assert.deepEqual(bound(initial).graph.nodes.get(tileB).keys,keys);
  const moved=edit(initial,{op:'move',id:tileB,value:[3,0]});
  const [shifted]=describeScope(scene,moved,{ids:[tileB]},18);
  assert.equal(shifted.offset[1],state.offset[1]);
  assert.equal(shifted.scale,state.scale);
  assert.throws(()=>edit(data,{op:'layer',id:tileB,value:{opacity:23.5}}),/未改变/);
  assert.throws(()=>edit(data,{op:'layer',id:tileB,value:{opacity:101}}));
});

test('精修不能借工程效果传入对输出没有影响的参数',async()=>{
  const {templates}=await import('../src/effects.mjs');
  const plan={...spec,resources:{portable:[{hash:'a',effect:templates[0]}]}};
  const apply=params=>editProject(registry,plan,base,scene.id,18,[{op:'layer',id:tileB,value:{effect:{id:'a',params}}}]);
  assert.throws(()=>apply({seed:18}),/seed/);
  assert.equal(bound(apply({strength:.4}).values).graph.nodes.get(tileB).effects.at(-1).strength,.4);
});
