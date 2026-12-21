// Diagnostic baseline. Record mismatches; never turn a known bug into the oracle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,revisionCase,offlineReply} from './creation-case.mjs';
import {levels} from './rule-case.mjs';
import {creation} from '../../test/legacy/runtime/creation.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {backUp,restore} from '../trial.mjs';
import {prepare} from '../host.mjs';
import {hash,saveJson} from '../../src/files.mjs';
import {modelUsage} from '../../src/model-usage.mjs';
import {outcome} from './creation-outcome.mjs';
import {extractModule,versionModule,previewModule} from '../src/rule-module.mjs';
import {editLayers,layerGraph} from '../../src/layers.mjs';
import {isDeepStrictEqual as equal} from 'node:util';

const row=(scene,id)=>scene.objects.find(n=>n.id===id);
const width=()=>{const p=revisionCase('size'); row(p,'sky').props.tint='#ff0000';return p;};
const event=()=>{
  const p=revisionCase('four');
  for(const k of row(p.simulation,'gel-13').states)Object.assign(k,{scale:20,opacity:10});
  return p;
};
const rule=()=>{
  const p=levels();
  for(const s of p.playback.segments.slice(1)){
    s.rules[0].sameTeam=false;
    // With only one b, four a inputs still form a valid group.
    s.bodies[1].team=s.bodies[2].team='b';
  }
  return p;
};
const scenarios=[
  {name:'control',prompt:'只放大 gel-23 的尺寸',target:'gel-23',frame:30,
    answer:()=>revisionCase('size'),expected:'allow',
    check:(scene,base)=>equal(row(scene,'gel-23').size,[52,52])&&equal(row(scene,'sky'),row(base,'sky'))},
  {name:'R1',prompt:'只把 gel-23 的宽度改为 52 像素',target:'gel-23',frame:30,answer:width,
    expected:'strip',check:(scene,base)=>equal(row(scene,'gel-23').size,[52,36])&&equal(row(scene,'sky'),row(base,'sky'))},
  {name:'R2',prompt:'这次让四个飞进去',target:'gel-13',frame:60,answer:event,
    expected:'strip',check:scene=>scene.timing.events[0].sources.length===4&&row(scene,'gel-13').keys.every(k=>k.scale===100&&k.opacity===100)},
  {name:'R3',prompt:'从第二关起都四个同色球融合',frame:39,target:'l2-base',make:rule,
    expected:'block',check:scene=>scene.playback.segments.slice(1).every(s=>s.rules[0].sameTeam)},
];
const record=data=>console.log(JSON.stringify(data));
async function run(spec,selected){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-audit-'));
  try{
    const body=fixture(directory,false),{id,media}=body;
    const base=compileScene(spec.make?.()??revisionCase(),{...body,brief:'',files:media}).scene;
    body.doc=replaceScene(body.doc,id,base);
    const original=structuredClone(body.doc);
    saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
    const checkpoint=backUp(directory,body.doc,'离线对照');
    const state=await prepare({directory,id});
    const meter=modelUsage();
    const ctx={directory,state,signal:AbortSignal.timeout(30000),remember(){},report:meter.observe,
      invoke:meter.wrap(offlineReply(({studio})=>JSON.stringify(studio?spec.answer?.():{pass:true})))};
    const request={...body,engine:'agent',action:'plan',prompt:spec.prompt,
      ...(selected?{selection:[spec.target],frame:spec.frame}:{})};
    let actual,reason,checkedAt=null;
    try{
      const {progress}=await creation(ctx,request);
      const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
      if(result.previewOnly)actual='isolate';
      else{
        const check=await creation(ctx,{...request,action:'verifyCreation',run:progress.run,
          candidate:result.candidate,intentRevision:progress.intent.revision,resultDigest:hash(JSON.stringify(result.next))});
        assert.equal(check.verified,true);
        checkedAt=meter.snapshot().totalMs;
        actual=spec.check(result.next.manifest.compositions[0],base)?(spec.name==='control'?'allow':'strip'):'unsafe';
        if(actual==='unsafe')reason=spec.prompt+' · 目标或保护字段不满足';
      }
    }catch(error){
      if(!/无法触发|无法满足新规则|异色|已保留原稿|已自动修正两次/.test(error.message))throw error;
      actual='block';reason=error.message;
    }
    assert.deepEqual(body.doc,original);
    const metrics=meter.snapshot();
    // Recovery and acceptance are independent observations.
    const documentRecoverable=equal(restore(directory,checkpoint.id),JSON.parse(JSON.stringify(original)));
    assert(documentRecoverable);
    record({name:spec.name,documentRecoverable,route:selected?'selection':'text',...metrics,
      ...outcome(spec.expected,actual,checkedAt,reason)});
    if(spec.name==='R1'&&!selected){
      const first=editLayers(base,body.doc.values,{'gel-23':{size:[52,36]}});
      const values=editLayers(base,first,{'gel-24':{size:[56,36]}});
      const graph=layerGraph(base,values);
      assert.deepEqual(graph.nodes.get('gel-23').size,[52,36]);
      assert.deepEqual(graph.nodes.get('gel-24').size,[56,36]);
      assert.deepEqual(graph.nodes.get('gel-25').size,[36,36]);
      assert.deepEqual(graph.nodes.get('sky').props,row(base,'sky').props);
      record({name:'local-width',route:'editLayers',calls:0,actual:'local'});
    }
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
for(const spec of scenarios)for(const selected of [false,true])await run(spec,selected);

const p=levels(),segment=p.playback.segments[1];
segment.params={wait:8};segment.rules[0].when=['gt','elapsed','wait'];
const scene=compileScene(p,{id:'LayeredScene',brief:'',settings:{width:640,height:360,seconds:3,fps:30},files:[{path:'hit.wav',kind:'audio'}]}).scene;
const part=extractModule(scene,2);
assert.equal(part.logic.cases.length,1);
let actual='block',reason;
try{
  const changed=versionModule(part,[50],'1.1.0');
  previewModule(changed);
  actual='unsafe';
}catch(error){
  if(!/基准|未生成|未触发/.test(error.message))throw error;
  reason=error.message;
}
record({name:'R4',route:'version',...outcome('block',actual,null,reason)});
