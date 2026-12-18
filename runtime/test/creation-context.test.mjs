import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {analysisCache} from '../analysis-cache.mjs';
import {analyzeAssets} from '../asset-analysis.mjs';
import {studioAgent} from '../studio-agent.mjs';
import {creation} from '../creation.mjs';
import {fixture,example} from './creation-case.mjs';
import {creationFile} from '../trial.mjs';
import {saveJson} from '../../src/files.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {prepare} from '../host.mjs';
import {creationIssue} from '../creation-context.mjs';

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-context-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const ctx={directory,signal:AbortSignal.timeout(30000),state:{job:body.doc,registry:new Map()}};
  return {ctx,body,directory};
}
test('工程内缓存按内容、模型、分析选项、协议版本失效，不落原图，损坏安全降级',async t=>{
  const {directory,ctx,body}=setup(t);
  const request={items:[{path:'gel-0.svg',image:'/9j/QUJD'}],model:'A'};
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
test('引用优先于候选上限，重复引用视频可复用分析，缺图或超过明确上限时报错',async t=>{
  const {body,ctx,directory}=setup(t);
  const media=Array.from({length:13},(_,i)=>({path:i+'.mp4',kind:'video',name:'v'+i}));
  for(const f of media)fs.writeFileSync(path.join(directory,'public',f.path),'fixture');
  const library=media.map(({path},i)=>({path,reference:i===12,image:'/9j/QUJD'}));
  const stop=Error('stop before render');
  const run=()=>studioAgent({...ctx,invoke:async({prompt,images})=>{
    const data=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"brief"')));
    assert.equal(images.length,12);
    assert.equal(data.files.find(f=>f.reference).image,1);
    throw stop;
  }},{...body,library},media,{});
  await assert.rejects(run(),stop);
  library.forEach(r=>r.reference=true);
  await assert.rejects(run(),/12/);
  library.pop();library[0].image='';
  await assert.rejects(run(),/缺少引用画面/);
});
test('局改只发目标，禁止越界，失败两次修正后保留旧草稿',async t=>{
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
  await assert.rejects(creation({...ctx,invoke},{...body,session:'legacy',action:'plan',engine:'agent',prompt:'只改 gel-23 的尺寸'}),/已自动修正两次/);
  assert.equal(attempts,3);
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
