import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash,saveJson} from '../../src/files.mjs';
import {fixture,example} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {captureBaseline,verifyBaseline} from '../creation-baseline.mjs';
import {replaceScene} from '../src/story.mjs';
import {prepare,still} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {verifyEvents} from '../creation-verification.mjs';

// Only compare immutable local fixture reads. Never memoize adoption checks.
const signature=(base,manual,frame,assertions)=>hash(JSON.stringify([base,manual,frame,assertions]));
test('T10.3 重复抽帧仅在依赖一致时复用，过期与失败均不写入缓存',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-readback-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root,false);
  const {scene}=compileScene(example(false),{...body,files:body.media,brief:''});
  body.doc=replaceScene(body.doc,body.id,scene);
  saveJson(path.join(root,'vidbricks-project.json'),body.doc.manifest);
  saveJson(path.join(root,'vidbricks-refine.json'),body.doc.values);
  const base=captureBaseline(root,body,body.media);
  const snapshot=await prepare({directory:root});
  const cache=new Map();
  let reads=0;
  async function evaluate(frame,reuse,signal,assertions={}){
    signal.throwIfAborted();
    verifyBaseline(root,base,body);
    const key=signature(base,{},frame,assertions);
    const events=verifyEvents(scene,body.doc.values,assertions);
    const audio=await mixAudio(snapshot,{signal});
    signal.throwIfAborted();
    let image=reuse&&cache.get(key);
    if(!image){
      reads++;
      image=await still(snapshot,frame);
      signal.throwIfAborted();
      verifyBaseline(root,base,body);
      if(reuse)cache.set(key,image);
    }
    return {image:hash(image),audio:hash(Buffer.from(audio.buffer)),events};
  }
  const signal=AbortSignal.timeout(60000);
  const start=performance.now();
  const original=await evaluate(60,false,signal);
  const cold=performance.now();
  assert.deepEqual(await evaluate(60,true,signal),original);
  const warm=performance.now();
  assert.deepEqual(await evaluate(60,true,signal),original);
  console.log('读回 ms 禁用、首次、复用',[cold-start,warm-cold,performance.now()-warm].map(Math.round));
  assert.equal(reads,2);
  const key=signature(base,{},60,{});
  for(const changed of [{revision:2},{resources:'changed'},{doc:{...base.doc,values:{positions:{'gel-1':[2,3]}}}}])
    assert.notEqual(signature({...base,...changed},{},60,{}),key);
  assert.notEqual(signature(base,{locked:true},60,{}),key);
  assert.notEqual(signature(base,{},61,{}),key);
  assert.notEqual(signature(base,{},60,{rules:['new']}),key);
  await assert.rejects(evaluate(61,true,AbortSignal.abort()),{name:'AbortError'});
  fs.copyFileSync(path.join(root,'public/gel-1.svg'),path.join(root,'public/gel-0.svg'));
  for(const reuse of [true,false])await assert.rejects(evaluate(60,reuse,signal),/素材或绘制脚本已变化/);
  assert.equal(cache.size,1);
});
