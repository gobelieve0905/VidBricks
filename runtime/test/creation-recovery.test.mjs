import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../../src/files.mjs';
import {editLayers} from '../../src/layers.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {prepare} from '../host.mjs';
import {checkWorkspace} from '../agent-review.mjs';
import {requestScope,creationFile,readLocal} from '../trial.mjs';
import {changeTarget} from '../creation-context.mjs';
import {intent} from '../src/editor/intent.mjs';
import {fixture,offlineReply} from './creation-case.mjs';

const prompt='制作30秒竖屏英文广告，尺寸1080x1920，30fps。只需内置图形和文字。';
const program={objects:[{id:'new-shape',kind:'ellipse',motion:{x:'45*t'}}]};
async function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-recover-'));
  t.after(()=>fs.rmSync(directory,{force:true,recursive:true}));
  const {id,doc,settings}=fixture(directory,false),session=randomUUID(),before=structuredClone(doc);
  const ctx={directory,state:await prepare({directory}),signal:AbortSignal.timeout(60000),
    invoke:offlineReply(()=>JSON.stringify(program))};
  const file=creationFile(directory,id,session),call=(action,more={})=>assistant(ctx,{action,id,doc,session,...more});
  const plan=(more={})=>call('plan',{settings,prompt:'制作一个圆形移动视频',files:[],autoSound:false,...more});
  const preview=({run,done})=>call('createShot',{run,done});
  const verify=result=>call('verifyCreation',{run:result.progress.run,candidate:result.candidate,
    resultDigest:hash(JSON.stringify(result.next)),intentRevision:result.progress.intent.revision});
  t.after(()=>assert.deepEqual(doc,before));
  return {directory,ctx,file,call,plan,preview,verify,doc};
}

test('整片生成的尺寸、限制词、镜头与帧号不指向旧对象，显式局改仍受保护',async t=>{
  const {doc}=await setup(t),scene=doc.manifest.compositions[0];
  const values=editLayers(scene,doc.values,{'scene:backdrop':{deleted:true}});
  for(const text of [prompt,'制作一条30秒广告，尺寸1080x1920，只在结尾出现按钮','制作一条30秒广告，尺寸1080x1920，气泡单独可编辑',
    '制作一条30秒广告，牌的大小保持一致','制作一条30秒广告，第120帧切到片尾','制作一条30秒广告，第1个字母向右移动',
    '制作一条30秒广告，第1镜头逐步放大','制作一条30秒广告，1080x1920，最后放大按钮','制作一条30秒广告，尺寸1080x1920，把纸牌做成小尺寸卡片',
    'Make a 30 second video, only show the title at frame 120']){
    assert.equal(intent(text),'generate',text);
    for(const original of [scene,{...scene,objects:[]}]){
      assert.equal(requestScope(original,{prompt:text},original===scene?values:undefined).kind,'legacy',text);
    }
  }
  assert.equal(changeTarget(prompt+'标题 title',{objects:[{id:'title'}]}),undefined);
  assert.equal(requestScope(scene,{prompt:'只调整 scene:backdrop 的尺寸'},doc.values).kind,'visual');
  assert.equal(requestScope(scene,{prompt:'放大',selection:['scene:backdrop']},doc.values).kind,'visual');
  assert.throws(()=>requestScope(scene,{prompt:'第120帧放大 scene:backdrop'},doc.values),/越界/);
  assert.throws(()=>requestScope(scene,{prompt:'尺寸改为52'}),/无法确定/);
});

test('全片检查后再写坏文件并断线，只读恢复最近检查结果，原候选可用，删除会话清理两份记录',async t=>{
  const {ctx,plan,file,preview,verify,call}=await setup(t);
  const old=await plan();
  let calls=0;
  ctx.invoke=async({cwd,signal,onWrite,onModelEvent})=>{
    calls++;
    const target=path.join(cwd,'scene.json');
    for(const id of ['first','last-good']){
      saveJson(target,{objects:[{...program.objects[0],id}]});onWrite();
      const result=await checkWorkspace(cwd,signal,id==='first'?1:undefined);
      if(id==='first')assert.equal(result.details.status,'preview');
      onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
      if(id==='first')assert(!fs.existsSync(file+'.checked'));
      else assert.equal(readLocal(file+'.checked').program.objects[0].id,id);
    }
    fs.writeFileSync(target,'{');
    throw Error('上游模拟断线');
  };
  const {progress}=await plan();
  assert.notEqual(progress.run,old.progress.run);
  assert.equal((await call('resumeCreation')).progress.run,progress.run);
  const result=await preview(progress);
  assert.ok(result.previewOnly&&!result.candidate);
  assert.match(result.conflict.reason,/中断.*上游模拟断线/);
  assert(result.recoverable);
  assert.equal(result.next.manifest.compositions[0].objects[0].id,'last-good');
  await assert.rejects(verify(result),/预览/);
  assert.ok((await preview(old.progress)).candidate);
  assert.equal(calls,1);
  await call('deleteSession');
  for(const name of [file,file+'.checked'])assert(!fs.existsSync(name));
});

test('主动暂停保留源码和预览，不能自动成为正式候选，记录故障不掩盖生成错误',async t=>{
  const {ctx,plan,file,directory}=await setup(t);
  const controller=new AbortController();
  ctx.signal=controller.signal;
  ctx.invoke=async({cwd,signal,onModelEvent})=>{
    saveJson(path.join(cwd,'scene.json'),program);
    const result=await checkWorkspace(cwd,signal);
    onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
    assert(fs.existsSync(file+'.checked'));
    controller.abort();
    throw Error('停止');
  };
  fs.writeFileSync(path.join(directory,'.vidbricks','conversation'),'blocked');
  await assert.rejects(plan(),/abort/i);
  assert(fs.existsSync(file+'.checked')&&fs.existsSync(file+'.work')&&!fs.existsSync(file));
});

for(const name of ['snapshots','conversation'])test(name+' 写入失败保留结果，可重开并重试',async t=>{
  const {ctx,plan,file,preview,verify,directory,call}=await setup(t);
  const blocked=path.join(directory,'.vidbricks',name);
  ctx.report=e=>{if(e.phase==='verified')fs.writeFileSync(blocked,'blocked');};
  const result=await plan();
  assert.ok(fs.existsSync(file));
  const history=await call('history');
  if(name==='snapshots')assert(history.snapshotsUnavailable&&history.turns.length);
  else assert(history.historyUnavailable&&history.snapshots.length);
  const again=await call('resumeCreation');
  const item=await preview(again.progress);
  assert(item.candidate);
  if(name==='snapshots'){
    assert(result.snapshotPending&&item.snapshotPending);
    await assert.rejects(verify(item),/无法创建恢复快照/);
  }else assert(result.historyUnavailable&&item.historyUnavailable);
  fs.unlinkSync(blocked);
  assert.deepEqual(await verify(item),{verified:true});
  assert(readLocal(file).snapshot.id);
});

test('验收后未用素材变化仍可预览，已用素材变化阻止应用，恢复原文件可重试',async t=>{
  const {ctx,plan,preview,verify,directory,file}=await setup(t);
  const used=path.join(directory,'public','gel-0.svg'),initial=fs.readFileSync(used);
  ctx.invoke=offlineReply(()=>JSON.stringify({objects:[{id:'gel',kind:'image',path:'gel-0.svg'}]}));
  ctx.report=e=>{if(e.phase==='verified')fs.appendFileSync(path.join(directory,'public','gel-2.svg'),' ');};
  const {progress}=await plan({autoMedia:true,prompt:'制作一条视频'});
  assert.deepEqual(readLocal(file).baseline.paths,['gel-0.svg']);
  const item=await preview(progress);
  fs.appendFileSync(used,' ');
  await assert.rejects(verify(item),/候选已保存.*素材/);
  fs.writeFileSync(used,initial);
  assert.deepEqual(await verify(item),{verified:true});
});

test('整片帧号按新时长检查，越界不请求；未越界通过后可在引用变动恢复时继续',async t=>{
  const {ctx,plan,preview,directory,file}=await setup(t);
  let calls=0;
  ctx.invoke=offlineReply(()=>{
    calls++;
    return JSON.stringify({objects:[{id:'gel',kind:'image',path:'gel-1.svg'}]});
  });
  await assert.rejects(plan({prompt:'制作4秒视频，第120帧切换画面'}),/超出本次成片/);
  assert.equal(calls,0);
  const used=path.join(directory,'public','gel-1.svg'),initial=fs.readFileSync(used);
  ctx.report=e=>{if(e.phase==='verified')fs.appendFileSync(used,' ');};
  const {progress}=await plan({prompt:'制作5秒视频，第120帧切换画面',files:['gel-1.svg']});
  assert.equal(readLocal(file).run,progress.run);
  await assert.rejects(preview(progress),/候选已保存.*素材/);
  fs.writeFileSync(used,initial);
  assert.ok((await preview(progress)).candidate);
  assert.equal(calls,1);
});

test('恢复后必须显式重新验收，验收失败保留检查点，通过后再核对应用凭据',async t=>{
  const {ctx,plan,call,preview,verify,file}=await setup(t);
  let calls=0;
  ctx.invoke=async({cwd,signal,onModelEvent})=>{
    calls++;
    saveJson(path.join(cwd,'scene.json'),{...program,soundtrack:'auto'});
    const result=await checkWorkspace(cwd,signal);
    onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
    throw Error('断线 sk-private');
  };
  const {progress}=await plan({autoSound:true});
  const recheck=()=>call('revalidateCreation',{run:progress.run,done:1});
  await assert.rejects(recheck(),/进度|先查看/);
  const result=await preview(progress);
  assert(result.recoverable&&!result.candidate);
  assert(result.next.manifest.compositions[0].objects.some(n=>n.audio));
  assert(!result.conflict.reason.includes('sk-private'));
  const receipt=readLocal(file+'.checked');
  const wrong=structuredClone(receipt);
  wrong.program.objects[0].id='changed';
  saveJson(file+'.checked',wrong);
  await assert.rejects(recheck(),/候选/);
  assert(!fs.existsSync(file));
  saveJson(file+'.checked',receipt);
  const next=await recheck();
  assert(next.revalidated&&!next.previewOnly&&next.candidate);
  assert.deepEqual(next.next.manifest.compositions[0].objects.filter(n=>n.audio),result.next.manifest.compositions[0].objects.filter(n=>n.audio));
  assert.deepEqual(next.next.manifest.compositions[0].objects.filter(n=>!n.audio),result.next.manifest.compositions[0].objects.filter(n=>!n.audio));
  assert((await verify(next)).verified);
  assert.equal(calls,1);
  assert(!fs.existsSync(file+'.checked'));
  await assert.rejects(recheck(),/已变化/);
});

test('明确继续制作时读取通过全片检查的源码，取消新一轮不删除原检查点',async t=>{
  const {ctx,plan,file,preview,call}=await setup(t);
  const check=async({cwd,signal,onModelEvent},value)=>{
    saveJson(path.join(cwd,'scene.json'),value);
    const result=await checkWorkspace(cwd,signal);
    onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
  };
  ctx.invoke=async args=>{await check(args,program);throw Error('断线');};
  const {progress}=await plan();
  await preview(progress);
  const original=readLocal(file+'.checked');
  const controller=new AbortController();
  ctx.signal=controller.signal;
  let resumed=false;
  ctx.invoke=async args=>{
    const saved=readLocal(path.join(args.cwd,'previous.json'));
    assert.equal(saved.objects[0].id,'new-shape');
    resumed=true;
    await check(args,{objects:[{...program.objects[0],id:'v2'}]});
    controller.abort();
    throw Error('取消');
  };
  await assert.rejects(plan({sourceRun:progress.run,prompt:'基于上次版本继续制作'}),/abort/i);
  assert(resumed);
  assert.deepEqual(readLocal(file+'.checked'),original);
  assert.equal(readLocal(file+'.work').program.objects[0].id,'v2');
  ctx.signal=AbortSignal.timeout(10000);
  assert.equal((await call('resumeCreation')).progress.run,progress.run);
});

test('提示词改画布尺寸直接预览，保留图层和时长，不调用模型',async t=>{
  const {ctx,doc,call}=await setup(t);
  ctx.invoke=()=>assert.fail('resize must stay local');
  const scene=doc.manifest.compositions[0];
  const prompt='请把当前画布尺寸改成 1920×1080';
  assert.equal(intent(prompt,{video:true}),'refine');
  const result=await call('refine',{prompt,scope:{kind:'all'}});
  assert.deepEqual(result.next.manifest.compositions[0],{...scene,width:1920,height:1080});
  assert.deepEqual(result.next.values,doc.values);
  await assert.rejects(call('refine',{prompt:'尺寸改为1081x1920',scope:{kind:'all'}}),/偶数/);
});

test('普通制作保留空场景和新绘图，暂停重开后从新稿继续，旧检查仅供预览',async t=>{
  const {ctx,plan,file,call}=await setup(t);
  const controller=new AbortController();
  ctx.signal=controller.signal;
  const pending={objects:[],components:[{name:'Bubble'}],editableSets:[{name:'letters',prefix:'letter-',count:2}]};
  const source='export const Bubble=()=>null;';
  ctx.invoke=async({cwd,signal,onModelEvent})=>{
    const write=()=>onModelEvent({type:'tool_execution_end',toolName:'video_write',result:{details:{written:['scene.json']}}});
    const target=path.join(cwd,'scene.json');
    fs.mkdirSync(path.join(cwd,'drawings'),{recursive:true});
    const art=path.join(cwd,'drawings/art.tsx');
    fs.writeFileSync(art,source);write();
    assert.equal(readLocal(file+'.work').drawings['drawings/art.tsx'],source);
    fs.unlinkSync(art);
    saveJson(target,program);
    const result=await checkWorkspace(cwd,signal);
    onModelEvent({type:'tool_execution_end',toolName:'video_verify',result});
    saveJson(target,pending);write();
    fs.writeFileSync(art,source);write();
    fs.writeFileSync(target,'{');write();
    controller.abort();
    throw Error('暂停');
  };
  await assert.rejects(plan(),/abort/i);
  ctx.signal=AbortSignal.timeout(20000);
  const {progress,repair}=await call('resumeCreation');
  assert.equal(repair.objects,0);
  assert.equal(progress.report.layers,1);
  assert.deepEqual(readLocal(file+'.work').program,pending);
  let restored=false;
  ctx.invoke=async({cwd})=>{
    assert.deepEqual(readLocal(path.join(cwd,'scene.json')),pending);
    assert.equal(fs.readFileSync(path.join(cwd,'drawings/art.tsx'),'utf8'),source);
    restored=true;
    throw Error('已核实');
  };
  await assert.rejects(plan({resumeStage:true,sourceRun:repair.run,prompt:repair.prompt}),/已核实/);
  assert(restored);
  assert(!fs.existsSync(file));
});

test('新建整片被中断后从同一 .work 续做，不误判成局部选区，也不清空前一版',async t=>{
  const {ctx,plan,call,file}=await setup(t);
  const brief='另做一条，参考这个素材的玩法，换掉所有道具';
  const stop=new AbortController();ctx.signal=stop.signal;
  ctx.invoke=async({cwd,onModelEvent})=>{
    saveJson(path.join(cwd,'scene.json'),program);
    onModelEvent({type:'tool_execution_end',toolName:'video_compute',result:{details:{written:['scene.json']}}});
    stop.abort();throw Error('停止');
  };
  await assert.rejects(plan({prompt:brief,newVideo:true}),/abort/i);
  assert.equal(readLocal(file+'.work').request.newVideo,true);
  ctx.signal=AbortSignal.timeout(30000);
  const {repair}=await call('resumeCreation');
  let restored=false;
  ctx.invoke=async({cwd,studio,onWrite})=>{
    if(!studio)return '{"pass":true}';
    assert.deepEqual(readLocal(path.join(cwd,'scene.json')),program);
    restored=true;
    onWrite();
    return '';
  };
  const {progress}=await plan({prompt:brief,resumeStage:true,sourceRun:repair.run});
  assert(restored);
  assert.equal(progress.report.layers,1);
  assert(!fs.existsSync(file+'.work'));
});
