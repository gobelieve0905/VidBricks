import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {analysisCache} from '../analysis-cache.mjs';
import {analyzeAssets} from '../asset-analysis.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {creation} from '../../test/legacy/runtime/creation.mjs';
import {captureBaseline,verifyBaseline} from '../creation-baseline.mjs';
import {editLayers} from '../../src/layers.mjs';
import {fixture,example,revisionCase} from './creation-case.mjs';
import {creationFile} from '../trial.mjs';
import {hash,saveJson} from '../../src/files.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {planTracks} from '../src/linked-tracks.mjs';
import {templates} from '../src/effects.mjs';
import {mixAudio} from '../audio.mjs';
import {rate} from '../../scripts/render/pcm.mjs';
import {prepare,still} from '../host.mjs';
import {creationIssue,applyDelta} from '../creation-context.mjs';

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-context-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const ctx={directory,signal:AbortSignal.timeout(180000),state:{job:body.doc,registry:new Map()}};
  return {ctx,body,directory};
}
test('工程内缓存按内容、模型、分析选项、协议版本失效，不落原图，损坏安全降级',async t=>{
  const {directory,ctx,body}=setup(t);
  const request={agent:'fixture',agentIdentity:'one',items:[{path:'gel-0.svg',image:'/9j/QUJD'}],model:'A'};
  let calls=0;
  const ask=async(c,i,p,validate)=>{
    calls++;return validate({items:[{index:0,name:'粉色',usage:'装饰',folder:'测试',tags:['粉']}]});
  };
  const run=()=>analyzeAssets(ctx,request,ask);
  assert.deepEqual(await run(),await run());
  assert.equal(calls,1);
  const dir=path.join(directory,'.vidbricks','analysis'),file=path.join(dir,fs.readdirSync(dir)[0]);
  assert(!fs.readFileSync(file,'utf8').includes('QUJD'));
  fs.writeFileSync(file,'{');
  await run();request.language='en';await run();request.model='B';await run();
  fs.appendFileSync(path.join(directory,'public','gel-0.svg'),' ');await run();
  assert.equal(calls,5);
  const ref=version=>analysisCache(directory,body.doc.manifest,request.items,{kind:'reference',version},ctx.signal);
  (await ref(1)).write('A');
  assert.equal((await ref(1)).read(String),'A');
  assert.equal((await ref(2)).read(String),undefined);
});
test('全部引用按身份保留，相同画面复用，缺图报错',async t=>{
  const {body,ctx,directory}=setup(t);
  const media=Array.from({length:13},(_,i)=>({path:i+'.mp4',kind:'video',name:'v'+i}));
  for(const f of media)fs.writeFileSync(path.join(directory,'public',f.path),'fixture');
  const library=media.map(({path},i)=>({path,reference:i===12,image:'/9j/'+Buffer.from([0,0,i]).toString('base64')}));
  const stop=Error('stop before render');
  const run=()=>studioAgent({...ctx,invoke:async({prompt,images})=>{
    const data=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"brief"')));
    assert.equal(images.length,new Set(library.map(f=>f.image)).size);
    assert.equal(data.files.find(f=>f.reference).image,1);
    throw stop;
  }},{...body,library},media,{});
  await assert.rejects(run(),stop);
  for(const row of library)row.image='/9j/QUJD';
  await assert.rejects(studioAgent({...ctx,invoke:async({prompt,images})=>{
    const data=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"brief"')));
    assert.equal(images.length,1);
    assert.equal(data.files.filter(f=>f.image===1).length,13);
    assert.equal(data.files.find(f=>f.reference).image,1);
    throw stop;
  }},{...body,library},media,{}),stop);
  library.forEach(r=>r.reference=true);
  await assert.rejects(run(),stop);
  library.pop();library[0].image='';
  await assert.rejects(run(),/缺少引用画面/);
  library[0].deferred=true;
  await assert.rejects(studioAgent({...ctx,invoke:async({prompt,images})=>{
    assert.equal(images.length,1);
    assert.match(prompt,/deferred 参考素材/);
    assert.match(prompt,/video_frames/);
    throw stop;
  }},{...body,library},media,{}),stop);
});
test('局改只发目标，禁止越界，重复失败停止修正并保留旧草稿',async t=>{
  const {body,ctx,directory}=setup(t);
  const before={program:example(false),files:body.media,shots:[],parts:[],run:'old'};
  const file=creationFile(directory,body.id,'legacy');
  saveJson(file,before);
  const original=fs.readFileSync(file);
  let attempts=0;
  const invoke=async({prompt})=>{
    attempts++;
    assert.match(prompt,/gel-23/);assert.doesNotMatch(prompt,/gel-24/);
    assert.match(prompt,/禁止网络/);assert.match(prompt,/独立可编辑/);
    return JSON.stringify({delta:{id:'gel-22',changes:{size:[1,1]}}});
  };
  await assert.rejects(creation({...ctx,invoke},{...body,session:'legacy',action:'plan',engine:'agent',prompt:'只改 gel-23 的尺寸'}),/重复出现相同错误/);
  assert.equal(attempts,2);
  assert.deepEqual(fs.readFileSync(file),original);
});

test('诊断带镜头、对象、时刻、原因和修复方法，过滤敏感内容',()=>{
  const issue=creationIssue(Error('gel-23 第 60 帧状态无效 /private/copy sk-secret'),{id:'shot'},example(false),'/private/copy');
  assert.equal(issue.code,'TRACK_TIMING');
  assert.equal(issue.shot,'磁力融合');
  assert.equal(issue.object,'gel-23');
  assert.equal(issue.frame,60);
  assert.doesNotMatch(issue.reason,/secret|private/);
  assert.match(issue.fix,/绝对帧/);
});
test('参考视频分析跨请求复用，内容改变后须重新分析，引用附件仍传入',async t=>{
  const {body,ctx,directory}=setup(t);
  const media=[{path:'ref.webm',name:'ref.webm',kind:'video'}];
  const library=[{path:'ref.webm',reference:true,image:'/9j/QUJD',times:[0,1]}];
  const file=path.join(directory,'public','ref.webm');
  fs.writeFileSync(file,'synthetic reference A');
  let cached;
  const run=()=>studioAgent({...ctx,invoke:async({studio,prompt,images})=>{
    if(!studio)return '{"pass":true}';
    assert.equal(images[0].data,library[0].image);
    const data=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"brief"')));
    cached=data.referenceAnalysis;
    return JSON.stringify({references:cached?undefined:[{path:'ref.webm',composition:'中景',motion:'平移',rhythm:'匀速'}],
      objects:[{id:'a',kind:'ellipse',motion:{x:'20*t'}}]});
  }},{...body,library,prompt:'移动图形'},media,{});
  await run();assert.equal(cached,undefined);
  const again=await run();assert.equal(cached[0].motion,'平移');assert.deepEqual(again.references,cached);
  fs.writeFileSync(file,'synthetic reference B');
  await run();assert.equal(cached,undefined);
});

test('已有逻辑轨道重新生成，隔离预览保留覆盖，冲突不替换旧检查点',async t=>{
  const {directory,body,ctx}=setup(t),{id,media}=body;
  const base=compileScene(example(false),{...body,files:media,brief:body.prompt}).scene;
  body.doc=replaceScene(body.doc,id,base);
  body.doc.values.content={'gel-23':{asset:'gel-2.svg'}};
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
  ctx.state=await prepare({directory,id});
  const p=example(false,40,48);
  ctx.remember=()=>{};
  ctx.invoke=async({prompt,studio})=>{
    if(studio)assert.match(prompt,/linked.*gel-23/s);
    return JSON.stringify(studio?p:{pass:true});
  };
  const request={...body,engine:'agent',action:'plan'};
  const {progress}=await creation(ctx,request);
  const {next}=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
  assert.equal(next.values.content['gel-23'].asset,'gel-2.svg');
  assert.equal(next.manifest.compositions[0].timing.events[0].base,48);
  assert.equal(body.doc.manifest.compositions[0].timing.events[0].base,60);
  const file=creationFile(directory,id),checkpoint=fs.readFileSync(file);
  p.objects=p.objects.filter(o=>o.id!=='sky');
  await assert.rejects(creation(ctx,request),/sky.*删除/);
  assert.deepEqual(fs.readFileSync(file),checkpoint);
});

for(const variant of ['delta','mixed','four'])test('P2-A 模拟生成 · '+variant,async t=>{
  const {directory,body,ctx}=setup(t),{id,media}=body;
  const base=compileScene(revisionCase(),{...body,files:media,brief:''}).scene;
  body.doc=replaceScene(body.doc,id,base);
  if(variant==='four'){
    base.objects=base.objects.filter(n=>n.id!=='bgm');
    body.doc=planTracks(body.doc,id,{action:'speed',speed:1.25}).next;
    body.doc=planTracks(body.doc,id,{action:'property',field:'x',ids:['gel-24']}).next;
    body.doc=planTracks(body.doc,id,{action:'object',ids:['gel-25']}).next;
    body.doc.values=editLayers(base,body.doc.values,{'gel-23':{effects:[templates[0]],pivot:[80,70]},'gel-24':{effects:[templates[0]]}});
  }
  body.doc.values=editLayers(base,body.doc.values,{sky:{locked:true}});
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
  ctx.state=await prepare({directory,id});
  ctx.remember=()=>{};
  ctx.invoke=async({studio})=>JSON.stringify(!studio?{pass:true}:variant==='delta'?
    {delta:{id:'gel-23',changes:{size:[52,52]}}}:revisionCase(variant));
  const request={...body,prompt:variant==='four'?'这一次五球改四球':'只放大 gel-23 的尺寸',engine:'agent',action:'plan'};
  const {progress}=await creation(ctx,request);
  const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
  const scene=result.next.manifest.compositions[0];
  assert.equal(result.compare[0].frame,result.compare[1].frame);
  if(variant==='delta')assert.deepEqual(result.outside,[]);
  assert.equal(result.visual.changed,true);
  const check={...request,action:'verifyCreation',run:progress.run,intentRevision:progress.intent.revision,
    candidate:result.candidate,resultDigest:hash(JSON.stringify(result.next))};
  assert((await creation(ctx,check)).verified);
  for(const bad of [{candidate:'changed'},{intentRevision:'changed'},{resultDigest:'changed'}])
    await assert.rejects(creation(ctx,{...check,...bad}),/已变化/);
  const stale=structuredClone(check);
  stale.doc.values.positions['gel-23']=[12,30];
  await assert.rejects(creation(ctx,stale),/草稿/);
  const asset=path.join(directory,'public','gel-0.svg'),bytes=fs.readFileSync(asset);
  fs.appendFileSync(asset,' ');
  await assert.rejects(creation(ctx,check),/素材/);
  fs.writeFileSync(asset,bytes);
  assert.deepEqual(result.next.values,body.doc.values);
  assert.deepEqual(scene.objects.find(n=>n.id==='sky'),base.objects.find(n=>n.id==='sky'));
  assert.equal(scene.objects.some(n=>n.id==='bgm'),variant!=='four');
  if(variant==='four'){
    assert.deepEqual(result.adjacent.map(pair=>pair.map(image=>image.frame)),[[47,47],[49,49]]);
    assert.equal(result.visual.frame,48);
    assert.equal(scene.trackState.speed,1.25);
    assert.deepEqual(scene.trackState.detached,['gel-25']);
    assert.deepEqual(scene.trackState.masks['gel-24'][0].fields,['x']);
    saveJson(path.join(directory,'vidbricks-project.json'),result.next.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),result.next.values);
    const exported=await prepare({directory,id,mode:'export'});
    const pcm=await mixAudio(exported);
    assert.equal(Math.floor(pcm.findIndex(v=>v!==0)/(2*rate/scene.fps)),48);
    assert.equal(result.image.src.split(',')[1],(await still(exported,48)).toString('base64'));
    assert.equal(scene.timing.events[0].sources.length,4);
    assert.equal(scene.objects.find(n=>n.id==='gel-13').to,90);
  }else{
    assert.deepEqual(result.affected,['gel-23']);
    assert.deepEqual(scene.objects.find(n=>n.id==='gel-23').size,[52,52]);
  }
});
test('P2-A 基线隔离手改、工程版本和媒体内容，拒绝同名替换',t=>{
  const {body,directory}=setup(t);
  body.version='v1';body.revision='r1';
  const baseline=captureBaseline(directory,body,body.media);
  verifyBaseline(directory,baseline,body);
  body.doc.values.positions.extra=[1,2];
  assert(!baseline.doc.values.positions.extra);
  assert.throws(()=>verifyBaseline(directory,baseline,body),/草稿/);
  delete body.doc.values.positions.extra;
  assert.throws(()=>verifyBaseline(directory,baseline,{...body,revision:'r2'}),/版本/);
  fs.appendFileSync(path.join(directory,'public','gel-0.svg'),' ');
  assert.throws(()=>verifyBaseline(directory,baseline,body),/素材/);
});

test('P2-A 仅复用指定效果的新方案不继承事件、旧对象或原稿锁',async t=>{
  const {directory,ctx}=setup(t),body=fixture(directory,true),{id,media}=body;
  const base=compileScene(revisionCase(),{...body,files:media,brief:''}).scene;
  body.doc=replaceScene(body.doc,id,base);
  body.doc.values=editLayers(base,body.doc.values,{sky:{locked:true}});
  const original=structuredClone(body.doc);
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
  ctx.state=await prepare({directory,id});
  ctx.remember=()=>{};
  ctx.invoke=async({prompt,studio})=>{
    if(!studio)return '{"pass":true}';
    assert.doesNotMatch(prompt,/gel-23|fusion|旧泡泡射击/);
    assert.match(prompt,/bounce/);
    return JSON.stringify({name:'自由新方案',objects:[{id:'new-orb',kind:'ellipse',size:[60,60],effects:[{id:'bounce'}],motion:{x:'-120+240*t'}}]});
  };
  const request={...body,engine:'agent',action:'plan',prompt:'只复用 Q 弹，玩法重新想'};
  const {progress}=await creation(ctx,request);
  const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
  assert(result.previewOnly);
  assert.deepEqual(result.next.manifest.compositions[0].timing.events,[]);
  assert.equal(result.next.manifest.compositions[0].objects[0].effects[0].id,'vb-bounce');
  assert.deepEqual(body.doc,original);
});
test('P2-A 结局与操作冲突保留独立候选，按原结局局部重做后才可应用',async t=>{
  const {directory,ctx,body}=setup(t),{id,media}=body;
  const base=compileScene(revisionCase(),{...body,files:media,brief:''}).scene;
  body.doc=replaceScene(body.doc,id,base);
  const file=path.join(directory,'vidbricks-project.json');
  saveJson(file,body.doc.manifest);
  ctx.state=await prepare({directory,id});
  ctx.remember=()=>{};
  const candidate=revisionCase('four');
  candidate.simulation.events[0].targets=['spark'];
  let calls=0;
  ctx.invoke=async({studio})=>JSON.stringify(!studio?{pass:true}:++calls===1?candidate:revisionCase('four'));
  const request={...body,prompt:'这次让四个飞进去',engine:'agent',action:'plan'};
  const run=async req=>{
    const {progress}=await creation(ctx,req);
    return creation(ctx,{...req,action:'createShot',run:progress.run,done:0});
  };
  const isolated=await run(request);
  assert(isolated.previewOnly);
  assert.match(isolated.conflict.reason,/fusion.*声音/);
  assert.equal(isolated.conflict.options.length,2);
  assert.equal(calls,1);
  await assert.rejects(creation(ctx,{...request,action:'verifyCreation',run:isolated.progress.run}),/已变化/);
  const repaired=await run({...request,prompt:isolated.conflict.options[0].prompt});
  assert(!repaired.previewOnly);
  assert.deepEqual(repaired.next.manifest.compositions[0].timing.events[0].targets,['spark','sound']);
  assert.equal(JSON.parse(fs.readFileSync(file)).compositions[0].timing.events[0].sources.length,5);
});
test('P2-A 并发修改仅重算无关属性，复验新预览，同字段和依赖冲突不覆盖',async t=>{
  const {directory,ctx,body}=setup(t),{id,media}=body;
  const scene=compileScene(revisionCase(),{...body,files:media,brief:''}).scene;
  body.doc=replaceScene(body.doc,id,scene);
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  ctx.state=await prepare({directory,id});
  ctx.remember=()=>{};
  let calls=0;
  ctx.invoke=async()=>{calls++;return JSON.stringify(revisionCase('size'));};
  const request={...body,version:'v1',revision:'r1',engine:'agent',prompt:'放大 gel-23',action:'plan'};
  const {progress}=await creation(ctx,request);
  const first=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
  const check={...request,version:'v2',revision:'r2',action:'verifyCreation',allowRebase:true,run:progress.run,
    candidate:first.candidate,resultDigest:hash(JSON.stringify(first.next)),intentRevision:progress.intent.revision};
  const overlap=structuredClone(check);
  overlap.doc.manifest.compositions[0].objects.find(n=>n.id==='gel-23').size=[75,75];
  await assert.rejects(creation(ctx,overlap),/gel-23.*size.*本地/);
  const retimed=planTracks(body.doc,id,{action:'speed',speed:1.25});
  await assert.rejects(creation(ctx,{...check,doc:retimed.next}),/依赖/);
  check.doc={...body.doc,values:editLayers(scene,body.doc.values,{'gel-23':{pivot:[200,75]},sky:{locked:true}})};
  const updated=await creation(ctx,check);
  assert(updated.refreshed&&!updated.verified);
  assert.notEqual(updated.candidate,first.candidate);
  assert.notEqual(updated.image.src,first.image.src);
  assert.deepEqual(updated.next.values,check.doc.values);
  assert.equal(calls,1);
  await assert.rejects(creation(ctx,check),/已变化/);
  assert((await creation(ctx,{...check,candidate:updated.candidate,resultDigest:hash(JSON.stringify(updated.next))})).verified);
});
test('P2-A 结构与区间提案通过宿主编译、同帧渲染和摘要复验',async t=>{
  const {directory,ctx,body}=setup(t),{id,media}=body;
  const base=compileScene(revisionCase(),{...body,files:media,brief:''}).scene;
  body.doc=replaceScene(body.doc,id,base);
  body.doc.values=editLayers(base,body.doc.values,{sky:{locked:true}});
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
  ctx.state=await prepare({directory,id});
  ctx.remember=()=>{};
  for(const [prompt,proposal,target] of [
    ['新增图层 badge',{name:'徽标',objects:[{id:'badge',kind:'rectangle',size:[45,40],props:{tint:'#119911',radius:8}}]},'badge'],
    ['第 10 到 19 帧放大 gel-23',{delta:{id:'gel-23',changes:{size:[66,66]}}},'gel-23']
  ]){
    ctx.invoke=async()=>JSON.stringify(proposal);
    const request={...body,prompt,engine:'agent',action:'plan'};
    const {progress}=await creation(ctx,request);
    const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
    assert(!result.previewOnly);
    assert.deepEqual(result.affected,[target]);
    assert(result.visual.changed);
    if(target==='gel-23'){
      assert(result.visual.frame>=10&&result.visual.frame<20);
      assert.deepEqual(result.next.manifest.compositions[0].objects,ctx.state.job.manifest.compositions[0].objects);
    }
    assert((await creation(ctx,{...request,action:'verifyCreation',run:progress.run,candidate:result.candidate,
      resultDigest:hash(JSON.stringify(result.next)),intentRevision:progress.intent.revision})).verified);
  }
});

import {levels} from './rule-case.mjs';
import {layerGraph,layerFrame} from '../../src/layers.mjs';
test('R2.4 两轮完整验收后局部轨迹仍为 254，新门槛由宿主执行',async t=>{
  const {ctx,directory,body}=setup(t),{id}=body;
  body.doc=replaceScene(body.doc,id,compileScene(levels(),{...body,brief:'',files:body.media}).scene);
  const proposal=levels();
  proposal.playback.segments[1].inputs=[{f:31,id:'l2-base',position:[254,160]}];
  let calls=0;
  ctx.remember=()=>{};
  ctx.invoke=async()=>{calls++;return JSON.stringify(proposal);};
  for(const prompt of ['修改 l2-base 运动轨迹','从第二关起都四球融合']){
    saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
    ctx.state=await prepare({directory,id});
    const request={...body,engine:'agent',action:'plan',prompt};
    const {progress}=await creation(ctx,request);
    const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
    assert(!result.previewOnly);
    const verified=await creation(ctx,{...request,action:'verifyCreation',run:progress.run,candidate:result.candidate,
      resultDigest:hash(JSON.stringify(result.next)),intentRevision:progress.intent.revision});
    assert(verified.verified);
    body.doc=JSON.parse(JSON.stringify(result.next));
    const scene=body.doc.manifest.compositions[0];
    assert.equal(layerFrame(layerGraph(scene,body.doc.values),body.doc.values,31).nodes.get('l2-base').tr.pivot[0],254);
  }
  assert.equal(calls,1);
  assert.deepEqual(body.doc.manifest.compositions[0].timing.events.map(e=>e.sources.length),[5,4,4]);
});

test('R4.1 休眠结果经本地规则重算后可预览、验收并再次移除',async t=>{
  const {ctx,directory,body}=setup(t),{id}=body;
  const program=levels();
  program.playback.segments[1].bodies[5].position=[500,300];
  body.doc=replaceScene(body.doc,id,compileScene(program,{...body,brief:'',files:body.media}).scene);
  ctx.remember=()=>{};
  ctx.invoke=async()=>assert.fail('仅限本地规则重算');
  for(const prompt of ['从第二关起都四球融合','从第二关起都五球融合']){
    saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
    saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
    ctx.state=await prepare({directory,id});
    const request={...body,engine:'agent',action:'plan',prompt};
    const {progress}=await creation(ctx,request);
    const result=await creation(ctx,{...request,action:'createShot',run:progress.run,done:0});
    assert(!result.previewOnly);
    const check=await creation(ctx,{...request,action:'verifyCreation',run:progress.run,candidate:result.candidate,
      resultDigest:hash(JSON.stringify(result.next)),intentRevision:progress.intent.revision});
    assert(check.verified);
    body.doc=JSON.parse(JSON.stringify(result.next));
    assert.equal(body.doc.manifest.compositions[0].objects.some(n=>n.id==='l2-sound'),prompt.includes('四'));
  }
});

test('极简标题与商品图在隔离预览前固定身份，重复差量保留其他属性',async t=>{
  const {body,ctx}=setup(t);
  const input={objects:[{text:'晨光'},{path:'gel-0.svg',motion:{y:'12*(1-t)'}}]};
  const config={...body,files:body.media,brief:'晨光'};
  const {scene}=compileScene(input,config);
  const result=await studioAgent({...ctx,invoke:async({studio})=>JSON.stringify(studio?input:{pass:true})},
    {...body,prompt:'标题晨光，商品图轻微上移',autoSound:false},body.media,{});
  assert.deepEqual(result.program.objects.map(n=>n.id),['vb-title','vb-product']);
  const [title,image]=scene.objects;
  assert.ok(title.pivot[1]+title.size[1]/2<image.pivot[1]-image.size[1]/2);
  assert.equal(image.content.asset.default,'gel-0.svg');
  const delta={id:image.id,changes:{motion:{x:2}}};
  const updated=applyDelta(result.program,image,delta);
  assert.deepEqual(applyDelta(updated,image,delta),updated);
  assert.deepEqual(updated.objects[1].motion,{x:2,y:'12*(1-t)'});
  assert.equal(result.program.objects[1].motion.x,undefined);
  assert.deepEqual(compileScene(updated,config).scene.objects[0],title);
  assert.throws(()=>applyDelta({objects:[]},image,delta),/缺失/);
  assert.throws(()=>compileScene({...input,width:123},config),/规格/);
  for(const objects of [[{path:'unknown'}],[{path:'hit.wav'}],[{text:'A'},{text:'B'}],[{text:'A',path:'gel-0.svg'}],[{id:image.id,text:'A'},input.objects[1]]])
    assert.throws(()=>compileScene({objects},config));
});

test('T2.4 连续不同错误允许继续，原稿及诊断重复时停止',async t=>{
  const {body,ctx}=setup(t);
  let calls=0;
  await assert.rejects(studioAgent({...ctx,invoke:async()=>JSON.stringify({width:++calls,objects:[{id:'ad',kind:'text',text:'晨光'}],height:9,
    ...(calls>1?{width:body.settings.width}:{}),...(calls>2?{height:body.settings.height,seconds:20}:{})})},
    {...body,prompt:'标题晨光'},body.media,{}),/重复出现/);
  assert.equal(calls,4);
});

test('批次重排和部分命中只分析变化项，相同预览复用附件且结果按原顺序返回',async t=>{
  const {ctx,directory}=setup(t);
  const calls=[];
  const invoke=async({images},guide,{assets},validate)=>{
    calls.push([assets.map(n=>n.name),assets.map(n=>n.image),images.length]);
    return validate({items:assets.map(({index,name})=>({index,name,folder:'图片',usage:'主体',tags:['测试']}))});
  };
  const run=ids=>analyzeAssets(ctx,{agent:'fixture',agentIdentity:'one',model:'mock',items:ids.map(i=>({path:'gel-'+i+'.svg',image:'/9j/QUJD'}))},invoke);
  await run([0,1]);
  const ordered=await run([1,0,2]);
  assert.deepEqual(ordered.items.map(n=>n.meta.name),['gel-1.svg','gel-0.svg','gel-2.svg']);
  await run([2,1,0]);
  fs.appendFileSync(path.join(directory,'public','gel-1.svg'),' ');
  await run([2,1,0]);
  assert.deepEqual(calls,[[['gel-0.svg','gel-1.svg'],[1,1],1],[['gel-2.svg'],[1],1],[['gel-1.svg'],[1],1]]);
});
