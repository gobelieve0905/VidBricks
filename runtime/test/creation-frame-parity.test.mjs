import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {saveJson,readJson} from '../../src/files.mjs';
import register from '../../test/legacy/studio-generation-tools.mjs';
import {fixture} from './creation-case.mjs';

function setup(t,config={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-frame-parity-'));
  const previous=process.cwd();
  t.after(()=>{
    process.chdir(previous);
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  const {id,settings,doc,media}=fixture(root);
  doc.manifest.compositions[0].timing.events=[];
  process.chdir(root);
  saveJson('vidbricks-project.json',doc.manifest);
  const files=media.filter(f=>f.path!=='gel-2.svg').map(f=>({...f,required:f.path==='gel-1.svg'}));
  saveJson('.studio.json',{id,settings,files,author:true,brief:'三秒动画',...config});
  const tools=new Map(),signal=AbortSignal.timeout(90000);
  register({registerTool:tool=>tools.set(tool.name,tool)});
  return (name,args={},stop=signal)=>tools.get(name).execute(name,args,stop);
}
const orb={id:'orb',kind:'image',path:'gel-1.svg',pivot:[200,150],size:[98,104],keys:[{f:0,x:0},{f:89,x:160}]};
const cue={id:'cue',kind:'audio',path:'hit.wav',from:21};
const pick=(call,frames)=>call('video_pick',{source:'draft',frames});

test('整片预检给出单位提示，后台检查与新稿可并行，旧票据不能发布或覆盖新稿',async t=>{
  const call=setup(t);
  saveJson('scene.json',{objects:[{...orb,keys:orb.keys.map(k=>({...k,opacity:.95}))}]});
  const preflight=await call('video_check',{render:false});
  assert.match(preflight.details.warnings.join(' '),/0\.95%/);
  assert.equal(preflight.details.final,false);
  const start=async()=>JSON.parse((await call('video_verify',{background:true})).content[0].text).ticket;
  saveJson('scene.json',{objects:[orb]});
  const old=await start();
  assert(old);
  const next={objects:[{...orb,pivot:[265,171]}]};
  saveJson('scene.json',next);
  await assert.rejects(call('video_verify',{ticket:old}),/过期/);
  const seen=await pick(call,[37]);
  const ticket=await start();
  assert.notEqual(ticket,old);
  const verified=await call('video_verify',{ticket,waitMs:45000});
  assert.equal(verified.details.revision,seen.details.revision);
  assert.equal(readJson('.inspected.json').report.revision,seen.details.revision);
  assert.deepEqual(readJson('scene.json'),next);
});

test('Pi 自选的帧和音频对应整片验收版本，音轨修改使旧帧证据失效',async t=>{
  const call=setup(t,{casualAd:true,finalAudio:true,autoSound:false,brief:'动画，只要音效'});
  saveJson('scene.json',{objects:[orb,cue],soundtrack:'authored'});
  const picked=await pick(call,[31,37]);
  const detail=await call('video_frames',{frames:[63],crop:{x:150,y:90,width:250,height:120}});
  const solo=await call('video_frames',{frames:[49],layer:'orb'});
  const mix=await call('video_audio',{from:20,to:24});
  assert.equal(mix.details.levels[0][1],0);
  assert(mix.details.levels[1][1]>0);
  assert(!fs.existsSync('.inspected.json'));
  const {details:first}=await call('video_verify');
  assert(first.revision);
  for(const r of [picked,detail,solo,mix])assert.equal(r.details.revision,first.revision);
  assert.deepEqual(first.observedFrames,[31,37]);
  assert(!first.frames.includes(37));
  const evidence=Object.fromEntries(['gameplay','art','motion','creative'].map(k=>[k,
    {pass:true,frames:[37,63],finding:'可见主体向右运动'}]));
  const review={revision:first.revision,pass:true,issues:[],evidence};
  const cropped=await call('video_verify',{review});
  assert(!cropped.details.quality.passed,'局部裁剪不足以证明全幅画面');
  await pick(call,[63]);
  const verified=await call('video_verify',{review});
  assert.equal(verified.details.quality.gates.motion,'passed');
  assert.equal(verified.details.quality.gates.art,'passed');
  saveJson('scene.json',{objects:[orb,{...cue,from:30}],soundtrack:'authored'});
  const {details:next}=await call('video_verify');
  assert.notEqual(next.revision,first.revision);
  assert.deepEqual(next.observedFrames,[]);
  await assert.rejects(call('video_verify',{review}),/复核画面版本已变化/);
});

test('自动配乐同时进入作者抽帧、混音测量和验收，读取不改写工作稿',async t=>{
  const call=setup(t,{autoSound:true,brief:'三秒动画，自动配乐，不要音效'});
  const program={objects:[orb]};
  saveJson('scene.json',program);
  const first=await call('video_verify');
  const audio=await call('video_audio',{from:0,to:12});
  const picked=await pick(call,[11]);
  assert(audio.details.levels.some(([,peak])=>peak>0));
  assert.equal(first.details.revision,audio.details.revision);
  assert.equal(first.details.revision,picked.details.revision);
  assert.deepEqual(readJson('scene.json'),program);
});

test('未完成的片段和声音仍可查看画面，凭据与正式稿隔离，范围、授权和取消错误照常返回',async t=>{
  const call=setup(t,{casualAd:true});
  const partial={objects:[orb],shots:[{name:'开始',from:0,to:24}]};
  saveJson('scene.json',partial);
  const clip=await pick(call,[17]);
  const broken={kind:'audio',id:'unfinished',sound:{kind:'sfx',tracks:'pending'}};
  saveJson('scene.json',{objects:[orb,broken]});
  const picture=await pick(call,[37]);
  for(const r of [clip,picture]){
    assert.equal(r.content[1].type,'image');
    assert.equal(r.details.status,'preview');
    assert.equal(JSON.parse(r.content[0].text).final,false);
    assert.match(r.details.revision,/^preview:/);
  }
  await assert.rejects(call('video_audio',{from:0,to:2}),/至少需要一条声部/);
  assert(!fs.existsSync('.inspected.json'));
  saveJson('scene.json',{objects:[orb]});
  const {details}=await call('video_verify');
  assert.deepEqual(details.observedFrames,[]);
  await assert.rejects(pick(call,[91]),/超出时长/);
  await assert.rejects(call('video_frames',{crop:{x:620,y:0,width:40,height:30}}),/裁剪区域超出/);
  await assert.rejects(call('video_frames',{asset:'gel-2.svg',frames:[0]}),/授权/);
  await assert.rejects(call('video_frames',{composition:'other',frames:[0]}),/当前合成/);
  await assert.rejects(call('video_frames',{frames:[0]},AbortSignal.abort()),{name:'AbortError'});
});
