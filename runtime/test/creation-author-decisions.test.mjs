import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hash,readJson,saveJson} from '../../src/files.mjs';
import {editLayers} from '../../src/layers.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {prepare} from '../host.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {observeProject} from '../observations.mjs';
import {checkWorkspace} from '../agent-review.mjs';
import {fixture} from './creation-case.mjs';

const picture={objects:[{id:'orb',kind:'image',path:'gel-1.svg',pivot:[200,150],size:[98,104],
  keys:[{f:0,x:0},{f:89,x:160}]}]};
const filename=(cwd,name='scene.json')=>path.join(cwd,name);
function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-decisions-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3}));
  const body={...fixture(directory,false),production:'author',prompt:'制作一段动画'};
  body.doc.manifest.compositions[0].timing.events=[];
  saveJson(filename(directory,'vidbricks-project.json'),body.doc.manifest);
  // Every model turn must be supplied by the test itself.
  const run=(invoke,ctx={},previous,prior={})=>studioAgent({directory,signal:AbortSignal.timeout(90000),
    state:{registry:new Map(),job:body.doc},allowOnline:false,...ctx,invoke},body,body.media,prior,previous);
  return {body,run,directory};
}

test('新片绑定全部原件，缺少缩略图仍能自选原件，不继承旧方案、广告或对话',async t=>{
  const {body,run}=setup(t);
  const previous={program:picture,prompt:'制作一条休闲游戏广告，含上版专用字幕'};
  body.fresh=true;body.prompt='调整片尾的气氛';
  body.files=['gel-1.svg'];body.library=[{path:'gel-0.svg',reference:true}];
  body.conversation=[{prompt:previous.prompt}];
  const stop=Error('已检查工作区');
  let calls=0;
  const invoke=async({cwd,prompt,images,signal,ad,resetHistory})=>{
    calls++;
    assert(resetHistory&&!ad&&!images.length&&!prompt.includes('上版专用字幕'));
    assert.match(prompt,/video_workspace.*video_run.*video_stage_file/);
    assert(!fs.existsSync(filename(cwd))&&!fs.existsSync(filename(cwd,'.history.json')));
    const instruction=readJson(filename(cwd,'.instruction.json'));
    assert.deepEqual(instruction.required,body.files);
    assert.deepEqual(instruction.references,['gel-0.svg']);
    assert.equal(instruction.settings.fps,body.settings.fps);
    const read=asset=>observeProject(cwd,'video_frames',{asset,frames:[0]},signal,{studio:true});
    for(const file of ['gel-0.svg','gel-1.svg','gel-2.svg'])
      assert((await read(file)).content.some(r=>r.type==='image'&&r.data.length));
    throw stop;
  };
  await assert.rejects(run(invoke,{},previous,{conversation:body.conversation}),stop);
  body.fresh=false;
  await assert.rejects(run(invoke,{},{...previous,previewOnly:true},{conversation:body.conversation}),stop);
  body.library=[{path:'missing.svg',reference:true}];
  await assert.rejects(run(invoke),/引用素材已变化/);
  assert.equal(calls,2);
});

test('明确新片可在预览后确认应用，受保护、限定选区和仅预览任务不能替换原版',async t=>{
  const {body,directory,run}=setup(t);
  const {doc,id}=body,scene=doc.manifest.compositions[0];
  const base=structuredClone(doc);
  body.newVideo=true;body.prompt='给我制作一条新的短片';
  const invoke=async()=>JSON.stringify(picture);
  const ctx={directory,signal:AbortSignal.timeout(90000),state:await prepare({directory,id}),invoke};
  const call=(action,args)=>assistant(ctx,{...body,action,...args});
  const {progress}=await call('plan');
  await assert.rejects(call('verifyCreation',{run:progress.run}),/预览|变化/);
  const preview=await call('createShot',{run:progress.run,done:0,direct:true});
  assert(preview.candidate&&!preview.previewOnly&&preview.replacesScene);
  const verification=await call('verifyCreation',{run:progress.run,done:1,candidate:preview.candidate,
    intentRevision:progress.intent.revision,resultDigest:hash(JSON.stringify(preview.next))});
  assert(verification.verified);
  assert.deepEqual(doc,base);
  assert.deepEqual(readJson(filename(directory,'vidbricks-project.json')),base.manifest);
  const target=scene.objects[0].id;
  const original=doc.values;
  doc.values=editLayers(scene,original,{[target]:{locked:true}});
  assert((await run(invoke)).previewOnly);
  doc.values=original;
  body.selection=[target];
  assert((await run(invoke)).previewOnly);
  body.selection=[];body.prompt+='，只预览';
  assert((await run(invoke)).previewOnly);
});

test('自主模式追加要求继承同范围源码与原件记录，失效的验收和自选帧不沿用',async t=>{
  const {body,run}=setup(t);
  body.newVideo=true;
  let send,calls=0,first;
  const partial=[];
  const result=await run(async({cwd,onSteer,signal,onModelEvent,onWrite,prompt,resetHistory})=>{
    if(!calls++){
      first=cwd;
      assert(resetHistory);
      saveJson(filename(cwd),picture);
      const pixels=await observeProject(cwd,'video_frames',{asset:'gel-1.svg',frames:[0]},signal,{studio:true});
      onModelEvent({type:'tool_execution_end',toolName:'video_frames',result:pixels});
      onModelEvent({type:'tool_execution_end',toolName:'video_stage_file',result:{details:{written:['scene.json']}}});
      assert.equal(partial.length,1);
      saveJson(filename(cwd,'.inspected.json'),{id:'stale'});
      onSteer(()=>{});send('换一套更明亮的配色');
      signal.throwIfAborted();
    }
    assert(!resetHistory&&!fs.existsSync(first));
    assert.match(prompt,/换一套更明亮的配色/);
    assert.deepEqual(readJson(filename(cwd)),picture);
    assert(!fs.existsSync(filename(cwd,'.inspected.json')));
    const previous=readJson(filename(cwd,'.research.json'));
    assert.equal(previous.sources[0].asset,'gel-1.svg');
    assert(!previous.drafts);
    saveJson(filename(cwd),{...picture,resourcePlan:[{kind:'motion',target:'orb'}]});
    onWrite();
    return '完成';
  },{onSteer:fn=>send=fn,onWork:item=>partial.push(item)});
  assert.equal(calls,2);
  assert.equal(result.program.resourcePlan[0].target,'orb');
  assert(!result.report.resourceTrials);
  assert.equal(result.report.observations.previous.sources[0].asset,'gel-1.svg');
});

test('范围发生变化或明确要求重来时，追加要求不带入旧工作稿',async t=>{
  const {run}=setup(t);
  for(const message of ['自由创作','重新做一条新视频','不要 gel-1.svg']){
    let calls=0,send;
    const stop=Error('已检查范围');
    await assert.rejects(run(async({cwd,onSteer,signal,resetHistory})=>{
      if(!calls++){
        saveJson(filename(cwd),picture);
        onSteer(()=>{});send(message);
        signal.throwIfAborted();
      }
      assert(resetHistory);
      assert(!fs.existsSync(filename(cwd)));
      assert(!fs.existsSync(filename(cwd,'previous.json')));
      throw stop;
    },{onSteer:fn=>send=fn}),stop);
    assert.equal(calls,2);
  }
});

test('首次提交场景前的补充要求仍保留本轮研究和原广告任务',async t=>{
  const {body,run}=setup(t);
  body.newVideo=true;body.prompt='制作一条休闲游戏广告';
  let calls=0,send;
  const stop=Error('已检查研究记录');
  await assert.rejects(run(async({cwd,signal,onSteer,onModelEvent,resetHistory,ad})=>{
    assert(ad);
    if(!calls++){
      const pixels=await observeProject(cwd,'video_frames',{asset:'gel-1.svg',frames:[0]},signal,{studio:true});
      onModelEvent({type:'tool_execution_end',toolName:'video_frames',result:pixels});
      onSteer(()=>{});send('整体用暖色调');
      signal.throwIfAborted();
    }
    assert(!resetHistory&&!fs.existsSync(filename(cwd)));
    assert.equal(readJson(filename(cwd,'.research.json')).sources[0].asset,'gel-1.svg');
    throw stop;
  },{onSteer:fn=>send=fn}),stop);
  assert.equal(calls,2);
});

test('同一自主作者可直接复核工作稿，广告未要求配乐和音效时不会被强制补齐或另开请求',async t=>{
  const {body,run}=setup(t);
  body.prompt='制作一条休闲游戏广告';
  body.autoSound=true; // The previous checked preview requested automatic music.
  const previous={previewOnly:true,prompt:'自动配乐',program:picture};
  let calls=0,revision;
  const result=await run(async({cwd,onModelEvent,signal})=>{
    calls++;
    const verify=review=>checkWorkspace(cwd,signal,undefined,false,undefined,{},undefined,review);
    const first=await verify();
    revision=first.details.revision;
    assert.equal(first.details.validation.audio.status,'passed');
    assert.equal(first.details.validation.audio.peak,0);
    const frames=[first.details.frames[0],first.details.frames.at(-1)];
    const evidence=Object.fromEntries(['art','motion','gameplay','creative'].map(key=>[key,
      {pass:true,finding:'主体从左向右运动',frames}]));
    const checked=await verify({revision,pass:true,issues:[],evidence});
    assert(checked.details.quality.passed);
    onModelEvent({type:'tool_execution_end',toolName:'video_verify',result:checked});
    return '确认已有画面';
  },{continueChecked:true},previous);
  assert.equal(calls,1);
  assert.equal(result.report.revision,revision);
  assert.equal(result.report.quality.passed,true);
  assert.equal(result.scene.objects.filter(n=>n.audio).length,0);
});

test('明确要求配乐仍须满足，未通过的自主广告只报告问题，不擅自改写或请求修复',async t=>{
  const {body,run}=setup(t);
  body.prompt='制作一条休闲游戏广告，需要配乐';
  let calls=0;
  const result=await run(async({cwd,onWrite})=>{
    calls++;
    saveJson(filename(cwd),picture);
    onWrite();return '完成画面';
  });
  assert.equal(calls,1);
  assert(!result.report.quality.passed);
  assert(result.report.validation.audio.issues.includes('缺少可听配乐'));
  assert.equal(result.scene.objects.filter(n=>n.audio).length,0);
});
