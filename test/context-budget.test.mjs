import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {layerRequest} from '../src/layer-api.mjs';

const root=fileURLToPath(new URL('../starter/',import.meta.url));
const read=options=>layerRequest(root,{composition:'LayeredScene',frame:12,...options});
const bytes=value=>Buffer.byteLength(JSON.stringify(value));

test('图层定位、翻页与详情保持同一版本、层级和顺序',()=>{
  const full=read(),summary=read({summary:true}),title=read({query:'SCENE:TITLE'});
  assert.equal(full.revision,summary.revision);
  assert.equal(title.revision,full.revision);
  assert.deepEqual(title.rows,full.rows.filter(n=>n.id==='scene:title'));
  assert.equal(title.total,1);
  assert.deepEqual(summary.rows.map(n=>n.id),full.rows.map(n=>n.id));
  for(const [i,{keyCount,...fields}] of summary.rows.entries()){
    assert.equal(keyCount,full.rows[i].keys?.length??0);
    for(const key of Object.keys(fields))assert.deepEqual(fields[key],full.rows[i][key]);
    assert(!('keys' in fields||'props' in fields||'content' in fields));
  }
  assert.deepEqual(read({query:'scene:',offset:1,limit:2}).rows,read({query:'scene:'}).rows.slice(1,3));
  assert.equal(read({query:'absent'}).total,0);
  assert.throws(()=>read({limit:0}),/参数/);
  assert.throws(()=>read({selectedOnly:true}),/在线/);
  assert(bytes(summary)<bytes(full));
  assert(bytes(title)<bytes(full)/2);
  console.log({full:bytes(full),summary:bytes(summary),title:bytes(title)});
});

test('差量预览逐行等于完整预览的变化，结构动作回退完整树',()=>{
  const full=read(),revision=full.revision;
  const operations=[{op:'move',id:'scene:title',value:[20,0]}];
  const preview=read({revision,operations});
  const delta=read({revision,operations,changesOnly:true});
  assert.equal(delta.changesOnly,true);
  assert.equal(delta.total,full.rows.length);
  assert.deepEqual(delta.rows,preview.rows.filter((n,i)=>JSON.stringify(n)!==JSON.stringify(full.rows[i])));
  const action={revision,action:'front',ids:['scene:title']};
  assert.deepEqual(read({...action,changesOnly:true}),read(action));
  assert.deepEqual(read(),full);
});

test('旧精修入口读取真实源帧，遵守动画、结构保护和小数精度',async t=>{
  const {suggestRefinement}=await import('../src/refine-ai.mjs');
  const {readRefinement}=await import('../src/refine-store.mjs');
  const {readProjectManifest}=await import('../src/content-project.mjs');
  const {editLayers}=await import('../src/layers.mjs');
  const scene=readProjectManifest(root).compositions[0],id='cards:a:tile';
  const saved=readRefinement(root),keys=[0,24].map(f=>({f,x:f+.25,y:2.5,opacity:50,scale:75.25,ease:'linear'}));
  const run=(op,value,protect=[])=>suggestRefinement({root,signal:t.signal,body:{
    revision:saved.revision,composition:scene.id,instruction:'调整目标层',frame:12,
    values:editLayers(scene,saved.values,{[id]:{keys,protect}})
  },request:async({prompt})=>{
    const data=JSON.parse(prompt.split('Catalog (data): ')[1].split('\n')[0]);
    const target=data.objects.find(o=>o.id===id);
    assert.deepEqual(target.offset,[12.25,2.5]);
    assert.equal(target.scale,75.25);
    assert.deepEqual(target.protect,protect);
    return JSON.stringify({operations:[{id,op,value}]});
  }});
  const result=await run('scale',80.5);
  const key=result.values.layers[scene.id].edits[id].keys.find(k=>k.f===12);
  assert.deepEqual([key.scale,key.x,key.y,key.opacity],[80.5,12.25,2.5,50]);
  await assert.rejects(run('move',[1,0],['animation']),/动画已保护/);
  await assert.rejects(run('arrange',{action:'delete'},['structure']),/结构已保护/);
  assert.deepEqual(readRefinement(root),saved);
});
