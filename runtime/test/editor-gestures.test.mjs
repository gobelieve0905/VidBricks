import {test} from 'node:test';
import assert from 'node:assert/strict';
import {editLayers,layerGraph,sourceToFrame,interpolateCurve} from '../../src/layers.mjs';
import {snapGeometry} from '../src/editor/snapping.mjs';
import {handles,keySelection,offsetKeys,retime} from '../src/editor/keyframes.mjs';
import {trackEdit} from '../src/editor/track-edit.mjs';

const scene={id:'Demo',duration:120,animationVersion:1,width:640,height:360,objects:[
  {id:'group',name:'Group',component:'Group',group:true,pivot:[150,150]},
  {id:'tile',name:'Tile',component:'Tile',parentId:'group',pivot:[150,150],link:'linked'},
  {id:'sound',name:'Cue',component:'Cue',audio:true,related:true,link:'linked',anchor:'tile',
    pivot:[0,0],from:10,to:20},
  {id:'other',name:'Other',component:'Tile',pivot:[320,180],from:35,to:75}
]};
const values={positions:{},scales:{}};
function edit(data,ids,options){
  const graph=layerGraph(scene,data);
  return trackEdit({graph,scene,values:data,ids,row:graph.nodes.get(ids[0]),frame:55,range:[0,120],...options});
}

test('canvas snapping excludes moving descendants and preserves the screen tolerance',()=>{
  const graph=layerGraph(scene,values);
  const rects=new Map([
    ['tile',{left:100,top:100,width:100,height:100}],
    ['other',{left:220,top:100,width:25,height:25}]
  ]);
  const {axis}=snapGeometry(graph,rects,['group'],scene);
  assert.equal(axis('x',3,5),undefined);
  assert.deepEqual(axis('x',16,5),{target:220,delta:20});
  assert.equal(axis('x',16,5/2),undefined);
});

test('moving a group, its child and a linked cue applies just one shift',()=>{
  const sample=edit(values,['group','tile','sound']);
  const {changes,guide}=sample(34*5,5,true);
  assert.deepEqual(changes,{group:{shift:35}});
  assert.equal(guide,35);
  const graph=layerGraph(scene,editLayers(scene,values,changes));
  assert.equal(graph.nodes.get('tile').start,35);
  // Adaptive timing compresses the action into the remaining 85 frames.
  assert.equal(graph.nodes.get('sound').start,sourceToFrame(graph.nodes.get('tile'),10));
  assert.equal(sample(34*5,5,false).delta,34);
  assert.equal(sample(34*10,10,true).delta,34);
});

test('trim snaps to playhead and keeps a frame on either side of the cut',()=>{
  const trim=edit(values,['other'],{edge:'end'});
  assert.deepEqual(trim(-19*5,5,true).changes,{other:{out:55}});
  assert.deepEqual(trim(-100*5,5,true).changes,{other:{out:36}});
  assert.deepEqual(edit(values,['other'],{edge:'start'})(90*5,5,true).changes,{other:{in:74}});
});

test('retiming on a stretched clip keeps source order, values and interpolation',()=>{
  const key={f:20,x:10,y:15,scale:110,opacity:99,ease:[.2,0,.7,1]};
  const data=editLayers(scene,values,{tile:{out:60,timeMode:'stretch',keys:[key,{...key,f:70}]}});
  const sample=edit(data,['tile'],{key});
  assert.equal(sample(25*10,10,false).blocked,true);
  const result=sample(6*10,10,false);
  assert.deepEqual(result.changes.tile.keys[0],{...key,f:32});
  assert.equal(sourceToFrame(layerGraph(scene,data).nodes.get('tile'),32),result.at);
  assert.equal(key.f,20);
});

test('preset handles match the animation sampler before the user moves either handle',()=>{
  for(const ease of ['linear','in','out','smooth']){
    for(let i=0;i<=100;i++){
      const t=i/100;
      assert(Math.abs(interpolateCurve(t,ease)-interpolateCurve(t,handles(ease)))<.00001);
    }
  }
});

test('range selection, toggle and batch offsets keep selection local to the active layer',()=>{
  const keys=[5,15,35,50].map((f,i)=>({f,x:i*4,opacity:95+i}));
  const row={id:'a',offset:0,cutIn:0,cutOut:60,keys};
  const state=keySelection();
  state.choose(row,35);state.choose(row,5,{shiftKey:true});state.choose(row,15,{metaKey:true});
  const selected=state.selected(row);
  assert.deepEqual([...selected],[5,35]);
  assert.deepEqual(offsetKeys(keys,selected,'x',-2).map(k=>k.x),[-2,4,6,12]);
  assert.equal(offsetKeys(keys,selected,'opacity',4),undefined);
  assert.equal(retime(row,selected,10),undefined);
  const result=retime(row,selected,5);
  assert.deepEqual(result.map(k=>k.f),[10,15,40,50]);
  state.remap(row,result);
  assert.deepEqual([...state.selected(row)],[10,40]);
  state.sync({...row,id:'b'});
  assert.equal(state.selected(row).size,0);
  assert.deepEqual(keys.map(k=>k.f),[5,15,35,50]);
});

test('even spacing preserves endpoints, while noncontiguous moves cannot cross unselected keys',()=>{
  const keys=[10,15,30,70].map(f=>({f}));
  const row={id:'c',offset:5,cutIn:5,cutOut:80,keys};
  const selected=new Set(keys.map(k=>k.f));
  assert.deepEqual(retime(row,selected,0,true).map(k=>k.f),[10,30,50,70]);
  assert.equal(retime(row,selected,5),undefined);
  assert.equal(retime(row,new Set([10,15,70]),0,true),undefined);
});
