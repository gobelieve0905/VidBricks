import {test} from 'node:test';
import assert from 'node:assert/strict';
import {latestPreview,previewQuality} from '../src/editor/preview.mjs';
import {previewSlots} from '../src/preview-buffer.ts';
import {paintLayers} from '../src/canvas-layers.ts';

import {bundle} from '../build.mjs';

test('editor only: video frame LRU separates source, sample, crop, resolution and close',async t=>{
  const {script}=await bundle('src/media-frames.ts');
  const {frameDecoder}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'));
  const previous=globalThis.document;
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  let number=0;
  globalThis.document={createElement:name=>name==='video'?{
    readyState:4,duration:90,videoWidth:320,videoHeight:180,pause(){},getAttribute(){return this.src;},removeAttribute(){},load(){}
  }:{getContext:()=>({scale(){},drawImage(){}}),toBlob(done){done({number:++number,size:2*1024*1024,width:this.width});}}};
  const decoder=frameDecoder(true),signal=new AbortController().signal;
  const render=Object.assign(()=>{},{scalableMedia:true});
  async function get(mediaFrame,asset='a.mp4',scale=1,crop,source=decoder,painter=render){
    const input={asset,mediaFrame,width:320,height:180,crop};
    const [[,blob]]=await source.sample([{row:{id:'clip',mediaOverride:true},input,render:painter}],30,signal,4000,scale);
    return blob;
  }
  const first=await get(0);await get(1);assert.equal(await get(0),first);
  assert.equal((await get(0,'a.mp4',.5)).width,160);
  assert.equal((await get(0,'a.mp4',.5,undefined,decoder,()=>{})).width,320);
  assert.notEqual(await get(0,'a.mp4',1,{zoom:140}),first);
  assert.notEqual(await get(0,'b.mp4'),first);
  const again=await get(0);assert.notEqual(again,first);
  for(let i=1;i<=6;i++)await get(i);
  const evicted=await get(0);assert.notEqual(evicted,again);
  decoder.close();assert.notEqual(await get(0),evicted);
  const exact=frameDecoder();
  const full=await get(0,'a.mp4',.5,undefined,exact);assert.equal(full.width,320);
  assert.notEqual(await get(0,'a.mp4',.5,undefined,exact),full);
});

test('adaptive ceiling has hysteresis, respects manual quality, zoom and exact stills',()=>{
  const quality=previewQuality(),auto=()=>quality.scale('auto',.48,2,true);
  assert.equal(auto(),1);
  for(let i=0;i<3;i++)quality.sample(40,30);
  assert.equal(auto(),1);
  quality.sample(40,30);assert.equal(auto(),.75);
  for(let i=0;i<20;i++)quality.sample(24,60);
  assert.equal(auto(),.25);
  assert.equal(quality.scale('1',.1,1,true),1);
  assert.equal(quality.scale('auto',1,1,true),1);
  assert.equal(quality.scale('.5',.9,2,false),1);
  for(let i=0;i<45;i++)quality.sample(3,60);
  assert.equal(auto(),.5);
  quality.reset();assert.equal(auto(),1);
});

test('only the latest pending move runs, and a finished gesture cannot drain a later gesture',async()=>{
  const calls=[],wait=[];
  const q=latestPreview(at=>{calls.push(at);const p=Promise.withResolvers();wait.push(p);return p.promise;});
  const first=q.move(10);
  q.move(20);q.move(30);q.move(0);
  assert.deepEqual(calls,[10]);
  wait[0].resolve();await Promise.resolve();assert.deepEqual(calls,[10,0]);
  q.move(8);q.cancel();
  const second=q.move(4);q.move(12);
  wait[1].resolve();await first;assert.deepEqual(calls,[10,0,4]);
  wait[2].resolve();await Promise.resolve();wait[3].resolve();await second;
  assert.deepEqual(calls,[10,0,4,12]);
});

test('only opted-in interactive painters resize, retaining logical bounds and restoring exact pixels',async()=>{
  const scales=[],calls=[];
  const ctx={reset(){},scale(x,y){scales.push([x,y]);}};
  const canvas={width:1280,height:720,dataset:{},style:{},getContext:()=>ctx};
  const layer={row:{id:'item'},input:{}};
  const run=(scalable,scale,cache=false)=>paintLayers(canvas,({width,height})=>({scalable,
    bounds:{item:{left:0,top:0,width,height}},draw(node){calls.push([width,height,node.width,node.height]);}
  }),[layer],8,30,new AbortController().signal,cache,new Map(),{width:1280,height:720,scale});
  await run(true,.5);assert.equal(canvas.style.width,'1280px');assert.equal(layer.row.hitBox.width,1280);
  await run(false,.25);assert.equal(canvas.style.width,'');
  await run(true,.75);await run(true,1);await run(true,.5,true);
  assert.deepEqual(calls.map(row=>row.slice(2)),[[640,360],[1280,720],[960,540],[1280,720],[1280,720]]);
  assert(calls.every(([w,h])=>w===1280&&h===720));
  assert.deepEqual(scales,[[.5,.5],[.75,.75]]);
});

test('reverse and remapped neighbours use source samples, never an unfinished live decoder or a fourth slot',()=>{
  const video=frame=>({currentTime:(frame+.25)/30,readyState:3,seeking:false});
  const last={frame:20,slot:0,slots:[0,1,2],elements:new Map([[0,video(40)],[1,video(38)],[2,video(42)]])};
  const reverse=previewSlots(last,19,38,30,false,at=>2*at);
  assert.deepEqual(reverse,{slot:1,slots:[1,0,2],ahead:-2});
  assert.equal(previewSlots(last,21,42,30,true,()=>undefined).ahead,undefined);
  last.elements.get(2).seeking=true;
  const live=previewSlots(last,21,42,30,true,at=>at*2);
  assert.equal(live.slot,0);assert.equal(live.ahead,2);
  const jump=previewSlots(last,4,8,30,false,()=>assert.fail('must not speculate on long jumps'));
  assert.equal(jump.slots.length,3);assert.equal(jump.ahead,undefined);
  assert.equal(previewSlots(undefined,4,8,30,false,()=>undefined).slot,0);
});
