import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from './creation-case.mjs';
import {gameplayRequest,requirements} from '../src/creation-requirements.mjs';
import {compileScene} from '../agent-scene.mjs';
import {observe} from '../../src/agent-observe.mjs';
import {checkWorkspace} from '../agent-review.mjs';
import {creativeQuality} from '../creative-quality.mjs';
import {activity,unitWarnings} from '../requirement-evidence.mjs';
import {saveJson} from '../../src/files.mjs';
import {reviewField} from '../../src/production-transport.mjs';
import {evidenceLedger} from '../../src/agent-feedback.mjs';

const brief='参考这个素材的玩法';
function setup(t){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'vb-action-proof-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true,maxRetries:3}));
  const {id,settings,media}=fixture(folder,false);
  const config={id,settings,files:media,author:true,brief};
  saveJson(path.join(folder,'.studio.json'),config);
  const signal=AbortSignal.timeout(90000);
  const ledger=evidenceLedger();
  return {folder,config,ledger,write:program=>saveJson(path.join(folder,'scene.json'),program),
    verify:async review=>(await checkWorkspace(folder,signal,undefined,false,undefined,{},ledger,review&&reviewField.parse(review))).details};
}
const orb={kind:'ellipse',id:'orb',size:[80,80],pivot:[120,115]};
const verdict=(revision,frames,ids=['orb'])=>({revision,pass:true,evidence:{gameplay:{frames,ids,pass:true,finding:'主体向右移至新位置'}}});

test('普通玩法保留原始约束，排除示例、附件名、引号、静态图和后续取消',()=>{
  assert.deepEqual(requirements({prompt:brief},[]).map(r=>[r.raw,r.field,r.value]),[[brief,'gameplay','reference']]);
  assert.equal(gameplayRequest(brief+'@【素材 · demo.mp4】').value,'reference');
  assert.equal(gameplayRequest('展示消除玩法').value,'demonstrate');
  for(const text of ['例如参考玩法','制作海报，标题“参考玩法”','参考@【素材 · 玩法.mp4】','不要参考玩法','保留原玩法','参考玩法，只要静态示意图'])
    assert.equal(gameplayRequest(text),undefined,text);
  assert.equal(gameplayRequest(brief,'不需要展示玩法'),undefined);
  assert(requirements({prompt:'禁止使用旧玩法'},[]).some(r=>r.field==='presence'&&r.value==='exclude'&&r.object==='旧玩法'));
});

test('静止主体、假事件和加分切换不得冒充操作。异常单位只提示，不擅改',async t=>{
  const {write,verify}=setup(t);
  write({objects:[orb,{id:'spark',kind:'ellipse',opacity:.95},
    {id:'score',kind:'text',text:'+10',from:42}],events:[{id:'tap',name:'点击',base:42,min:42,max:42}]});
  const first=await verify();
  assert(first.changed);
  assert.match(first.validation.warnings.join(' '),/spark.*0.95%/);
  assert.equal(first.validation.structure,'passed');
  const result=await verify(verdict(first.revision,[0,89]));
  assert.equal(result.validation.requirements.status,'unverified');
  assert.match(result.next,/连续状态/);
  const evidence=Object.fromEntries(['gameplay','motion','art','creative'].map(k=>[k,{frames:[0,89],finding:'仅有片尾变化',pass:true}]));
  const validation={structure:'passed',gameplay:'unverified',audio:{status:'passed',events:1},samples:[{cue:true,readability:'indistinct'}]};
  assert(!creativeQuality({validation,changed:true,frames:[0,89]},{pass:true,evidence},brief).passed);
});

test('纯全屏闪光不能证明玩法；无动作要求的静态稿照常可用',async t=>{
  const {write,verify,config,folder}=setup(t);
  const flash={kind:'rectangle',id:'flash',size:[640,360],props:{tint:'#ffffff',radius:0},
    keys:[{f:0,opacity:0},{f:33,opacity:100}]};
  write({objects:[orb,flash]});
  const first=await verify();
  assert(first.changed);
  const claim=verdict(first.revision,[0,89],['orb','flash']);
  assert.equal((await verify(claim)).validation.requirements.status,'unverified');
  saveJson(path.join(folder,'.studio.json'),{...config,brief:'参考玩法，只要静态示意图'});
  write({objects:[orb]});
  const still=await verify();
  assert(!still.changed&&!still.validation.action);
  assert.equal(still.validation.requirements.status,'passed');
});

test('原生自绘按时间直接绘制，真实画面能证明主体变化且不要求关键帧或事件',async t=>{
  const {write,verify,folder}=setup(t);
  const dir=path.join(folder,'drawings');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'art.tsx'),
    'export default {Marker:({frame}:{frame:number})=><svg width="320" height="160"><circle cx={32+frame*2} cy="80" r="24" fill="#aaccff"/></svg>}');
  write({objects:[{id:'orb',component:'Marker',size:[320,160]}],components:[{name:'Marker'}]});
  const first=await verify();
  assert.equal(first.validation.motionSources.tracks,0);
  const result=await verify(verdict(first.revision,[0,89]));
  assert.equal(result.validation.requirements.status,'passed',JSON.stringify(result.validation));
  assert.deepEqual(result.validation.action.witness.changes,['render']);
});

test('按分层要求验证普通图层的独显和真实位移，不依赖模型声明的集合',async t=>{
  const {write,verify,config,folder}=setup(t);
  saveJson(path.join(folder,'.studio.json'),{...config,brief:'分层制作静态海报'});
  write({objects:[orb]});
  const flat=await verify();
  assert.equal(flat.validation.requirements.status,'unverified');
  assert.equal(flat.validation.instances.length,1);
  write({objects:[orb,{...orb,id:'second',pivot:[390,110]}]});
  const layered=await verify();
  assert.equal(layered.validation.requirements.status,'passed');
  assert.deepEqual(layered.validation.instances.map(n=>n.id),['orb','second']);
  assert(!layered.validation.action);
});

test('时段、目标与版本决定证据，技术检查不覆盖复核结果。支持动态自选帧',async t=>{
  const {verify,write,ledger,config,folder}=setup(t);
  const moving={...orb,keys:[{f:0},{f:30},{f:51,x:230}]};
  write({objects:[moving,{...orb,id:'other',pivot:[420,150]}]});
  const first=await verify();
  assert.equal(first.validation.requirements.status,'unverified');
  for(const payload of [verdict(first.revision,[0,89],['other']),verdict(first.revision,[0,18]),verdict(first.revision,[0,73])])
    assert.equal((await verify(payload)).validation.requirements.status,'unverified');
  ledger.observe({type:'tool_execution_end',toolName:'video_pick',result:{content:[{type:'image',data:'AA=='}],
    details:{composition:config.id,revision:first.revision,frames:[{frame:43,seconds:43/30}]}}});
  const choice=verdict(first.revision,[0,43]);
  assert.equal((await verify(choice)).validation.requirements.status,'unverified');
  const frame=await observe(folder,'video_pick',{source:'draft',frames:[43]},t.signal,{studio:true});
  assert.equal(frame.details.revision,first.revision);
  ledger.observe({type:'tool_execution_end',toolName:'video_pick',result:frame});
  const result=await verify(choice);
  assert.equal(result.validation.requirements.status,'passed',JSON.stringify(result.validation));
  assert.deepEqual(result.validation.action.witness.ids,['orb']);
  assert.deepEqual((await verify()).validation.requirements,result.validation.requirements);
  write({objects:[{...moving,pivot:[220,125]}]});
  await assert.rejects(verify(choice),/版本/);
});

test('必用素材不能以零音量或隐形父组交付，有效淡入合法',t=>{
  const {config}=setup(t);
  const compile=(object,path,extra=[])=>compileScene({objects:[object,...extra]},{...config,brief:'',
    files:config.files.map(f=>({...f,required:f.path===path}))});
  assert.throws(()=>compile({kind:'audio',id:'cue',path:'hit.wav',volume:0},'hit.wav',[orb]),/未使用指定素材/);
  const picture={id:'pic',kind:'image',path:'gel-1.svg',parentId:'group'};
  assert.throws(()=>compile(picture,picture.path,[{kind:'group',id:'group',opacity:0}]),/未使用指定素材/);
  const {scene}=compile(picture,picture.path,[{kind:'group',id:'group',opacity:0,keys:[{f:0},{f:35,opacity:100}]}]);
  assert.deepEqual(unitWarnings(scene,{}),[]);
  for(const component of ['Video','ArtworkClock']){
    const clock={...scene,objects:[{...scene.objects[0],component,parentId:undefined}]};
    delete clock.objects[0].content;
    const proof=activity({scene:clock,values:{},components:[{name:'ArtworkClock'}],frames:[7,41],differences:[0,1]});
    assert.deepEqual(proof.changes[0].changes,['render']);
  }
});
