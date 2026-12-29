import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {barriers,frameReady,inspect,soundReady} from '../src/ready.ts';

class Clip extends EventTarget {
  duration=120;
  readyState=4;
  seeking=false;
  time=0;
  pause(){}
  get currentTime(){return this.time;}
  set currentTime(value){
    this.time=value;
    this.readyState=1;
    this.seeking=true;
  }
  emit(name){this.dispatchEvent(new Event(name));}
}

function fixture(t) {
  const clip=new Clip();
  const previous=globalThis.Audio;
  globalThis.Audio=class {constructor(){return clip;}};
  t.after(()=>{if(previous) globalThis.Audio=previous; else delete globalThis.Audio;});
  return {clip,seek:(seconds,signal=new AbortController().signal,loop=false)=>
    soundReady(t.name,'music.mp3',seconds,signal,loop)};
}

test('SVG probes are local to the supplied immutable snapshot, bounded and still decoded every time',async t=>{
  const previous=globalThis.Image;
  t.after(()=>{if(previous)globalThis.Image=previous;else delete globalThis.Image;});
  let created=0,decoded=0;
  globalThis.Image=class {constructor(){created++;}async decode(){decoded++;}};
  const cache=new Map();
  async function frame(href,entries){
    const ready=frameReady(new AbortController().signal,200);
    inspect({querySelectorAll:q=>q==='svg image'?[{href:{baseVal:href}}]:[]},0,30,new AbortController().signal,
      ready.layer('image'),entries);
    await ready.publish();
  }
  const fonts=globalThis.document;
  globalThis.document={fonts:{ready:Promise.resolve()}};
  t.after(()=>{if(fonts)globalThis.document=fonts;else delete globalThis.document;});
  for(const entries of [cache,cache,new Map(),undefined])await frame('/assets/photo.png',entries);
  assert.deepEqual([created,decoded],[3,4]);
  for(let i=0;i<20;i++)await frame('/assets/'+i+'.png',cache);
  assert.equal(cache.size,16);assert(!cache.has('/assets/photo.png'));
  await frame('blob:ephemeral',cache);assert(!cache.has('blob:ephemeral'));
});

test('旧 seeked 不能提前完成第 10 秒的定位',async t=>{
  const {clip,seek}=fixture(t);
  const pending=seek(10);
  clip.emit('seeked');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(clip.currentTime,10);
  assert.equal(getEventListeners(clip,'seeked').length,1);
  clip.readyState=4;
  clip.emit('canplay');
  assert.equal(getEventListeners(clip,'seeked').length,1);
  clip.seeking=false;
  clip.emit('seeked');
  await pending;
  assert.equal(getEventListeners(clip,'canplay').length,0);
});

test('取消后复用音频，无须再次触发 loadeddata',async t=>{
  const {clip,seek}=fixture(t);
  const controller=new AbortController();
  const first=seek(5,controller.signal);
  controller.abort(Error('定位已被替代'));
  await assert.rejects(first,/定位已被替代/);
  assert.equal(getEventListeners(clip,'seeked').length,0);
  const next=seek(10);
  assert.equal(clip.currentTime,10);
  clip.seeking=false;
  clip.emit('seeked');
  clip.readyState=3;
  clip.emit('canplay');
  await next;
});

test('保留音频结束、循环、定位偏差与读取错误处理',async t=>{
  const {clip,seek}=fixture(t);
  await seek(120);
  assert.equal(clip.currentTime,0);
  const pending=seek(130,undefined,true);
  assert.equal(clip.currentTime,10);
  clip.time=11;
  clip.seeking=false;
  clip.readyState=4;
  clip.emit('seeked');
  await assert.rejects(pending,/媒体定位未完成/);
  const failed=seek(12);
  clip.error={message:'解码失败'};
  clip.emit('error');
  await assert.rejects(failed,/解码失败/);
  assert.equal(getEventListeners(clip,'seeked').length,0);
});

test('视频首次加载后等待目标帧，旧事件不能解除等待',async ()=>{
  const clip=new Clip();
  clip.readyState=0;
  clip.getAttribute=()=> 'video.mp4';
  const element={querySelectorAll:selector=>selector==='video,audio'?[clip]:[]};
  const controller=new AbortController();
  const {wait,finish}=barriers(controller.signal,1000);
  inspect(element,30,30,controller.signal,(name,task)=>wait('video',name,task));
  clip.readyState=1;
  clip.emit('loadedmetadata');
  await Promise.resolve();
  assert.equal(clip.currentTime,30.25/30);
  clip.emit('seeked');
  await Promise.resolve();
  clip.seeking=false;
  clip.readyState=2;
  clip.emit('loadeddata');
  await finish();
});

test('桌面文件通道在素材完成后才调用图片解码',async t=>{
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const oldReady=globalThis.__vidbricksAssetReady;
  const oldDocument=globalThis.document;
  let decoded=false,materialized=false;
  globalThis.__vidbricksAssetReady=()=>pending;
  globalThis.document={fonts:{ready:Promise.resolve()}};
  const image={getAttribute:()=>'/assets/photo.png',decode:async()=>{decoded=true;assert.equal(materialized,true);}};
  const element={querySelectorAll:selector=>selector==='img'?[image]:[]};
  t.after(()=>{
    if(oldReady)globalThis.__vidbricksAssetReady=oldReady;else delete globalThis.__vidbricksAssetReady;
    if(oldDocument)globalThis.document=oldDocument;else delete globalThis.document;
  });
  const controller=new AbortController();
  const ready=frameReady(controller.signal,1000);
  inspect(element,0,30,controller.signal,ready.layer('photo'));
  await Promise.resolve();
  assert.equal(decoded,false);
  materialized=true;
  release();
  await ready.publish();
  assert.equal(decoded,true);
});

test('桌面文件通道在素材完成后才启动媒体定位',async t=>{
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const oldReady=globalThis.__vidbricksAssetReady;
  const oldDocument=globalThis.document;
  globalThis.__vidbricksAssetReady=()=>pending;
  globalThis.document={fonts:{ready:Promise.resolve()}};
  const clip=new Clip();
  clip.getAttribute=()=>'/assets/music.mp3';
  const element={querySelectorAll:selector=>selector==='video,audio'?[clip]:[]};
  t.after(()=>{
    if(oldReady)globalThis.__vidbricksAssetReady=oldReady;else delete globalThis.__vidbricksAssetReady;
    if(oldDocument)globalThis.document=oldDocument;else delete globalThis.document;
  });
  const controller=new AbortController();
  const {wait,finish}=barriers(controller.signal,1000);
  inspect(element,0,30,controller.signal,(name,task)=>wait('media',name,task));
  await Promise.resolve();
  assert.equal(clip.time,0);
  release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(clip.time,0.25/30);
  clip.seeking=false;
  clip.readyState=4;
  clip.emit('seeked');
  await finish();
});

test('就绪超时保留素材上下文，取消后清理监听器',async t=>{
  const {clip,seek}=fixture(t);
  const controller=new AbortController();
  const {wait,finish}=barriers(controller.signal,10);
  wait('audio:bgm','music.mp3',seek(10,controller.signal));
  await assert.rejects(finish(),/audio:bgm .*music\.mp3 .*就绪超时/);
  controller.abort();
  for(const name of ['seeked','error','loadeddata','canplay','timeupdate'])
    assert.equal(getEventListeners(clip,name).length,0);
});

test('预读不阻塞当前视频帧，切换后仍须等待指定时间就绪',async()=>{
  const clip=new Clip();
  let offset=1;
  clip.getAttribute=()=> 'video.mp4';
  clip.parentElement={hasAttribute:name=>name==='data-vb-ahead'&&offset>0,dataset:{vbAhead:'1'}};
  const element={querySelectorAll:selector=>selector==='video,audio'?[clip]:[]};
  const first=new AbortController(),second=new AbortController();
  inspect(element,10,30,first.signal,()=>assert.fail('预读不可阻塞当前帧'));
  assert.equal(clip.currentTime,11.25/30);
  first.abort();
  offset=0;
  const {wait,finish}=barriers(second.signal,1000);
  inspect(element,11,30,second.signal,(name,task)=>wait('video',name,task));
  assert.equal(getEventListeners(clip,'seeked').length,1);
  clip.readyState=3;
  clip.seeking=false;
  clip.emit('seeked');
  await finish();
  assert.equal(getEventListeners(clip,'seeked').length,0);
});

test('暂停回看保留的视频不跟随当前帧定位，重新显示时检查目标时间',async()=>{
  const clip=new Clip();
  clip.time=2;
  clip.getAttribute=()=> 'video.mp4';
  let held=true;
  clip.parentElement={hasAttribute:name=>name==='data-vb-held'&&held,dataset:{}};
  const element={querySelectorAll:selector=>selector==='video,audio'?[clip]:[]};
  const {signal}=new AbortController();
  inspect(element,30,30,signal,()=>assert.fail('保留帧不可阻塞当前帧'));
  assert.equal(clip.currentTime,2);
  held=false;
  const {wait,finish}=barriers(signal,1000);
  inspect(element,40,30,signal,(name,task)=>wait('video',name,task));
  assert.equal(clip.currentTime,40.25/30);
  clip.readyState=3;
  clip.seeking=false;
  clip.emit('seeked');
  await finish();
});

test('SVG 缺图和已取消的组件准备不能发布画面',async t=>{
  const old=globalThis.Image;
  t.after(()=>{if(old)globalThis.Image=old;else delete globalThis.Image;});
  globalThis.Image=class {decode(){return Promise.reject(Error('缺图'));}};
  const controller=new AbortController(),{signal}=controller;
  const ready=frameReady(signal,100);
  inspect({querySelectorAll:q=>q==='svg image'?[{href:{baseVal:'missing.svg'}}]:[]},0,30,signal,ready.layer('badge'));
  await assert.rejects(ready.publish(),/badge.*missing.svg.*缺图/);
  controller.abort(Error('定位失效'));
  const late=frameReady(signal,100);
  late.layer('badge')('纹理',new Promise(()=>{}));
  await assert.rejects(late.publish(),/定位失效/);
  assert.equal(getEventListeners(signal,'abort').length,0);
});
