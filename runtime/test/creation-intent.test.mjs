import {retime} from '../src/track-events.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {creationIntent,resourceScope,reviewChoices} from '../creation-intent.mjs';
import {templates} from '../src/effects.mjs';
import {prompt} from './creation-case.mjs';
import {searchResources} from '../../src/resources.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {fixture,example} from './creation-case.mjs';

test('用户修订使原方案失效，推断不充当禁止项',()=>{
  const intent=creationIntent({prompt}),next=creationIntent({prompt},['允许固定棋盘','禁止结算页']);
  assert.equal(intent.strategy,'smart');
  assert.notEqual(intent.revision,next.revision);
  assert.equal(next.user.original,prompt);
  assert.deepEqual(next.user.prohibited,['发射器','同色消除','结算页']);
  for(const value of Object.values(intent.inferred))assert.ok(value.length);
  assert.throws(()=>creationIntent({prompt,strategy:'other'}),/请选择/);
});

const part={assets:[],layers:[{layer:{component:'Shape',name:'发射器'}}]};
const portable=[{name:'旧玩法',hash:'old',category:'gameplay',part},
  {name:'通用算法',hash:'fx',category:'algorithm',effect:templates[1]},
  {name:'旧组件',hash:'legacy',part},
  {name:'Q 弹',hash:'bounce',effect:templates[0]},
  {name:'伪装',hash:'bundle',category:'component',dependencies:['old'],part:{assets:[],layers:[{layer:{component:'Shape'}}]}},
  {name:'组合动作',hash:'action',effect:{...templates[1],dependencies:['bundle']}},
  {name:'递归',hash:'loop',dependencies:['loop'],effect:templates[0]}];
const doc={manifest:{resources:{version:1,portable},compositions:[{id:'A',objects:[{id:'old'}]}]}};
const scope=(strategy,prompt)=>resourceScope(doc,creationIntent({strategy,prompt}),[]);
const ids=(...args)=>searchResources(scope(...args).workspace.manifest).items.map(t=>t.id);
test('四种策略、未知分类、隐含依赖和查询范围',()=>{
  assert.deepEqual(ids('free','测试'),[]);
  assert.deepEqual(ids('free',prompt),['bounce']);
  assert.deepEqual(ids('smart',prompt),['fx','bounce']);
  assert.deepEqual(ids('gameplay',prompt),['fx','bounce']);
  assert.ok(ids('gameplay','沿用旧玩法').includes('old'));
  assert.equal(scope('project','沿用工程').workspace.manifest.compositions[0].objects.length,1);
  assert.equal(scope('smart',prompt).workspace.manifest.compositions[0].objects.length,0);
  assert.throws(()=>resourceScope(doc,creationIntent({prompt}),[],['bundle']),/依赖/);
});
test('验收回查实际选择及冲突对象',()=>{
  const intent=creationIntent({prompt}),allowed=scope('smart',prompt);
  const review=name=>reviewChoices({objects:[{effects:[{id:'bounce'}]}]},{id:'A',layerVersion:1,width:640,height:360,fps:30,timing:{duration:90,events:[]},
    objects:[{id:'mag',name,component:'Shape',pivot:[320,180],size:[50,50],from:0,to:90,effects:[templates[0]]}]},intent,allowed,[]);
  assert.equal(review('磁铁')[0].reason,'用户点名复用');
  assert.throws(()=>review('发射器'),/mag.*禁止发射器/);
});
test('仅用户明确命令可以扩大检索范围，引用、否定、提问不授权',()=>{
  for(const prompt of ['不要沿用旧玩法','@【素材 · 基于已有工程】','“沿用旧玩法”','可以沿用已有玩法吗？'])
    assert.equal(creationIntent({prompt}).strategy,'smart');
  assert.equal(creationIntent({prompt:'请沿用旧玩法'}).strategy,'gameplay');
  assert.equal(creationIntent({prompt:'基于已有工程'}).strategy,'project');
  assert.equal(creationIntent({prompt:'沿用旧玩法'},['改为自由创作']).strategy,'free');
});

test('中途修改使旧副本失效，后续检索和重试均无法越过复用范围',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true);
  let old,send,round=0;
  const result=await studioAgent({directory,signal:AbortSignal.timeout(10000),state:{registry:new Map()},onSteer:fn=>send=fn,
    invoke:async({prompt,cwd,onSteer,signal})=>{
      const data=JSON.parse(fs.readFileSync(path.join(cwd,'vidbricks-project.json')));
      if(!round++){
        assert.equal(searchResources(data).total,2);
        old=cwd;
        onSteer(()=>{});send('自由创作。'+body.prompt);
        signal.throwIfAborted();
      }
      assert(!fs.existsSync(old));
      assert.deepEqual(searchResources(data).items.map(t=>t.id),['bounce']);
      assert(!prompt.includes('旧泡泡射击'));
      const program=example(true);
      if(round===2)program.objects[0].name='发射器';
      else assert.match(prompt,/sky.*禁止发射器/);
      return JSON.stringify(program);
    }},{...body,prompt:'沿用旧玩法'},body.media,{});
  assert.equal(result.intent.strategy,'free');
  assert.equal(result.choices[0].id,'bounce');
  assert.equal(round,3);
});

import {requirementAt} from '../src/creation-requirements.mjs';
test('P2-B 按镜头、对象、字段和时间覆盖，保留原话、历史和未冲突要求',()=>{
  const body={id:'A',prompt:'第一镜放大 gel-23 第二镜缩小 gel-23，修改 gel-23 颜色',
    doc:{manifest:{compositions:[{id:'A',objects:[{id:'gel-23'}],shots:[{from:0,to:30},{from:30,to:90}]}]}}};
  const intent=creationIntent(body,['第 35 到 40 帧放大 gel-23']);
  const rows=intent.user.records;
  const at=(f,field='size')=>requirementAt(rows,field,{frame:f},'gel-23');
  assert.equal(at(12).shot,1);
  assert.equal(at(34).shot,2);
  assert.equal(at(36).raw,'第 35 到 40 帧放大 gel-23');
  assert.equal(at(40).turn,1);
  assert.deepEqual(at(40).replaces,[at(41).id]);
  assert.equal(at(36,'color').turn,0);
  assert(rows.every(r=>r.source==='user'));
  assert.equal(intent.user.original,body.prompt);
});
import {requestScope} from '../src/creation-impact.mjs';
import {intent as route} from '../src/editor/intent.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {revisionCase} from './creation-case.mjs';
test('P2-B 否定、引语、示例与例外的作用范围',()=>{
  for(const prompt of ['别再出现发射器','但不要发射器','请去掉发射器'])assert.deepEqual(creationIntent({prompt}).user.prohibited,['发射器']);
  assert.deepEqual(creationIntent({prompt:"Don't use the launcher, keep the magnet"}).user.prohibited,['launcher']);
  assert.deepEqual(creationIntent({prompt:'参考“不要棋盘”，例如禁止射击，@【素材 · 不要发射器】'}).user.prohibited,[]);
  const text='这次改四球\n还是五球，最后一次例外';
  const intent=creationIntent({prompt:'这次改四球'},['还是五球，最后一次例外']);
  assert.equal(requirementAt(intent.user.records,'sources',{last:false}).value,5);
  assert.equal(requirementAt(intent.user.records,'sources',{last:true}).value,4);
  const scene={objects:[],timing:{events:[{base:50,id:'b',sources:[],result:'y'},{base:10,id:'a',sources:[],result:'x'}]}};
  assert.deepEqual(requestScope(scene,{prompt:text}),{kind:'operation',event:'b',count:4});
});
test('P2-B 试想四球只产生独立预览，单对象 delta 不加请求',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false),base=compileScene(revisionCase(),{...body,brief:'',files:body.media}).scene;
  body.doc=replaceScene(body.doc,body.id,base);
  let calls=0;
  const run=(prompt,proposal,previous)=>studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    invoke:async()=>{calls++;return JSON.stringify(proposal);}}, {...body,prompt},body.media,{},previous);
  for(const prompt of ['如果改四球会怎样？','What if we used four balls?']){
    assert.equal(route(prompt),'generate');
    assert(creationIntent({prompt}).user.previewOnly);
  }
  const trial=await run('如果改四球会怎样？',revisionCase('four'));
  assert(trial.previewOnly);
  assert.equal(trial.scene.timing.events[0].sources.length,4);
  assert.equal(base.timing.events[0].sources.length,5);
  const normal=await run('只放大 gel-23',{delta:{id:'gel-23',changes:{size:[50,50]}}},trial);
  assert(!normal.previewOnly);
  assert.equal(normal.scene.timing.events[0].sources.length,5);
  assert(!normal.intent.user.records.some(r=>r.field==='sources'));
  assert.equal(calls,2);
});
test('P2-B 从历史中仅取所点名的曲线、动作或外观，不能拆开时说明缺口',()=>{
  const old={scene:{width:640,height:360,fps:30,objects:[{id:'pawn',name:'棋子',component:'Shape',props:{tint:'#112233'},pivot:[50,40],
    keys:[0,10].map(f=>({f,x:f,y:0,scale:100,opacity:100,ease:'linear'})),effects:[templates[0]],eventId:'win'},
    {id:'launch',name:'发射器'}]}};
  const get=(prompt,previous)=>resourceScope({manifest:{compositions:[]}},creationIntent({prompt}),[],[],previous);
  for(const [text,field] of [['只取 Q 弹','effect'],['只复用 pawn 的动作','effect'],['仅提取 pawn 的外观','part']]){
    const limited=get(text,old);
    assert.equal(limited.portable.length,1);
    assert(limited.portable[0][field]);
    assert(!/发射器|win|棋子|launch/.test(JSON.stringify(limited.workspace)));
    assert(limited.extraction.exact);
  }
  assert.match(get('只复用 Q 弹').extraction.note,/近似/);
  assert.throws(()=>get('只复用 Q 弹，完全一致'),/原件/);
});

test('P2-B 按分镜检查直接与父组引用，禁用依赖不能通过项目模式或新声明绕过',()=>{
  const intent=creationIntent({prompt:'第一镜保留发射器，后面别再出现'});
  assert.equal(route(intent.user.original),'generate');
  assert.equal(route('沿用旧玩法，但不要发射器'),'generate');
  const shots=[{name:'开场',from:0,to:30},{name:'后续',from:30,to:90}];
  const rows=[{id:'base',name:'发射器',from:0,to:30},{id:'body',name:'外壳',from:0,to:30,parentId:'base'}];
  const events=[];
  const check=()=>reviewChoices({objects:rows},{shots,objects:rows,timing:{duration:90,events}},intent,{portable:[]},[]);
  check();
  rows[1].to=60;assert.throws(check,/body.*30.*禁止发射器/);
  rows[1].to=30;rows[0].to=60;assert.throws(check,/base.*30.*禁止发射器/);
  rows[0].to=30;
  events.push({id:'hiddenEvent',sources:['body'],base:30});
  assert.throws(check,/hiddenEvent.*30.*禁止发射器/);
  events.pop();
  rows[1].dependencies=['hidden'];assert.throws(check,/未授权/);
  const filtered=scope('project','沿用旧玩法，但不要发射器');
  assert.deepEqual(filtered.portable.map(t=>t.hash),['fx','bounce']);
  assert(!JSON.stringify(filtered.workspace).includes('发射器'));
});
test('P2-B 更爽一点只合入反馈，保留原事件、失败结局与无关手调',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true);
  const input=revisionCase();
  input.objects.push({id:'ending',kind:'text',text:'失败',from:65});
  const base=compileScene(input,{...body,brief:'',files:body.media}).scene;
  body.doc=replaceScene(body.doc,body.id,base);
  body.doc.values.content={'gel-23':{asset:'gel-2.svg'}};
  const proposal=revisionCase('four');
  proposal.objects.push({id:'ending',kind:'text',text:'胜利',from:65});
  proposal.objects.find(n=>n.id==='spark').effects=[{id:'bounce'}];
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(18000),
    invoke:async()=>JSON.stringify(proposal)}, {...body,prompt:'更爽一点'},body.media,{});
  assert.equal(result.scene.objects.find(n=>n.id==='ending').content.text,'失败');
  assert.equal(result.scene.objects.find(n=>n.id==='spark').effects[0].id,'vb-bounce');
  assert.deepEqual(result.scene.timing,base.timing);
  assert.deepEqual(result.final.values,body.doc.values);
});

test('P2-B 中途改口后重新定位最后一次融合，首个五球事件保留',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true),program=revisionCase();
  program.objects.push({id:'early',kind:'ellipse',pivot:[80,300],size:[34,34],from:25,props:{tint:'#24cdc3'}});
  program.simulation.objects.push({id:'early',states:[{f:25,position:[80,300]}]});
  program.simulation.events.unshift({id:'first',f:25,sources:[2,5,8,11,14].map(k=>'gel-'+k),result:'early'});
  const base=compileScene(program,{...body,brief:'',files:body.media}).scene;
  body.doc=replaceScene(body.doc,body.id,base);
  let send,round=0,redirects=0;
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    onSteer:fn=>send=fn,report:e=>{if(e.phase==='redirected')redirects++;},
    invoke:async({onSteer,prompt,signal})=>{
      const {operation}=JSON.parse(prompt.split('\n').at(-1));
      if(!round++){
        assert.equal(operation.event.id,'first');
        onSteer(()=>{});send('还是五球，最后一次例外');
        assert(signal.aborted);
        return JSON.stringify(program);
      }
      assert.equal(operation.event.id,'fusion');
      assert.equal(operation.count,4);
      return JSON.stringify(revisionCase('four'));
    }},{...body,prompt:'这次让四个飞进去',frame:25},body.media,{});
  assert.equal(round,2);assert.equal(redirects,1);
  assert.deepEqual(result.scene.timing.events[0],base.timing.events[0]);
  assert.equal(result.scene.timing.events[1].sources.length,4);
  assert.equal(base.timing.events[1].sources.length,5);
  assert.equal(result.report.validation.gameplay,'passed');
  assert.equal(result.report.validation.evidence.at(-1).assertions[0].turn,1);
});

for(const old of [false,true])test('P2-B 跨镜头保留、禁止与资源过滤 · '+(old?'旧玩法':'空库'),async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,old);
  body.autoSound=false;
  const plan={name:'转场',shots:[{name:'开场',from:0,to:30},{name:'后续',from:30,to:90}],objects:[
    {id:'launch',name:'发射器',kind:'rectangle',size:[25,90],to:30,props:{tint:'#ffaa44'}},
    {id:'orb',name:'气球',kind:'ellipse',size:[28,28],from:30,motion:{x:'-80+160*t'},props:{tint:'#0099ff'}}
  ]};
  let calls=0;
  const ctx={directory,state:{registry:new Map()},signal:AbortSignal.timeout(25000),invoke:async({cwd,prompt})=>{
    calls++;
    if(calls===1)return JSON.stringify(plan);
    assert.doesNotMatch(prompt,/旧泡泡射击|launch/);
    const manifest=JSON.parse(fs.readFileSync(path.join(cwd,'vidbricks-project.json')));
    assert.deepEqual(searchResources(manifest).items.map(t=>t.id),old?['bounce']:[]);
    return JSON.stringify({...plan,objects:plan.objects.slice(1)});
  }};
  const result=await studioAgent(ctx,{...body,prompt:'第一镜保留发射器，后面别再出现'},body.media,{});
  assert.equal(result.scene.objects[0].to,30);
  assert.equal(result.scene.shots.length,2);
  const clean=await studioAgent(ctx,{...body,prompt:'沿用旧玩法，但不要发射器'},body.media,{linked:{objects:['发射器','launch']}},result);
  assert.equal(calls,2);
  assert.deepEqual(clean.scene.objects.map(n=>n.id),['orb']);
});

test('R1.2 生成中新意见追加目标，旧回调不可覆盖当前轮次',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true),program=revisionCase('size');
  program.objects.find(n=>n.id==='gel-24').size=[56,56];
  const base=compileScene(revisionCase(),{...body,brief:'',files:body.media}).scene;
  body.doc=replaceScene(body.doc,body.id,base);
  let send,stale,round=0;
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    onSteer:fn=>send=fn,invoke:async({onSteer,signal,prompt})=>{
      onSteer(()=>{});
      if(!round++){
        stale=send;
        send('同时放大 gel-24 的尺寸');
        assert(signal.aborted);
      }else{
        assert.throws(()=>stale('撤回 gel-23'),/过期/);
        assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)).edits.map(e=>e.target),['gel-23','gel-24']);
      }
      return JSON.stringify(program);
    }},{...body,prompt:'放大 gel-23 的尺寸'},body.media,{});
  assert.equal(round,2);
  assert.throws(()=>send('撤回 gel-24'),/过期/);
  const sizes=scene=>['gel-23','gel-24'].map(id=>scene.objects.find(n=>n.id===id).size[0]);
  assert.deepEqual(sizes(result.final.manifest.compositions[0]),[52,56]);
  assert.deepEqual(sizes(base),[36,36]);
  assert.deepEqual(result.intent.user.records.map(r=>r.object),['gel-23','gel-24']);
});

test('R1.3 全局保留、跟随最终镜头、绝对帧和事件定位分别核对',()=>{
  const launcher={id:'launch',name:'发射器',from:0,to:50},title={id:'title',name:'标题',from:0,to:90};
  const shots=end=>[{from:0,to:end},{from:end,to:90}];
  const old={id:'A',objects:[launcher],shots:shots(50),timing:{duration:90,events:[{id:'hit',base:50}]}};
  const check=(prompt,objects,end=30,events=[{id:'hit',base:45}])=>{
    const intent=creationIntent({prompt,id:'A',doc:{manifest:{compositions:[old]}}});
    return reviewChoices({objects},{objects,shots:end?shots(end):[],timing:{duration:90,events}},intent,{portable:[]},[]);
  };
  assert.throws(()=>check('保留发射器，添加标题',[title]),/缺少.*发射器/);
  check('保留发射器，添加标题',[title,launcher]);
  const prompt='第一镜保留发射器，后面别再出现';
  assert.throws(()=>check(prompt,[launcher]),/第 30 帧.*禁止发射器/);
  check(prompt,[{...launcher,to:30}]);
  assert.throws(()=>check(prompt,[launcher],0),/缺少指定镜头/);
  check('第 45 帧保留发射器',[launcher]);
  assert.throws(()=>check('第 45 帧保留发射器',[{...launcher,to:45}]),/缺少.*发射器/);
  check('事件 hit 时保留发射器',[{...launcher,from:45,to:46}]);
  assert.throws(()=>check('事件 hit 时保留发射器',[{...launcher,to:45}]),/缺少.*发射器/);
  assert.throws(()=>check('事件 hit 时保留发射器',[launcher],30,[]),/缺少.*hit/);
});

test('R3.5 点名效果要在实际可见区间作用于有效通道',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-intent-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,true),intent=creationIntent({...body,prompt:'复用 Q 弹'});
  const scope=resourceScope(body.doc,intent,body.media,['bounce']);
  const program=example(true);
  const scene=compileScene(program,{...body,brief:'',files:body.media},scope.portable).scene;
  const target=scene.objects.find(n=>n.id==='merged'),fx=target.effects[0];
  const review=(values={})=>reviewChoices(program,scene,intent,scope,[],values)[0];
  assert.equal(review().effectStatus,'active');
  fx.delay=100;
  assert.throws(()=>review(),/未生效/);
  fx.delay=.4;
  const edit=edits=>({layers:{[body.id]:{components:{},edits}}});
  assert.throws(()=>review(edit({merged:{out:70}})),/未生效/);
  target.parentId='float';
  assert.throws(()=>review(edit({float:{hidden:true}})),/未生效/);
  assert.equal(review().effectStatus,'active');
  fx.delay=1.2;
  assert.throws(()=>review(),/未生效/);
  const fast=retime(scene,2,[]);
  assert.equal(reviewChoices(program,fast,intent,scope,[])[0].effectStatus,'active');
  fx.delay=0;
  fx.disabled=true;
  assert.throws(()=>review(),/未生效/);
});

test('分层要求保留在原话中，不误作对象；同名对象与保留主体仍要核验',async()=>{
  const {requirements}=await import('../src/creation-requirements.mjs');
  const prompt='保留独立可编辑图层，保留地标';
  const rows=requirements({prompt},[]);
  assert(rows.some(r=>r.field==='brief'&&r.value==='保留独立可编辑图层'));
  assert(rows.some(r=>r.field==='presence'&&r.object==='地标'));
  const scene={id:'s',objects:[{id:'a',name:'独立可编辑图层'}]};
  assert.equal(requirements({prompt,id:'s',doc:{manifest:{compositions:[scene]}}},[])[0].field,'presence');
});

test('从固定时长工程新建视频时保留时长并在空白副本声明时间接口',()=>{
  const source={manifest:{compositions:[{id:'fixed',width:640,height:360,fps:30,duration:180,objects:[]},
    {id:'clock',width:640,height:360,fps:30,timing:{duration:120,events:[]},objects:[]}]}};
  const original=structuredClone(source);
  const isolated=resourceScope(source,creationIntent({strategy:'free',prompt:'从头制作'}),[]).workspace;
  assert.equal(isolated.manifest.timingVersion,1);
  assert.deepEqual(isolated.manifest.compositions.map(c=>c.timing.duration),[180,120]);
  assert.deepEqual(source,original);
});
