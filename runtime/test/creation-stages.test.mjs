import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {assistant} from '../assistant.mjs';
import {prepare} from '../host.mjs';
import {fixture} from './creation-case.mjs';
import {repairLinks,soundIssue} from '../sound-links.mjs';
import {creativeRoute,confirmCreative} from '../src/game-creative.mjs';
import {creativeQuality} from '../creative-quality.mjs';
import {creationFile,readLocal} from '../trial.mjs';
import {checkWorkspace} from '../agent-review.mjs';
import {score} from '../src/sound.mjs';
import {saveJson,hash} from '../../src/files.mjs';

const brief='参考素材玩法@【素材 · sample.mp4】，我要将 mahjong UI 换成字母泡泡 UI，依旧长方形，时长59s，尺寸1080x1920，需要 ending 页';
const visual={id:'tile',kind:'ellipse',size:[70,70],keys:[{f:0},{f:35,x:130}]};
const cue={id:'drop',from:35,anchor:'tile',kind:'audio',sound:score('coin')};
test('以用途、玩法与成片要求判断换皮投放，排除教程、素材名和无关任务',()=>{
  assert.equal(creativeRoute(brief),'direct');
  for(const input of ['制作麻将教学视频，添加 ending 页','做一个普通游戏广告','制作公开视频，参考@【素材 · 三消广告.mp4】','不要做麻将广告，帮我剪录屏','做麻将 UI，时长59s','做一个泡泡龙游戏攻略'])assert.notEqual(creativeRoute(input),'direct',input);
  const input='我要做一个益智玩法推广短片，目的是引导安装';
  assert.equal(creativeRoute(input),'review');
  assert(confirmCreative(input,{product:'益智玩法',goal:'引导安装'}));
  assert(!confirmCreative(input,{product:'麻将',goal:'引导安装'}));
  assert(!confirmCreative('只做游戏玩法教程',{product:'游戏玩法',goal:'下载'}));
  assert.equal(creativeRoute('继续微调这版',[{prompt:brief}]),'direct');
  assert.equal(creativeRoute('继续微调这版',[]),'off');
});
test('只按明确关联补齐，保留时序与音轨，重复、冲突和同帧候选不能猜',()=>{
  const p={objects:[visual,cue]};
  const fixed=repairLinks(p);
  assert.equal(fixed.objects[0].link,'tile');
  assert.deepEqual(fixed.objects[1],{...cue,link:'tile',related:true});
  assert.equal(repairLinks(fixed),fixed);
  assert.equal(p.objects[0].link,undefined);
  for(const objects of [[visual,visual,cue],[visual,{...cue,anchor:'absent'}],
    [{...visual,link:'other'},{...cue,link:'tile'}],[visual,{...cue,anchor:undefined,related:true}]]){
    const bad={objects};assert.equal(repairLinks(bad),bad);
  }
  const issue=soundIssue('音效 drop 需要关联同一 link 的操作或画面层',p.objects);
  assert.equal(issue.code,'SFX_LINK');assert.equal(issue.frame,35);
  assert.equal(issue.anchor,'tile');
});
const evidence=frames=>Object.fromEntries(['gameplay','art','motion','creative'].map(key=>[key,{frames,pass:true,finding:'点击后主体移动并反馈'}]));
test('缺失证据、未抽到的帧、静音和错误玩法均不能通过',()=>{
  const validation={structure:'passed',audio:{status:'passed'},missing:[]},report={validation,frames:[0,35],changed:true};
  const qa={pass:true,evidence:evidence(report.frames)};
  assert(creativeQuality(report,qa).passed);
  for(const bad of [{pass:true},{pass:true,evidence:evidence([0,8])},{pass:false,evidence:qa.evidence}])assert(!creativeQuality(report,bad).passed);
  assert(!creativeQuality({...report,changed:false},qa).passed);
  validation.missing=['来源缺失'];assert(!creativeQuality(report,qa).passed);
  validation.missing=[];validation.audio={status:'unverified'};assert(!creativeQuality(report,qa).passed);
});
async function context(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-ad-stages-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc,id,settings}=fixture(directory,false),session=randomUUID(),file=creationFile(directory,id,session);
  const ctx={directory,state:await prepare({directory}),signal:AbortSignal.timeout(90000),invoke:async()=>assert.fail('unexpected inference')};
  const prompt='做一条三消广告，原创';
  const call=(action,options={})=>assistant(ctx,{action,session,id,doc,settings,prompt,version:'initial',...options});
  return {file,ctx,call};
}
test('失败的广告从校验阶段续做，复核不重复创作，未验收禁止应用，保留原始版本',async t=>{
  const {file,ctx,call}=await context(t);
  let studio=0,audits=0;
  ctx.invoke=async args=>{
    if(args.studio){
      studio++;
      args.report({phase:'request',supportsImages:true});
      assert(args.ad);return JSON.stringify({objects:[visual]});
    }
    audits++;
    if(audits===1)throw Error('offline');
    const {report}=JSON.parse(args.prompt.split('\n').at(-1));
    return JSON.stringify({pass:true,evidence:evidence(report.frames.slice(0,2))});
  };
  const {progress}=await call('plan');
  assert.equal(progress.repair.stage.name,'audit');
  assert.equal(progress.report.validation.audio.status,'passed',JSON.stringify(progress.report.validation.audio));
  const old=readLocal(file+'.checked');
  const preview=await call('createShot',{run:progress.run,done:0,version:'upgraded'});
  assert(preview.previewOnly&&!preview.candidate);
  await assert.rejects(call('revalidateCreation',{run:progress.run,done:0}),/广告/);
  const resume={resumeStage:true,sourceRun:progress.run,version:'upgraded'};
  await assert.rejects(call('plan',{...resume,prompt:'修改了原始需求'}),/恢复点/);
  const second=await call('plan',resume);
  assert.equal(studio,1);assert.equal(audits,2);
  assert(second.progress.report.quality.passed,JSON.stringify(second.progress.report.quality));
  assert.deepEqual(readLocal(file+'.origin'),old);
  const final=await call('createShot',{run:second.progress.run,done:0,version:'upgraded'});
  assert(final.candidate&&!final.previewOnly);
  assert((await call('verifyCreation',{version:'upgraded',run:second.progress.run,candidate:final.candidate,
    intentRevision:second.progress.intent.revision,resultDigest:hash(JSON.stringify(final.next))})).verified);
  const archived=await call('createShot',{run:progress.run,done:0,version:'upgraded',original:true});
  assert(archived.original&&!archived.candidate);
  assert.deepEqual(readLocal(file+'.origin'),old);
  await call('deleteSession');
  for(const suffix of ['','.checked','.origin','.work'])assert(!fs.existsSync(file+suffix));
});
test('保留最近通过的画面与失败音轨，跨版本恢复，不跨会话或重复请求参考图',async t=>{
  const {file,ctx,call}=await context(t);
  ctx.invoke=async({cwd,signal,onModelEvent,onWrite})=>{
    const target=path.join(cwd,'scene.json');
    saveJson(target,{objects:[visual]});onWrite();
    const result=await checkWorkspace(cwd,signal);
    const event={type:'tool_execution_end',toolName:'video_check',result};
    onModelEvent(event);
    saveJson(target,{objects:[visual,{...cue,anchor:'wrong'}]});
    const issue=await checkWorkspace(cwd,signal).catch(e=>JSON.parse(e.message));
    assert.equal(issue.code,'SFX_LINK',JSON.stringify(issue));
    onModelEvent({...event,isError:true,result:{content:[{text:JSON.stringify(issue)}]}});
    throw Error('音效 drop 关联无效');
  };
  const {progress}=await call('plan');
  assert.equal(progress.repair.stage.name,'audio',progress.interruption);
  assert.equal(readLocal(file+'.checked').program.objects.length,1);
  assert.equal(readLocal(file+'.work').program.objects.length,2);
  assert.equal((await call('resumeCreation',{session:randomUUID()})).repair,undefined);
  let count=0;
  ctx.invoke=async args=>{
    if(!args.studio){
      const {report}=JSON.parse(args.prompt.split('\n').at(-1));
      return JSON.stringify({pass:true,evidence:evidence(report.frames.slice(0,2))});
    }
    count++;
    const source=readLocal(path.join(args.cwd,'scene.json'));
    assert.equal(source.objects[1].anchor,'wrong');assert(args.prompt.includes('关联失败'));
    assert.equal(args.images.length,0);
    source.objects[1].anchor='tile';return JSON.stringify(source);
  };
  const next=await call('plan',{resumeStage:true,sourceRun:progress.run,version:'upgraded'});
  assert.equal(count,1);
  assert(next.progress.report.quality.passed,JSON.stringify(next.progress.report.quality));
  assert.equal(readLocal(file).program.objects[1].link,'tile');
});

test('同一轮结合用户原话与已附参考判断品类，不接受虚构的参考图',()=>{
  const prompt='我要做游戏广告，按这个参考调整布局';
  const proof={product:'游戏',goal:'广告',image:2,mechanic:'相邻同色棋子三连消除'};
  assert.equal(creativeRoute(prompt),'review');
  assert(!confirmCreative(prompt,proof,[{image:2,reference:false}]));
  assert(!confirmCreative(prompt,proof,[{image:1,reference:true}]));
  assert(confirmCreative(prompt,proof,[{image:2,reference:true}]));
  assert(!confirmCreative('我要做普通产品广告',proof,[{image:2,reference:true}]));
});
test('参考玩法广告没有操作时刻时，主观通过也不能当作玩法已验证',()=>{
  const report={changed:true,frames:[0,30],validation:{structure:'passed',gameplay:'unverified',audio:{status:'passed',events:0}}};
  const result=creativeQuality(report,{pass:true,evidence:evidence(report.frames)},'按参考玩法设计游戏广告');
  assert(!result.passed);assert.equal(result.gates.gameplay,'unverified');
});

test('本地音频写入中断，原始画面、证据与模型一致时通过重渲染恢复，不重复调用模型',async t=>{
  const {ctx,call}=await context(t);
  const blocked=path.join(ctx.directory,'public','Media');
  let calls=0;
  ctx.report=e=>{if(e.phase==='verified')fs.writeFileSync(blocked,'blocked');};
  ctx.invoke=async args=>{
    calls++;
    if(args.studio){
      args.report({phase:'request',supportsImages:true});
      return JSON.stringify({objects:[visual]});
    }
    const {report}=JSON.parse(args.prompt.split('\n').at(-1));
    return JSON.stringify({pass:true,evidence:evidence(report.frames.slice(0,2))});
  };
  await assert.rejects(call('plan'));
  assert.equal(calls,2);
  delete ctx.report;fs.unlinkSync(blocked);
  const {repair}=await call('resumeCreation');
  assert.equal(repair.stage.name,'publish');
  const result=await call('plan',{resumeStage:true,sourceRun:repair.run});
  assert.equal(calls,2);
  assert.equal(result.metrics.calls,0);
  assert(result.progress.report.quality.passed);
});
