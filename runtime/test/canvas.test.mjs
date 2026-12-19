import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planes,paintLayers} from '../src/canvas-layers.ts';
import {loadArt} from './build.mjs';
import {schema} from '../src/schema.mjs';
import {extendCatalog} from '../src/catalog.mjs';
import {bindScene} from '../src/contract.mjs';
import {audioScene} from './fixtures.mjs';

const canvas={width:100,height:100,getContext:()=>({reset(){}})};
const sample=()=>({input:{color:'green'},row:{id:'a'}});
const box={left:10,top:20,width:40,height:36};

test('canvas planes preserve DOM stacking and painter boundaries',()=>{
  const a={canvas:true,render:()=>{}},b={canvas:true,render:()=>{}},c={render:a.render};
  assert.deepEqual(planes([a,a,b,a,c,c,a]).map(group=>group.length),[2,1,1,1,1,1]);
  assert.deepEqual(planes([]),[]);
});

test('only the current frame may draw after loading and bounds never enter the saved document',async()=>{
  const layer=sample(),c=new AbortController(),drawn=[];
  let done;
  const pending=paintLayers(canvas,()=>new Promise(resolve=>{done=resolve;}),[layer],12,30,c.signal);
  c.abort();
  done({draw:()=>drawn.push(12),bounds:{a:box}});
  await assert.rejects(pending,/abort/i);
  assert.equal(layer.row.hitBox,undefined);
  const next=new AbortController();
  await paintLayers(canvas,({frame,layers})=>{
    assert.equal(layers[0].color,'green');
    return {draw:target=>{assert.equal(target,canvas);drawn.push(frame);},bounds:{a:box}};
  },[layer],21,30,next.signal);
  assert.deepEqual(drawn,[21]);
  assert.deepEqual(layer.row.hitBox,box);
  assert.deepEqual(layer.input,{color:'green'});
  await assert.rejects(paintLayers(canvas,()=>({draw(){},bounds:{a:{...box,width:-1}}}),[layer],2,30,next.signal),/选区/);
  await assert.rejects(paintLayers(canvas,()=>({async draw(){}}),[layer],2,30,next.signal),/同步/);
});

test('custom painters have per-frame pivots, retained anchors and audio groups without a fake media file',async()=>{
  const scene=structuredClone(audioScene);
  scene.objects.push({id:'sound',name:'音频',audio:true,group:true,component:'Group',pivot:[0,0]},
    {id:'a',name:'主层',component:'CanvasArt',pivot:[10,10],from:0,to:3},
    {id:'b',name:'附属',component:'CanvasArt',pivot:[10,10],from:0,to:10});
  scene.objects.find(n=>n.id==='fx').parentId='sound';
  const paint=()=>{};
  paint.pivot=(_,time)=>[time+1,15];
  const manifest={art:'src/draw.jsx',components:[{renderer:'canvas',name:'CanvasArt',version:1,props:{},content:{}}]};
  const registry=extendCatalog((await loadArt()).default,manifest,{CanvasArt:paint});
  const selected=bindScene(registry,scene,{});
  const {visuals,cues}=selected.frame(4);
  assert.equal(cues.length,0);assert.equal(visuals.length,1);
  assert.equal(visuals[0].canvas,true);
  assert.deepEqual(visuals[0].row.tr.pivot,[5,15]);
  assert.equal(visuals[0].input.nodes.get('a').visible,false);
  assert.equal(selected.frame(51).cues[0].id,'fx');
  scene.objects.find(n=>n.id==='sound').component='Tile';
  assert.throws(()=>bindScene(registry,scene,{}),/音轨类型/);
  manifest.components[0].renderer='unknown';
  assert.throws(()=>schema(manifest),/绘制方式/);
});

test('export reuses only explicitly keyed opaque bases and always draws the overlay',async()=>{
  let full=0,base=0,overlay=0,restored=0,key='still',alpha=255;
  const ctx={reset(){},getImageData:(x,y,width,height)=>({width,height,data:[1,2,3,alpha]}),
    putImageData(){restored++;}};
  const target={width:1,height:1,getContext:()=>ctx};
  const prepare=()=>({draw(){full++;},staticBase:{key,draw(){base++;},
    overlay(canvas,restore){restore(canvas.getContext('2d'));overlay++;}}});
  const paint=(cache=true,painter=prepare)=>paintLayers(target,painter,[sample()],0,30,new AbortController().signal,cache);
  await paint(false);
  await paint();await paint();await paint();
  assert.deepEqual([full,base,overlay,restored],[2,1,2,2]);
  target.width=2;
  await paint();await paint();
  assert.equal(base,2);
  key='changed';
  await paint();
  alpha=128;
  await paint();
  assert.deepEqual([full,base,overlay,restored],[5,3,3,3]);
  await paint(true,()=>prepare());
  assert.equal(full,6);
});

test('shared painters expose separate particle areas for the current frame',async()=>{
  const a=sample(),b=sample();
  b.row.id='b';
  const other={...box,left:60};
  await paintLayers(canvas,()=>({draw(){},hitAreas:{a:[box,other],b:[]}}),[a,b],12,30,new AbortController().signal);
  assert.deepEqual(a.row.hitAreas,[box,other]);
  assert.deepEqual(b.row.hitAreas,[]);
  assert.deepEqual(a.row.hitBox,{...box,width:90});
  assert.equal(b.row.hitBox,undefined);
  await paintLayers(canvas,()=>({draw(){},hitAreas:{a:[box,other]},bounds:{a:box}}),[a],13,30,new AbortController().signal);
  assert.deepEqual(a.row.hitBox,box);
  assert.deepEqual(a.input,{color:'green'});
});
