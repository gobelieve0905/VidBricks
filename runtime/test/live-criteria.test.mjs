import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture,example,prompt} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {expectations,verifyEvents} from '../creation-verification.mjs';
import {creationIntent} from '../creation-intent.mjs';
import {captureBaseline} from '../creation-baseline.mjs';
import {checkCreation,checkOriginal} from './live-criteria.mjs';

test('T6.5 固定对照拒绝偷换主体、缺少玩法证据、无效复用、静音与原稿变化',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-criteria-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root,true),program=example(true);
  const base=captureBaseline(root,body,body.media);
  const magnet=program.objects.find(n=>n.id==='magnet');
  program.simulation.objects.push({id:'magnet',states:magnet.keys.map(({f,x=0})=>({f,position:[320+x,212]}))});
  delete magnet.keys;
  for(const track of program.simulation.objects)track.team='pink';
  program.simulation.events.push({id:'pull',action:'attract',f:20,sources:['magnet','gel-1']});
  const {scene}=compileScene(program,{...body,brief:prompt,files:body.media},body.doc.manifest.resources.portable);
  const validation=verifyEvents(scene,body.doc.values,expectations(creationIntent(body)));
  validation.samples=[{id:'fusion',frame:60,readability:'review'}];
  const result={scene,program,report:{validation,changed:true,simulated:102,subjects:42},
    choices:[{id:'bounce',effectStatus:'active',frame:60,target:'merged'}]};
  const check=r=>checkCreation(r,true,body.doc.values);
  check(result);
  for(const alter of [
    r=>r.conflict=true,
    r=>r.previewOnly=true,
    r=>r.program.editableSets[0].ids.pop(),
    r=>r.program.editableSets[0].ids[0]='magnet',
    r=>r.report.validation.evidence.pop(),
    r=>r.report.validation.evidence[0].teams[0]='green',
    r=>r.report.validation.missing.push('unverified'),
    r=>r.report.validation.samples[0].readability='indistinct',
    r=>r.scene.timing.events[0].targets=['spark'],
    r=>r.choices[0].effectStatus='referenced'
  ]){
    const copy=structuredClone(result);
    alter(copy);
    assert.throws(()=>check(copy),String(alter));
  }
  checkOriginal(root,base,body);
  fs.writeFileSync(path.join(root,'public/hit.wav'),'changed');
  assert.throws(()=>checkOriginal(root,base,body),/素材/);
});
