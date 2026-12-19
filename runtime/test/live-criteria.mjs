// Fixed expectations for the synthetic 40-ball brief, independent of the model's self-review.
import {verifyBaseline} from '../creation-baseline.mjs';
import {readJson} from '../../src/files.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {verifyCategories} from '../creation-verification.mjs';
import {layerFrame,layerGraph} from '../../src/layers.mjs';

export function checkOriginal(directory,base,body){
  verifyBaseline(directory,base,body);
  const saved=JSON.parse(JSON.stringify(base.doc));
  assert.deepEqual(readJson(path.join(directory,'vidbricks-project.json')),saved.manifest);
  assert.deepEqual(readJson(path.join(directory,'vidbricks-refine.json')),saved.values);
}

export function checkCreation(result,old,values){
  const {report,scene,choices,program}=result;
  assert(!result.conflict&&!result.previewOnly);
  assert(report.changed&&report.simulated>0&&report.subjects>=40);
  const v=report.validation;
  assert.equal(v.structure,'passed');
  assert.equal(v.gameplay,'passed');
  assert.deepEqual(v.missing,[]);
  const [balls]=verifyCategories(scene,values,{categories:[{name:'果冻球',count:40}]},program.editableSets);
  const ids=new Set(balls.ids);
  assert.equal(ids.size,40);
  assert(balls.ids.every(id=>scene.trackIds.includes(id)));
  assert(!scene.objects.some(n=>n.id==='launch'||/发射器|固定棋盘|launcher|固定网格|checkerboard/i.test(n.name??n.id)));
  assert(!choices.some(c=>c.id==='shooter'));
  const pulls=v.evidence.filter(e=>e.action==='attract');
  const merges=v.evidence.filter(e=>e.result);
  assert(pulls.length&&merges.length);
  const graph=layerGraph(scene,values);
  for(const e of [...pulls,...merges]){
    assert(e.teams.length===e.sources.length&&e.teams.every(t=>t&&t===e.teams[0]));
    if(e.action==='attract'){
      assert(e.actor===e.sources[0]&&!ids.has(e.actor)&&ids.has(e.sources[1]));
      continue;
    }
    assert(e.sources.length===5&&new Set(e.sources).size===5&&e.sources.every(id=>ids.has(id))&&!ids.has(e.result));
    assert(pulls.some(p=>p.frame<e.frame&&e.sources.includes(p.sources[1])));
    const event=scene.timing.events.find(t=>t.id===e.event);
    assert.equal(event.base,e.frame);
    assert.equal(event.result,e.result);
    assert.deepEqual(event.sources,e.sources);
    assert(v.samples.some(s=>s.id===e.event&&s.frame===e.frame&&s.readability==='review'));
    const before=layerFrame(graph,values,e.frame-1).nodes,at=layerFrame(graph,values,e.frame).nodes;
    const area=n=>n.size[0]*n.size[1]*n.tr.scale**2;
    assert(e.sources.every(id=>area(at.get(e.result))>area(before.get(id))));
    const feedback=event.targets.map(id=>at.get(id)).filter(n=>n.cutIn===e.frame&&n.visible);
    assert(feedback.some(n=>n.audio)&&feedback.some(n=>!n.audio&&!n.group&&n.id!==e.result));
  }
  if(old)assert(choices.some(c=>c.id==='bounce'&&c.effectStatus==='active'&&Number.isInteger(c.frame)&&graph.nodes.has(c.target)));
}
