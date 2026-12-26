import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {intent} from '../src/editor/intent.mjs';
import {casualAd} from '../src/game-creative.mjs';
import {generationPrompt} from '../../test/legacy/generation-prompt.mjs';
import {adDirection,adGuides,director,videoGuide} from '../../src/video-guide.mjs';
import {prepare} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import register from '../../test/legacy/generation-tools.mjs';
import {creationPrompt} from '../creation-context.mjs';
import {fixture,settings} from './creation-case.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {completeSound} from '../video-sound.mjs';
import {addAdSound} from '../../test/legacy/runtime/ad-project-sound.mjs';
import {score,synth,readScore} from '../src/sound.mjs';
import {readPcm} from '../../scripts/render/read-audio.mjs';
import {saveJson} from '../../src/files.mjs';
import {checkDesktopProject} from '../../src/migration.mjs';
import {arrange} from '../agent-sound.mjs';
import {compileScene} from '../agent-scene.mjs';

const brief='制作一条休闲游戏广告创意';
const history=[{prompt:brief}];
test('明确休闲品类、广告和创意任务才触发，续改只看用户原话',()=>{
  for(const prompt of [brief,'帮我做一个三消买量视频','设计消除游戏的投放素材','分析这条休闲游戏广告',
    '优化超休闲游戏广告的首帧','给我做休闲游戏广告，不要BGM','做一条不要配音的休闲游戏广告',
    '做个广告，宣传我的休闲游戏','做游戏买量视频，玩法是三消','修改这条休闲游戏广告','这是款休闲游戏，帮我设计买量视频',
    'Create a hyper-casual game ad','Make a match-3 ad without music','Design an ad for a casual game'])
    assert.equal(casualAd(prompt),true,prompt);
  for(const prompt of ['制作游戏广告','做个咖啡广告','剪辑休闲游戏录屏','写一篇关于如何制作休闲游戏广告的文章','设计一个休闲游戏广告 Skill','开发休闲游戏广告组件','休闲游戏广告是什么',
    '不要制作休闲游戏广告','别做三消广告','做一款没有广告的休闲游戏','做一个非休闲游戏广告','借鉴休闲游戏广告设计咖啡宣传片','不要做广告，做休闲游戏教程','做休闲游戏，关闭广告',
    '给视频加字幕“制作休闲游戏广告”','制作片头，标题是休闲游戏广告','做一个休闲游戏广告风格的汽车广告',
    '参考休闲游戏广告制作咖啡宣传片','制作一个视频，参考素材 @【休闲游戏广告】','把休闲游戏广告.mp4 做成动图',
    '设计休闲游戏中的激励广告按钮','我现在不想做休闲游戏广告','Do not create a casual game ad','Create a casual game tutorial'])
    assert.equal(casualAd(prompt),false,prompt);
  assert(casualAd('继续改首帧',history));
  assert(!casualAd('继续改首帧',[{prompt:'介绍产品',result:brief}]));
  assert(!casualAd('另做一个茶饮广告',history));
  assert(!casualAd('调整汽车广告的片尾',history));
  assert(!casualAd('继续改首帧',[...history,{prompt:'制作宠物视频'}]));
  assert(!casualAd('继续改首帧',[...history,{prompt:'不做游戏广告了'}]));
  assert(!casualAd('做个三消游戏教程',history));
});
test('策划和评审走咨询，明确制作进入创作，局改不扩大权限',()=>{
  assert.equal(intent('分析这条休闲游戏广告',{empty:true}),'consult');
  assert.equal(intent('帮我想一个三消买量创意',{video:true}),'consult');
  assert.equal(intent('做一个三消买量素材'),'generate');
  assert.equal(intent('只改这条三消买量广告的标题',{selected:true}),'refine');
  assert.equal(intent('分析并制作休闲游戏广告'),'generate');
});
test('广告知识按需加载，非广告不注入，局改、咨询和整片都有预算',()=>{
  const prompt=(brief,prior={})=>creationPrompt({id:'A',brief,files:[],settings,intent:{user:{}}},prior,[],[]);
  const title='# 休闲游戏广告创意总监';
  for(const build of [prompt,generationPrompt]){
    assert(!build('做一个普通游戏广告').includes(title));
    assert(!build(brief).includes(title));
    assert(!build('启用游戏广告专项，'+brief+'，退出广告专项').includes(title));
    const ad=build('启用游戏广告专项，'+brief);
    assert(ad.includes(title));
    for(const [key] of Object.entries(adGuides)){
      if(key===director)continue;
      assert(ad.includes(key),key);
      assert(!ad.includes(videoGuide(key)));
    }
  }
  assert(!prompt('做一个商品广告',{conversation:[{prompt:'hello',result:brief}]}).includes(title));
  const bytes=opts=>Buffer.byteLength(adDirection(brief,{active:true,...opts}));
  assert.equal(adDirection('普通剪辑'),'');
  assert(bytes()<2600);
  assert(bytes({local:true})<500);
  const consult=adDirection('分析休闲游戏广告的投放数据',{consult:true,active:true});
  assert(consult.includes(videoGuide('ad-commercial-testing')));
  assert(!consult.includes(videoGuide('ad-quality-review')));
  assert(Buffer.byteLength(consult)<3500);
});
const fill=(program,suffix='',files=[])=>completeSound(program,{settings,brief:brief+'，'+suffix,files});
const visual={id:'a',kind:'ellipse',size:[40,40],keys:[{f:0},{f:17,x:40}]};
test('按事件补缺，保留已有声轨，相对事件的起音、音乐重音和目标均在同一帧',()=>{
  const program={objects:[{id:'a',kind:'ellipse',size:[40,40]},{id:'click',kind:'audio',from:12,sound:score('coin')}],
    simulation:{unit:'frame',objects:[{id:'a',states:[{f:0,position:[80,80]},{f:30,position:[110,90]}]}],
      events:[{id:'tap',f:12,sources:['a'],targets:['click']},{id:'hit',after:'tap',offset:5,sources:['a']}]}};
  const authored=fill(program);
  assert.equal(authored.simulation.events[1].targets,undefined);
  const result=fill(program,'每次动作都要音效卡点');
  assert.deepEqual(result.objects[1],program.objects[1]);
  assert.deepEqual(result.simulation.events[1].targets,['vb-cue']);
  const cue=result.objects.find(o=>o.id==='vb-cue');
  assert.equal(cue.from,17);
  assert.deepEqual(fill(result),result);
  const music=result.objects.find(o=>o.id==='vb-bed').sound;
  const accent=music.tracks.at(-1);
  assert.deepEqual(accent.notes.map(([beat])=>Math.round(beat*60/music.bpm*30)),[12,17]);
  const pcm=readPcm(Buffer.from(synth({...music,tracks:[accent]})));
  for(const frame of [12,17])assert(pcm.slice(frame*3200,frame*3200+400).some(v=>Math.abs(v)>.01));
  const prepared=arrange(result,{files:[],settings,id:'A',brief});
  const {scene}=compileScene(prepared.program,prepared.config);
  assert(scene.timing.events[1].targets.every(id=>scene.objects.find(o=>o.id===id).from===17));
});
test('规则回放和长配乐的重音对齐实际事件，不提前重复',()=>{
  const segment={level:1,seed:72,from:0,to:90,bodies:[
    {id:'kite',position:[80,200],velocity:[5,0]},{id:'gate',position:[300,200],radius:22}],
    rules:[{id:'crossing',op:'hit',near:'gate',ids:['kite']}]};
  const result=fill({objects:['kite','gate'].map(id=>({id,kind:'ellipse'})),playback:{version:1,segments:[segment]}});
  assert.equal(result.objects.find(n=>n.role==='sfx').from,40);
  const longer=completeSound({objects:[visual],events:[{base:510}]},{brief,files:[],settings:{...settings,seconds:20}});
  const bed=longer.objects.find(n=>n.id==='vb-bed').sound;
  const accent=bed.tracks.at(-1);
  assert.equal(Math.round(accent.notes[0][0]*60/bed.bpm*30),510);
  const pcm=readPcm(Buffer.from(synth({...bed,tracks:[accent]})));
  assert(pcm.subarray(0,510*3200).every(v=>v===0));
  assert(pcm.subarray(510*3200).some(v=>Math.abs(v)>.01));
});
test('只按用户要求关闭声音，静态场景仍配开场声，明确指定音乐不被替换',()=>{
  const program={objects:[{id:'x',kind:'rectangle'}]};
  const roles=suffix=>fill(program,suffix).objects.slice(1).map(o=>o.sound.kind);
  for(const text of ['','不要配音','不需要人声','静音也要能看懂','静音状态下也能看懂'])assert.deepEqual(roles(text),['music','sfx'],text);
  for(const text of ['不要BGM','不要BGM，音效保留','去掉配乐','只保留音效','no music','without music'])assert.deepEqual(roles(text),['sfx'],text);
  for(const text of ['不要音效','不要音效，BGM保持','只要背景音乐','no sound effects'])assert.deepEqual(roles(text),['music'],text);
  for(const text of ['静音','不要音效和BGM','不要BGM、音效','no audio'])assert.deepEqual(roles(text),[],text);
  assert.throws(()=>fill({objects:[{kind:'audio',id:'mute',sound:{...score('coin'),gain:0}}]}),/全静音/);
  const track={kind:'audio',path:'my.wav',required:true,name:'BGM.wav'};
  assert.equal(fill(program,'',[track]).objects[1].path,track.path);
  const regular=completeSound(program,{files:[],settings,brief:'商品广告'});
  assert.equal(regular.objects.length,3);
});
function project(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-game-ad-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  return {directory,body:fixture(directory,false)};
}
test('CLI 原生工程补声后保留可编辑层，重复检查不叠音',async t=>{
  const {directory,body}=project(t);
  const {manifest}=body.doc,scene=manifest.compositions[0];
  scene.timing.events=[];
  scene.objects=[{id:'a',name:'球',component:'Shape',scalable:true,pivot:[120,100],size:[40,40],from:0,to:90,keys:visual.keys.map(k=>({x:0,y:0,opacity:100,scale:100,ease:'smooth',...k}))}];
  manifest.componentVersions.Shape=1;
  assert(await addAdSound(directory,manifest,brief));
  assert(!await addAdSound(directory,manifest,brief));
  assert(scene.objects.some(n=>n.component==='AgentSfx'&&n.from===17&&n.anchor==='a'));
  assert(scene.objects.some(n=>n.component==='Music'));
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  checkDesktopProject(directory,{edits:true});
  const mix=async()=>mixAudio(await prepare({directory,id:scene.id,mode:'export'}));
  const full=await mix();
  assert(full.some(v=>v!==0));
  scene.objects=scene.objects.filter(n=>n.component!=='Music');
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  const fx=await mix();
  assert.equal(Math.floor(fx.findIndex(v=>v!==0)/3200),17);
  assert(full.subarray(0,17*3200).some(v=>v!==0));
});
test('普通制作工具可按需读取专业文档，广告咨询只带需要的专题，不写回画面',async t=>{
  const {directory,body}=project(t);
  const prior=process.env.VIDBRICKS_AD_GUIDES;
  try{
    for(const mode of ['0','1']){
      process.env.VIDBRICKS_AD_GUIDES=mode;
      const tools=new Map();
      register({registerTool:tool=>tools.set(tool.name,tool)});
      const guide=tools.get('video_guide');
      const key='ad-gameplay-design';
      assert(JSON.stringify(guide.parameters).includes(key));
      const load=()=>guide.execute('test',{document:key});
      assert.equal((await load()).content[0].text,videoGuide(key));
    }
  }finally{
    if(prior===undefined)delete process.env.VIDBRICKS_AD_GUIDES;
    else process.env.VIDBRICKS_AD_GUIDES=prior;
  }
  const before=structuredClone(body.doc);
  const ctx={directory,state:await prepare({directory}),signal:AbortSignal.timeout(30000),
    invoke:async({prompt})=>{
      assert(prompt.includes(videoGuide('ad-quality-review')));
      assert(!prompt.includes(videoGuide('ad-sound-design')));
      return JSON.stringify({answer:'焦点偏移'});
    }};
  const result=await assistant(ctx,{...body,action:'consult',prompt:'启用游戏广告专项，评审这条休闲游戏广告',scope:{kind:'all'}});
  assert.equal(result.answer,'焦点偏移');
  assert.deepEqual(body.doc,before);
});
test('App 固定场景不请求额外模型，输出真实分轨 WAV 并在动作帧触发',async t=>{
  const {directory,body}=project(t);
  let calls=0;
  const ctx={directory,signal:AbortSignal.timeout(30000),state:{job:body.doc,registry:new Map()},
    invoke:async({prompt,studio,ad})=>{
      if(!studio)return '{"pass":true}';
      calls++;
      assert(ad&&prompt.includes('# 休闲游戏广告创意总监'));
      return JSON.stringify({objects:[visual]});
    }};
  const result=await studioAgent(ctx,{...body,prompt:brief+'，自动补声',newVideo:true},body.media,{});
  assert.equal(calls,1);
  const audio=result.scene.objects.filter(n=>n.audio);
  assert(audio.some(n=>n.component==='Music'));
  assert(audio.some(n=>n.anchor==='a'&&n.from===17));
  for(const row of audio){
    const bytes=fs.readFileSync(path.join(directory,'public',row.content.asset.default));
    assert.equal(readScore(bytes).tracks.length,1);
    assert(readPcm(bytes).some(v=>Math.abs(v)>.001));
  }
});
