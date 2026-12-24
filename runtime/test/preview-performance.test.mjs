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

test('video proxy keeps original sampled pixels, evicts by byte size, drops stale idle work',async t=>{
  const {videoProxies}=await import('../src/video-proxy.ts');
  const globals=['requestIdleCallback','createImageBitmap'];
  for(const key of globals){
    const old=globalThis[key];
    t.after(()=>{if(old===undefined)delete globalThis[key];else globalThis[key]=old;});
  }
  const idle=[],closed=[];
  globalThis.requestIdleCallback=run=>idle.push(run);
  globalThis.createImageBitmap=async v=>{
    const time=v.currentTime;
    return {width:v.videoWidth,height:v.videoHeight,close:()=>closed.push(time)};
  };
  const proxy=videoProxies(1920*1080*4);
  const video={videoWidth:1920,videoHeight:1080,duration:10,currentTime:1,readyState:4,getAttribute:()=>'/a'};
  assert(!proxy.read('/a',1));
  proxy.warm(video,1);
  assert(!proxy.read('/a',1));
  await idle.shift()();
  assert.equal(proxy.read('/a',1).width,1920);
  assert(!proxy.read('/a',1.01));
  video.currentTime=2;
  proxy.warm(video,2);
  await idle.shift()();
  assert.deepEqual(closed,[1]);
  assert(!proxy.read('/b',2));
  assert.deepEqual(closed,[1,2]);
  proxy.read('/a',2);
  proxy.warm(video,2);
  proxy.reset();
  await idle.shift()();
  assert(!proxy.read('/a',2));
  video.videoWidth=320;video.videoHeight=180;
  proxy.warm(video,2);
  assert.equal(idle.length,0);
});

test('interactive base reuse keeps live hit areas and discards textures on document change',async()=>{
  let full=0,background=0,restores=0;
  const ctx={reset(){},getImageData(){return {data:[1,2,3,255]};},putImageData(){restores++;}};
  const canvas={width:1,height:1,dataset:{},getContext:()=>ctx};
  const row={id:'tile'};
  const prepare=({frame})=>({draw(){full++;},hitAreas:{tile:[{left:frame,top:0,width:1,height:1}]},
    staticBase:{key:'solid',draw(){background++;},overlay(canvas,restore){restore(canvas.getContext('2d'));}}});
  const epoch={};
  for(const [frame,interactiveEpoch] of [epoch,epoch,epoch,{},undefined].entries()){
    await paintLayers(canvas,prepare,[{row,input:{}}],frame,30,new AbortController().signal,false,new Map(),
      {width:1,height:1,scale:1,interactiveEpoch});
    assert.equal(row.hitAreas[0].left,frame);
  }
  assert.deepEqual([full,background,restores],[3,1,2]);
});

test('unclipped preview copies only verified opaque textures and falls back on loss or pixel mismatch',async t=>{
  const {paintLayers}=await import('../src/canvas-layers.ts?texture');
  let lost,blits=0,writes=0,mismatch=false;
  for(const key of ['document','OffscreenCanvas']){
    const old=globalThis[key];
    t.after(()=>{if(old===undefined)delete globalThis[key];else globalThis[key]=old;});
  }
  globalThis.document={createElement:()=>({getContext:()=>({
    getExtension:name=>name==='WEBGL_debug_renderer_info'?{}:null,getParameter:()=>'Hardware'
  })})};
  globalThis.OffscreenCanvas=class{
    getContext(){return {putImageData(){},isContextLost:()=>false};}
    addEventListener(event,fn){if(event==='contextlost')lost=fn;}
  };
  let copying=false;
  const ctx={reset(){copying=false;},drawImage(){copying=true;blits++;},
    getImageData(){return {data:[mismatch&&copying?0:1,2,3,255]};},putImageData(){writes++;},
    save(){},resetTransform(){},restore(){}};
  const canvas={width:1,height:1,dataset:{},getContext:()=>ctx};
  const prepare=()=>({draw(){},staticBase:{key:'opaque',unclipped:true,draw(){},overlay(canvas,restore){restore(ctx);}}});
  const pass=interactiveEpoch=>paintLayers(canvas,prepare,[],0,30,new AbortController().signal,false,new Map(),
    {width:1,height:1,scale:1,interactiveEpoch});
  const a={},b={};
  await pass(a);await pass(a);
  assert.deepEqual([blits,writes],[2,0]);
  lost();await pass(a);
  assert.deepEqual([blits,writes],[2,1]);
  mismatch=true;
  await pass(b);await pass(b);
  assert.deepEqual([blits,writes],[3,2]);
});

test('export seeks reserve the exact sampled times through holds, trims, jumps and cuts',async()=>{
  const {exportSlots}=await import('../src/preview-buffer.ts');
  const samples=new Map([[2,17],[4,15],[6,15],[8,3],[10,8]]);
  const first=exportSlots(undefined,17,30,[2,4,6,8],at=>samples.get(at));
  assert.deepEqual(first,{slot:0,slots:[0,1,2],offsets:[0,-2,-14]});
  const last={...first,elements:new Map([17,15,3].map((time,k)=>[k,{
    readyState:3,seeking:k===1,currentTime:(time+.25)/30
  }]))};
  const next=exportSlots(last,15,30,[6,8,10],at=>samples.get(at));
  assert.deepEqual(next,{slot:1,slots:[1,2,0],offsets:[0,-12,-7]});
  assert.deepEqual(exportSlots(last,3,30,[12,10],at=>samples.get(at)).offsets,[0]);
});

test('export video replacements prefetch one exact source and invalidate on crop, cut or close',async t=>{
  const {script}=await bundle('src/media-frames.ts');
  const {frameDecoder}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'));
  const previous=globalThis.document;
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  let number=0,fail=false;
  globalThis.document={createElement:name=>name==='video'?{
    readyState:4,duration:90,videoWidth:640,videoHeight:360,pause(){},getAttribute(){return this.src;},removeAttribute(){},load(){}
  }:{getContext:()=>({drawImage(){}}),toBlob(done){number++;done(fail?null:{number,width:this.width});fail=false;}}};
  const decoder=frameDecoder(),signal=new AbortController().signal;
  const get=async(at,next,zoom=100,asset='a.mp4')=>{
    const visual={row:{id:'layer',mediaOverride:true},input:{asset,width:640,height:360,mediaFrame:at,crop:{zoom}}};
    const [[,blob]]=await decoder.exportSample([visual],30,signal,4000,()=>next===undefined?undefined:{asset,mediaFrame:next});
    await new Promise(resolve=>setImmediate(resolve));
    return blob.number;
  };
  assert.equal(await get(0,2),1);assert.equal(number,2);
  assert.equal(await get(2,2),2);assert.equal(number,2);
  assert.equal(await get(2,4,110),3);assert.equal(number,4);
  assert.equal(await get(4,6,110,'b.mp4'),5);
  decoder.close();
  assert.equal(await get(6,7,110,'b.mp4'),7);
  fail=true;
  assert.equal(await get(7,8,110,'b.mp4'),8);
  assert.equal(await get(8,undefined,110,'b.mp4'),10);
});
