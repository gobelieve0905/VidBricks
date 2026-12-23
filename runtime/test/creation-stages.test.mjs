import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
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
  assert.equal(creativeRoute(brief),'off');
  assert.equal(creativeRoute(brief+'，用于买量'),'direct');
  for(const input of ['制作麻将教学视频，添加 ending 页','做一个普通游戏广告','制作公开视频，参考@【素材 · 三消广告.mp4】','不要做麻将广告，帮我剪录屏','做麻将 UI，时长59s','做一个泡泡龙游戏攻略'])assert.notEqual(creativeRoute(input),'direct',input);
  const input='我要做一个益智玩法推广短片，目的是引导安装';
  assert.equal(creativeRoute(input),'review');
  assert(confirmCreative(input,{product:'益智玩法',goal:'引导安装'}));
  assert(!confirmCreative(input,{product:'麻将',goal:'引导安装'}));
  assert(!confirmCreative('只做游戏玩法教程',{product:'游戏玩法',goal:'下载'}));
  assert.equal(creativeRoute('继续微调这版',[{prompt:brief}]),'off');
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
  // Exercise the explicit legacy staged protocol, including independent
  // model reviews and recovery. Default sessions are tested in creation-autonomy.
  const call=(action,options={})=>assistant(ctx,{production:'staged',action,session,id,doc,settings,prompt,version:'initial',...options});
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
  await assert.rejects(call('plan',{autoSound:true}));
  assert.equal(calls,2);
  delete ctx.report;fs.unlinkSync(blocked);
  const {repair}=await call('resumeCreation');
  assert.equal(repair.stage.name,'publish');
  const result=await call('plan',{resumeStage:true,sourceRun:repair.run});
  assert.equal(calls,2);
  assert.equal(result.metrics.calls,0);
  assert(result.progress.report.quality.passed);
});

test('单次提交玩法广告，缺失事件时自动回到草稿补齐，真实混音、预览与应用校验完整通过',async t=>{
  const {file,ctx,call}=await context(t);
  const {patchTool}=await import('../../src/scene-patch.mjs');
  const {appendTool}=await import('../../src/scene-append.mjs');
  const prompt='做一条三消游戏广告，展示点击消除玩法，原创';
  let studio=0,audit=0;
  ctx.invoke=async args=>{
    if(!args.studio){
      audit++;
      const {report}=JSON.parse(args.prompt.split('\n').at(-1));
      return JSON.stringify({pass:true,evidence:evidence(report.frames.slice(0,2))});
    }
    assert(args.ad);
    args.report({phase:'request',supportsImages:true});
    const target=path.join(args.cwd,'scene.json');
    const writer={execute(_,o){fs.writeFileSync(target,o.content);args.onWrite();}};
    const tool=patchTool(args.cwd,writer);
    if(++studio===1){
      saveJson(target,{objects:[{id:'tile-{i}',repeat:3,kind:'ellipse',size:[70,70],pivot:['120+i*110',150]}]});
      await tool.execute('local',{patches:[{id:'tile-1',changes:{keys:[{f:0},{f:35},{f:47,y:-90,opacity:0}]}}]});
      await appendTool(args.cwd,writer).execute('local',{objects:[{id:'tap',kind:'audio',from:35,to:90,role:'sfx',
        sound:{kind:'sfx',wave:'bell',notes:[[0,.15,79,.24]]}}]});
      const result=await checkWorkspace(args.cwd,args.signal);
      assert(result.details.soundRepair);
      args.onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
    }else{
      assert.match(args.prompt,/GAMEPLAY_EVENTS/);
      await tool.execute('local',{events:[{id:'tap-tile',name:'点击中间泡泡',base:35,min:35,max:35}]});
    }
    return '';
  };
  const {progress}=await call('plan',{prompt,autoSound:true});
  assert.equal(studio,2);assert.equal(audit,1);
  assert(progress.report.quality?.passed,JSON.stringify(progress.report.quality));
  assert.equal(progress.report.validation.audio.events,1);
  assert(progress.report.validation.audio.music>0);
  const run=readLocal(file);
  assert.equal(run.scene.objects.find(o=>o.id==='tile-1').keys.at(-1).opacity,0);
  assert(!run.scene.objects.find(o=>o.id==='tile-0').keys);
  assert.equal(run.scene.objects.find(o=>o.id==='tap').to,40);
  const candidate=await call('createShot',{prompt,run:progress.run,done:0});
  assert(candidate.candidate&&!candidate.previewOnly);
  assert((await call('verifyCreation',{prompt,run:progress.run,candidate:candidate.candidate,
    intentRevision:progress.intent.revision,resultDigest:hash(JSON.stringify(candidate.next))})).verified);
});

test('恢复点保存最新工作稿，较早的预览回执不能覆盖失败声部',async t=>{
  const {file,ctx,call}=await context(t);
  let turn=0;
  ctx.invoke=async args=>{
    const target=path.join(args.cwd,'scene.json');
    if(!turn++){
      saveJson(target,{objects:[visual]});
      const result=await checkWorkspace(args.cwd,args.signal);
      args.onModelEvent({type:'tool_execution_end',toolName:'video_check',result});
      saveJson(target,{objects:[visual,{...cue,sound:{kind:'sfx',tracks:[]}}]});
      args.onWrite();return '';
    }
    const issue=await checkWorkspace(args.cwd,args.signal).catch(e=>JSON.parse(e.message));
    assert.equal(issue.code,'AUDIO_RECIPE');
    assert.equal(issue.object,'drop');
    args.onModelEvent({type:'tool_execution_end',toolName:'video_check',isError:true,result:{content:[{text:JSON.stringify(issue)}]}});
    throw Error(issue.reason);
  };
  const {progress}=await call('plan');
  assert.equal(turn,2);
  assert.equal(readLocal(file+'.checked').program.objects.length,1);
  assert.equal(readLocal(file+'.work').program.objects[1].id,'drop');
  assert.equal(progress.repair.stage.name,'audio');
});

test('单声部简写和整小节乐谱保留所有音符，自动卡点可重复执行，有歧义时定位全部错误',async()=>{
  const {normalizeSounds}=await import('../creation-sound.mjs');
  const {completeSound}=await import('../video-sound.mjs');
  const s={kind:'sfx',wave:'bell',attack:.008,notes:[[0,.1,79,.2],[.08,.22,86,.17]]};
  const music={kind:'music',bpm:108,beats:4,tracks:[{wave:'sine',notes:Array.from({length:16},(_,i)=>[i*4,4,48,.2])}]};
  const taps=[35,350,700,1050];
  const source={objects:[visual,...taps.map(from=>({id:'cue-'+from,from,role:'sfx',kind:'audio',sound:s})),{id:'music',kind:'audio',sound:music}]};
  const config={casualAd:true,brief:'游戏广告，逐次卡点',files:[],settings:{seconds:59,fps:30}};
  const p=normalizeSounds(source);
  assert.equal(p.objects.at(-1).sound.beats,64);
  assert.equal(music.beats,4);
  assert.equal(p.objects[1].sound.tracks[0].attack,s.attack);
  assert.deepEqual(p.objects[1].sound.tracks[0].notes,s.notes);
  const arranged=completeSound(p,config);
  const bed=arranged.objects.at(-1).sound;
  assert.deepEqual(bed.tracks[0].notes.slice(0,16),music.tracks[0].notes);
  assert.deepEqual(bed.tracks.at(-1).notes.map(([at])=>Math.round(at*60*30/108)),taps);
  assert.deepEqual(completeSound(arranged,config),arranged);
  const broken=[{id:'a',sound:{...s,tracks:[]}},{id:'b',sound:{...music,tracks:[{wave:'sine',notes:[[0,.1,60],[9,.5,69]]}]}}];
  assert.throws(()=>normalizeSounds({objects:broken}),e=>e.issue.object==='a'&&e.issue.related[0].field==='sound.beats');
});

test('音频定点修正不重发整片，单声部换成 tracks 后可编译，失败修改不写盘',async t=>{
  const {patchTool}=await import('../../src/scene-patch.mjs');
  const {normalizeSounds}=await import('../creation-sound.mjs');
  const {indexQueries,limitReads,queryLimits}=await import('../../src/creation-query.mjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-patch-ad-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'scene.json');
  saveJson(file,{objects:[visual,{id:'tap',kind:'audio',sound:{kind:'sfx',wave:'bad',notes:[],gain:.65}}]});
  const tool=patchTool(root,{execute(_,o){fs.writeFileSync(file,o.content);}});
  const tracks=JSON.parse(JSON.stringify(score('coin').tracks));
  await tool.execute('local',{patches:[{id:'tap',changes:{sound:{tracks}}}]});
  const good=readLocal(file);
  assert.deepEqual(normalizeSounds(good).objects[1].sound,{kind:'sfx',gain:.65,tracks});
  await assert.rejects(tool.execute('local',{events:[{id:'e',name:'hit',base:1,min:1,max:1}],
    patches:[{id:'tile',changes:{sound:{tracks}}}]}),/原创音轨/);
  assert.deepEqual(readLocal(file),good);
  indexQueries(root,good.objects,90,{calls:1000,bytes:100000,seen:{}});
  const read=name=>limitReads(root,{name,execute:async()=>({content:[]})}).execute('local',{});
  await read('video_list');
  await read('video_context');
  await read('video_context');
});

test('普通视频一次提交连续处理不同诊断，保留已完成图层，跨过旧重试上限',async t=>{
  const {file,ctx,call}=await context(t);
  let rounds=0;
  const layers=Array.from({length:6},(_,i)=>({id:'point-'+i,kind:'ellipse',size:[32,32],pivot:[64+86*i,140],
    keys:[{f:0},{f:70,y:55}]}));
  ctx.invoke=async args=>{
    if(!args.studio)return '{"pass":true}';
    assert(!args.ad);
    if(rounds)assert.equal(readLocal(path.join(args.cwd,'scene.json')).objects[0].id,layers[0].id);
    const objects=structuredClone(layers);
    if(rounds<layers.length)objects[rounds].motion={x:'invalid'+rounds+'(t)'};
    rounds++;
    return JSON.stringify({objects});
  };
  const {progress}=await call('plan',{prompt:'制作一条六个圆点同时下移的课堂演示，原创',autoSound:false});
  assert.equal(rounds,7);
  assert.equal(progress.repair,undefined);
  assert.deepEqual(readLocal(file).program.objects,layers);
});
