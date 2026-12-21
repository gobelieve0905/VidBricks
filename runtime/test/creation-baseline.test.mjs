import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {fixture,example,offlineReply} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {captureBaseline,verifyBaseline} from '../creation-baseline.mjs';
import {replaceScene} from '../src/story.mjs';
import {hash} from '../../src/files.mjs';
import {editLayers} from '../../src/layers.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {prepare} from '../host.mjs';

test('关联轨道手调时间与验收方案冲突时保留只读预览，不能应用',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-preview-only-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false),state=await prepare({directory});
  const base=compileScene(example(false),{...body,brief:'',files:body.media}).scene;
  const doc=replaceScene(body.doc,body.id,base);
  doc.values=editLayers(base,doc.values,{sky:{shift:1}});
  const before=structuredClone(doc),candidate=example(false);
  candidate.objects.find(n=>n.id==='sky').to=89;
  const ctx={directory,state,signal:AbortSignal.timeout(30000),invoke:offlineReply(({studio})=>
    JSON.stringify(studio?candidate:{pass:true}))};
  const {progress}=await assistant(ctx,{...body,doc,action:'plan'});
  const request={id:body.id,doc,run:progress.run};
  const result=await assistant(ctx,{...request,action:'createShot',done:0});
  assert.ok(result.next&&result.previewOnly&&!result.candidate&&!result.replacesScene);
  assert.match(result.conflict.reason,/sky 手工时间/);
  assert.equal((await assistant(ctx,{...request,action:'resumeCreation'})).progress.run,progress.run);
  await assert.rejects(assistant(ctx,{...request,action:'verifyCreation'}),/已变化/);
  assert.deepEqual(doc,before);
});

test('整片替换在调用模型前检查图层锁和旧属性保护',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-lock-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false),scene=body.doc.manifest.compositions[0];
  let attempts=0;
  const ctx={directory,invoke:offlineReply(()=>{attempts++;}),state:{registry:new Map()},signal:AbortSignal.timeout(5000)};
  for(const edit of [{locked:true},{protect:['style']}]){
    body.doc.values=editLayers(scene,{}, {'scene:backdrop':edit});
    await assert.rejects(studioAgent(ctx,body,body.media,{}),/scene:backdrop 已锁定或受保护/);
  }
  assert.equal(attempts,0);
});

function glow(){
  const scene=example(false);
  scene.objects.push({id:'halo',kind:'ellipse',size:[90,90],from:60,to:72,props:{tint:'#ffaaff'}});
  scene.simulation.events[0].targets.push('halo');
  return scene;
}
const steam=()=>({objects:[
  {id:'cup',kind:'rectangle',size:[90,90],pivot:[200,200]},
  {id:'steam',kind:'ellipse',size:[18,32],pivot:[200,140],motion:{y:'-30*t'}},
  {id:'price',kind:'text',text:'69',size:[120,80]}]});
const pair=()=>({parts:{badge:[{id:'dot',kind:'ellipse',size:[30,30]}]},
  objects:['left','right'].map((id,i)=>({id,kind:'group',part:'badge',pivot:[120+200*i,120]}))});

const cases=[
  ['果冻光晕',glow,'halo','merged','sky',[60,72],['fusion','sound']],
  ['杯口蒸汽',steam,'steam','cup','price',[0,90]],
  ['共享实例',pair,'left:dot','left','right:dot',[0,90]],
  ['旧轨迹',()=>example(false),'gel-23','float','sky',[0,90],['fusion','sound']],
  ['素材变动',()=>example(false),'gel-23','float','sky',[0,90],['fusion','sound']]
];
for(const [name,make,id,source,protectedId,range,feedback] of cases)test(name+' · 宿主基线独立于候选',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-baseline-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root,false);
  const compile=()=>compileScene(make(),{...body,brief:'',files:body.media}).scene;
  const scene=compile();
  assert.deepEqual(scene,compile());
  body.doc=replaceScene(body.doc,body.id,scene);
  const base=captureBaseline(root,body,body.media);
  const row=k=>scene.objects.find(o=>o.id===k);
  assert(row(source)&&row(protectedId)&&row(id));
  const [from,to]=range;
  const expected={id,source,range,protected:structuredClone(row(protectedId)),
    frames:[from-1,from,to-1,to].filter(f=>f>=0&&f<90),
    media:base.resources,feedback,marker:id==='halo'?{id,frame:60}:null};
  assert.equal(row(id).from,from);
  assert.equal(row(id).to,to);
  if(feedback){
    const [event,sound]=feedback;
    const hit=scene.timing.events.find(e=>e.id===event);
    assert.equal(hit.base,60);
    assert.deepEqual(hit.sources,['gel-1','gel-4','gel-7','gel-10','gel-13']);
    assert(hit.targets.includes(sound));
    assert.equal(row(sound).from,hit.base);
  }
  if(id==='halo')assert.deepEqual(expected.frames,[59,60,71,72]);
  if(name==='旧轨迹')assert.equal(scene.playback,undefined);
  const digest=hash(JSON.stringify(expected));
  const candidate=structuredClone(body);
  candidate.doc.manifest.compositions[0].objects.find(o=>o.id===protectedId).size=[1,1];
  candidate.assertions=[];
  assert.throws(()=>verifyBaseline(root,base,candidate),/草稿/);
  assert.equal(hash(JSON.stringify(expected)),digest);
  verifyBaseline(root,base,body);
  if(name==='素材变动'){
    fs.appendFileSync(path.join(root,'public','gel-2.svg'),' ');
    assert.throws(()=>verifyBaseline(root,base,body),/素材/);
  }
});

test('缺少模拟响应时终止本地生成，不调用默认提供方',async t=>{
  assert.throws(()=>offlineReply(),/未配置离线响应/);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-baseline-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  let attempts=0;
  const invoke=offlineReply(()=>{attempts++;});
  await assert.rejects(studioAgent({directory,invoke,state:{registry:new Map()},
    signal:AbortSignal.timeout(5000)},body,body.media,{}),/缺少离线响应/);
  assert.equal(attempts,1);
});
