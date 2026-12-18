import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,example,prompt} from './creation-case.mjs';
import {studioAgent} from '../studio-agent.mjs';
import {compileScene} from '../agent-scene.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {expectations,verifyEvents} from '../creation-verification.mjs';

for(const old of [false,true])test('P2-B 无参考同色断言不可改写，阵营与外观分开 · '+(old?'旧玩法':'空库'),async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-evidence-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,old),program=example(old);
  const expected=expectations(creationIntent({prompt}));
  const compile=()=>compileScene(program,{...body,brief:prompt,files:body.media},body.doc.manifest.resources?.portable).scene;
  const unknown=verifyEvents(compile(),{},expected);
  assert.equal(unknown.gameplay,'unverified');
  assert.match(unknown.missing.join(' '),/阵营/);
  for(const track of program.simulation.objects)track.team='pink';
  const valid=compile();
  const checked=verifyEvents(valid,{content:{'gel-1':{asset:'gel-2.svg'}}},expected);
  assert.equal(checked.gameplay,'passed');assert.equal(checked.visual,'review');
  assert.match(checked.warnings.join(' '),/外观不同/);
  assert.equal(checked.evidence[0].assertions.length,2);
  const offscreen=structuredClone(valid);
  offscreen.objects.find(n=>n.id==='merged').pivot=[1024,180];
  assert.match(verifyEvents(offscreen,{},expected).warnings.join(' '),/merged.*60.*画面外/);
  program.simulation.objects[0].team='green';
  program.assertions=[];program.checks=[];
  assert.throws(()=>verifyEvents(compile(),{},expected),/gel-1.*60.*异色/);
  const issues=[],sites=[];let calls=0;
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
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
test('P2-B 逐类逐层验证 8、48、3，拒绝同总数错配、重复来源与错误父级',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-evidence-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  body.prompt='8 根绳子每根 6 颗珠子及 3 个容器，均可独立编辑';
  const expected=expectations(creationIntent(body));
  assert.deepEqual(expected.categories.map(c=>c.count),[8,48,3]);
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
  const bad=structuredClone(scene);
  bad.objects.find(n=>n.id==='bead-0-0').parentId='rope-1';
  assert.throws(()=>check(bad),/rope-0.*6 个珠子/);
  bad.objects.find(n=>n.id==='bead-0-0').role='容器';
  assert.throws(()=>check(bad),/身份|独立/);
  const repeated=structuredClone(scene);
  repeated.timing.events=[{sources:['bead-0-1'],result:'bead-0-0'}];
  assert.throws(()=>check(repeated),/48.*47/);
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    invoke:async()=>JSON.stringify(program)},body,body.media,{});
  assert.equal(result.report.subjects,59);
  assert.equal(result.report.validation.categories[1].ids.length,48);
});
