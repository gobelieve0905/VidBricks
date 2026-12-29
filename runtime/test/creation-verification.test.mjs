import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,example,prompt} from './creation-case.mjs';
import {levels} from './rule-case.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {compileScene} from '../agent-scene.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {expectations,verifyEvents} from '../creation-verification.mjs';

test('后续关卡按归属规则核对，同时保留较早关卡的用户要求',()=>{
  const program=levels();
  for(const segment of program.playback.segments.slice(1))segment.rules[0].count=4;
  const options={id:'cascade',settings:{width:640,height:360,seconds:3,fps:30},brief:'',files:[{path:'hit.wav',kind:'audio'}]};
  const scene=compileScene(program,options).scene;
  const check=prompt=>verifyEvents(scene,{},expectations(creationIntent({prompt})));
  const later=check('从第二关起都四个同色球融合');
  assert.equal(later.gameplay,'passed');
  assert.deepEqual(later.evidence.map(e=>e.sources.length),[4,4]);
  assert(later.evidence.every(e=>e.assertions.length===2));
  assert.deepEqual(check('五球融合，从第二关起都四球融合').evidence.map(e=>e.sources.length),[5,4,4]);
  assert.throws(()=>check('三球融合，从第二关起都四球融合'),/实际 5 个/);
  assert.throws(()=>check('从第三关起都五球融合'),/实际 4 个/);
  assert.equal(check('从第四关起都四球融合').gameplay,'unverified');
});

test('并行组装片段按规则归属取证，关卡顺序、重叠时刻和缺失起点不能混用',()=>{
  const objects=[],segments=[];
  for(const [level,name,count] of [[6,'pack',3],[2,'label',2]]){
    const ids=Array.from({length:count},(_,i)=>name+i);
    const bodies=ids.map((id,i)=>({id,position:[80+24*i,40*level]}));
    bodies.push({id:name,position:[140,40*level],dormant:true});
    for(const {id} of bodies)objects.push({id,kind:'rectangle',size:[18,12]});
    segments.push({level,from:0,to:30,seed:level,bodies,rules:[
      {id:name+'-start',op:'merge',when:['gt','elapsed',10],ids,count,outputs:[name]}]});
  }
  const scene=compileScene({objects,playback:{version:1,segments}},
    {id:'assembly',settings:{width:480,height:320,seconds:1,fps:30},brief:'',files:[]}).scene;
  const check=prompt=>verifyEvents(scene,{},expectations(creationIntent({prompt})));
  const report=check('从第6关开始，让3个参与');
  assert.equal(report.gameplay,'passed');
  assert.deepEqual(report.evidence.map(e=>e.result),['pack']);
  assert.throws(()=>check('从第6关开始，让2个参与'),/实际 3 个/);
  assert.equal(check('从第5关开始，让3个参与').gameplay,'unverified');
  assert.throws(()=>check('从第0关开始，让3个参与'),/起始关卡无效/);
  assert.doesNotThrow(()=>creationIntent({prompt:'从第0关开始展示标题'}));
  assert.throws(()=>check('让3个参与'),/实际 2 个/);
});

// These are end-to-end render checks. A repair can start several real
// browser passes on a shared runner. Cancel the entire case, including
// rendering, from the test runner instead of timing out mid-repair.
const renderCheck={timeout:90_000};
for(const old of [false,true])test('P2-B 无参考同色断言不可改写，阵营与外观分开 · '+(old?'旧玩法':'空库'),renderCheck,async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-evidence-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,old),program=example(old);
  body.prompt=prompt.replace('五球融合','五个同色球融合');
  program.simulation.events.push({id:'pull',action:'attract',f:20,sources:['gel-4','gel-7']});
  const expected=expectations(creationIntent(body));
  const compile=()=>compileScene(program,{...body,brief:prompt,files:body.media},body.doc.manifest.resources?.portable).scene;
  const unknown=verifyEvents(compile(),{},expected);
  assert.equal(unknown.gameplay,'unverified');
  assert.match(unknown.missing.join(' '),/阵营/);
  for(const track of program.simulation.objects)track.team='pink';
  const valid=compile();
  const checked=verifyEvents(valid,{content:{'gel-1':{asset:'gel-2.svg'}}},expected);
  assert.equal(checked.gameplay,'passed');assert.equal(checked.visual,'review');
  assert.match(checked.warnings.join(' '),/外观不同/);
  assert.equal(checked.evidence.find(e=>e.result).assertions.length,2);
  const offscreen=structuredClone(valid);
  offscreen.objects.find(n=>n.id==='merged').pivot=[1024,180];
  assert.match(verifyEvents(offscreen,{},expected).warnings.join(' '),/merged.*60.*画面外/);
  program.simulation.objects[0].team='green';
  program.assertions=[];program.checks=[];
  assert.throws(()=>verifyEvents(compile(),{},expected),/gel-1.*60.*异色/);
  const issues=[],sites=[];let calls=0;
  const result=await studioAgent({directory,state:{registry:new Map()},signal:t.signal,
    report:e=>{if(e.problem)sites.push(e);if(e.issue)issues.push(e.issue);},invoke:async({prompt})=>{
      if(calls++){
        assert.match(prompt,/异色逻辑阵营/);
        program.simulation.objects[0].team='pink';
      }
      return JSON.stringify(program);
    }},body,body.media,{});
  assert.equal(calls,2);
  assert.equal(issues[0].structure,'passed');assert.equal(issues[0].gameplay,'failed');
  assert.equal(issues[0].frame,60);
  assert.equal(sites.length,1);
  assert.equal(sites[0].problem.object,'gel-1');
  assert.deepEqual(sites[0].frames,[59,60,61]);
  assert.match(sites[0].image,/^iVBOR/);
  assert.match(issues[0].fix,/参与者/);
  assert.equal(result.report.validation.samples[0].readability,'review');
  assert.equal(result.report.validation.gameplay,'passed');
  assert.equal(result.report.validation.evidence[0].assertions[0].source,'user');
});

import {verifyCategories} from '../creation-verification.mjs';
test('P2-B 逐类逐层验证 8、48、3，拒绝同总数错配、重复来源与错误父级',renderCheck,async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-evidence-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  body.prompt='8 根绳子每根 6 颗珠子及 3 个容器，均可独立编辑';
  const expected=expectations(creationIntent(body));
  assert.deepEqual(expected.categories.map(c=>c.count),[8,48,3]);
  body.prompt='八根绳子每根六颗珠子及三个容器，全部可独立编辑';
  const chinese=expectations(creationIntent(body));
  assert.deepEqual(chinese.categories.map(c=>c.count),[8,48,3]);
  const lone=compileScene({objects:[{id:'lone',kind:'ellipse',size:[40,40]}]},{...body,files:body.media,brief:''}).scene;
  assert.throws(()=>verifyCategories(lone,{},chinese),/8 个独立主体/);
  const objects=[],sets=expected.categories.map(({name,count})=>({name,count,ids:[]}));
  const add=(i,row)=>{sets[i].ids.push(row.id);objects.push({...row,role:sets[i].name});};
  for(let i=0;i<8;i++){
    const id='rope-'+i,x=44+i*76;
    add(0,{kind:'group',id,pivot:[x,140]});
    objects.push({id:'line-'+i,parentId:id,kind:'rectangle',pivot:[x,140],size:[4,260],props:{tint:'#bb8811'}});
    for(let j=0;j<6;j++)add(1,{id:'bead-'+i+'-'+j,parentId:id,kind:'ellipse',pivot:[x,28+j*42],size:[25,25],props:{tint:'#f45d21'}});
  }
  for(let i=0;i<3;i++)add(2,{kind:'rectangle',id:'box-'+i,pivot:[125+i*185,318],size:[152,48],props:{tint:'#119999'}});
  const program={objects,editableSets:sets};
  const {scene}=compileScene(program,{...body,files:body.media,brief:''});
  const check=s=>verifyCategories(s,{},expected,sets);
  assert.deepEqual(check(scene).map(c=>c.ids.length),[8,48,3]);
  assert.deepEqual(verifyCategories(scene,{},chinese,sets).map(c=>c.ids.length),[8,48,3]);
  const duplicate=structuredClone(sets);
  duplicate[1].ids[0]=duplicate[1].ids[1];
  assert.throws(()=>verifyCategories(scene,{},chinese,duplicate),/重复/);
  const decoration=structuredClone(scene);
  decoration.objects.find(n=>n.id==='bead-0-0').role='装饰';
  assert.throws(()=>verifyCategories(decoration,{},chinese,sets),/独立|装饰/);
  const bad=structuredClone(scene);
  bad.objects.find(n=>n.id==='bead-0-0').parentId='rope-1';
  assert.throws(()=>check(bad),/rope-0.*6 个珠子/);
  bad.objects.find(n=>n.id==='bead-0-0').role='容器';
  assert.throws(()=>check(bad),/身份|独立/);
  const repeated=structuredClone(scene);
  repeated.timing.events=[{sources:['bead-0-1'],result:'bead-0-0'}];
  assert.throws(()=>check(repeated),/48.*47/);
  const result=await studioAgent({directory,state:{registry:new Map()},signal:t.signal,
    invoke:async()=>JSON.stringify(program)},body,body.media,{});
  assert.equal(result.report.subjects,59);
  assert.equal(result.report.validation.categories[1].ids.length,48);
});

test('R3.1 时间标记不能替代独立来源，顶层和已编译事件复验交接',()=>{
  const options={id:'A',settings:{width:640,height:360,seconds:3,fps:30},brief:'',files:[]};
  const marker={id:'join',name:'融合',base:20,min:20,max:20};
  const objects=['one','two','three','four','five','joined'].map(id=>({id,kind:'ellipse',size:[25,25],
    ...(id==='joined'?{from:20}:{to:20})}));
  const sources=objects.slice(0,5).map(n=>n.id),result='joined';
  const compile=p=>compileScene({objects,...p},options).scene;
  const expected=expectations(creationIntent({prompt:'五球融合'}));
  assert.equal(verifyEvents(compile({events:[marker]}),{},expected).gameplay,'unverified');
  assert.throws(()=>compile({events:[{...marker,sources:Array(5).fill('one'),result}]}),/来源|轨道|引用/);
  assert.throws(()=>compile({events:[{...marker,sources,result}]}),/来源|轨道|引用/);
  const simulation={unit:'frame',objects:objects.map(n=>({id:n.id,states:[{f:n.from??0,position:[100,120]}]})),events:[]};
  const scene=compile({events:[{...marker,sources,result}],simulation});
  assert.equal(verifyEvents(scene,{},expected).gameplay,'passed');
  for(const change of [
    s=>s.timing.events[0].sources=Array(5).fill('one'),
    s=>s.trackIds=s.trackIds.slice(1),
    s=>s.objects[0].to=18,
    s=>s.objects.at(-1).from=21
  ]){
    const bad=structuredClone(scene);
    change(bad);
    assert.throws(()=>verifyEvents(bad,{},expected),/引用|来源|结果/);
  }
  assert.throws(()=>verifyEvents(scene,{layers:{A:{components:{},edits:{one:{hidden:true}}}}},expected),/来源/);
});

test('R3.2 先吸引后融合，逐个检查受力者，缺证据保持未验证',()=>{
  const p=example(false);
  const options={id:'A',settings:{width:640,height:360,seconds:3,fps:30},brief:'',
    files:['gel-0.svg','gel-1.svg','gel-2.svg','hit.wav'].map(path=>({path,kind:path.endsWith('wav')?'audio':'image'}))};
  const expected=expectations(creationIntent({prompt:'只吸同色，五球融合'}));
  const check=()=>verifyEvents(compileScene(p,options).scene,{},expected);
  for(const t of p.simulation.objects)t.team='a';
  const pull={id:'pull',name:'吸引',f:20,sources:['gel-1','gel-2']};
  p.simulation.events.unshift(pull);
  p.simulation.objects[1].team='b';
  assert.throws(check,/gel-2.*20 帧.*异色/);
  delete p.simulation.objects[1].team;
  assert.equal(check().gameplay,'unverified');
  p.simulation.objects[1].team='a';
  pull.sources.pop();
  assert.equal(check().gameplay,'unverified');
  pull.sources.push('gel-2');
  pull.action='attract';
  pull.name='接近';
  assert.equal(check().gameplay,'passed');
  assert.deepEqual(check().evidence.map(e=>e.frame),[20,60]);
  p.simulation.events.shift();
  assert.equal(check().gameplay,'unverified');
});

test('R3.2 按实际正向施力的对象判断，距离外与排斥均不能充当证据',()=>{
  const options={id:'A',settings:{width:640,height:360,seconds:3,fps:30},brief:'',files:[]};
  const objects=['actor','target'].map(id=>({id,kind:'ellipse',size:[25,25]}));
  const segment={level:1,from:0,to:90,seed:1,bodies:[
    {id:'actor',position:[150,100],team:'a'},{id:'target',position:[100,100],team:'b'}],
    rules:[{id:'force1',op:'force',near:'actor',distance:60,strength:1,when:['eq','frame',20]}]};
  const expected=expectations(creationIntent({prompt:'只吸同色'}));
  const run=()=>verifyEvents(compileScene({objects,playback:{version:1,segments:[segment]}},options).scene,{},expected);
  assert.throws(run,/target.*20 帧.*异色吸引/);
  segment.bodies[1].team='a';
  assert.equal(run().gameplay,'passed');
  segment.rules[0].strength=-1;
  assert.equal(run().gameplay,'unverified');
  segment.rules[0].strength=1;segment.rules[0].distance=10;
  assert.equal(run().gameplay,'unverified');
});
