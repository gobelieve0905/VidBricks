import '../runtime/test/offline-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from '../runtime/test/creation-case.mjs';
import {prepareAgentCopy} from '../src/agent-copy.mjs';
import {createAgentDraft} from '../src/agent-draft.mjs';
import {taskChannel} from '../src/agent-channel.mjs';
import {runtimeDiagnostic} from '../src/runtime-diagnostic.mjs';
import {beginTask} from '../src/authoring-session.mjs';
import {automaticSound} from '../runtime/video-sound.mjs';
import {mergeIndependent} from '../runtime/agent-turn.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {proposal} from '../runtime/src/guard.mjs';
import {publicProgress} from '../src/agent-connection.mjs';
import {captureBaseline} from '../runtime/trial.mjs';
import {verifyAgentDraft} from '../runtime/agent-turn.mjs';
import {hash} from '../src/files.mjs';
import {observe} from '../src/agent-observe.mjs';
import {PNG} from 'pngjs';
import {createAgentHost} from '../src/agent-host.mjs';

function project(t,old=false){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-handoff-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return {...fixture(root,old),root,signal:AbortSignal.timeout(60000)};
}
const json=r=>JSON.parse(r.content[0].text);

for(const [brief,object] of [
  ['请加音乐，制作讲座介绍',{id:'caption',kind:'text',text:'Optics',size:[200,70]}],
  ['Add music to a motion study',{id:'disc',kind:'ellipse',size:[70,70],keys:[{f:0,x:20},{f:55,x:90}]}]
])test('原生、工作区和编译器共用可续作的文件，显式音频设置不被文案覆盖 '+object.kind,async t=>{
  const ctx=project(t,object.kind==='text'),{root,id,doc}=ctx;
  fs.mkdirSync(path.join(root,'work'));
  fs.writeFileSync(path.join(root,'work','original.txt'),'source');
  const session='author',copy=prepareAgentCopy(root,{...ctx,session});
  const task=await createAgentDraft({...ctx,prompt:brief,autoSound:false});
  try{
    task.connectCopy(copy);
    const work=(action,args)=>task.execute('video_workspace',{action,...args});
    const file='work/scene.json',content=JSON.stringify({objects:[object]});
    fs.writeFileSync(path.join(copy.cwd,file),content);
    fs.writeFileSync(path.join(copy.cwd,'make.py'),'print(1)');
    fs.writeFileSync(path.join(copy.cwd,'work','.env'),'private');
    assert.equal((await work('read',{path:file})).content[0].text,content);
    await work('write',{path:'work/lib.mjs',content:'export default 42'});
    assert.equal(fs.readFileSync(path.join(copy.cwd,'work/lib.mjs'),'utf8'),'export default 42');
    await assert.rejects(work('write',{path:'work/original.txt',content:'no'}),/冲突/);
    await assert.rejects(work('read',{path:'work/.env'}));
    await task.execute('video_begin',{prompt:'shorter',autoSound:true});
    const compare=json(await work('compare',{path:file,target:'scene.json'}));
    await task.execute('video_stage_file',{path:file,target:'scene.json',conflictToken:compare.conflictToken});
    const {next,plan}=task.snapshot();
    assert.equal(plan.config.autoSound,false);
    assert.deepEqual(next.manifest.compositions.find(s=>s.id===id).objects.map(o=>o.id),[object.id]);
  }finally{copy.close();task.close();}
  const resume=prepareAgentCopy(root,{id,doc,session});
  try{
    assert.equal(fs.readFileSync(path.join(resume.cwd,'work/original.txt'),'utf8'),'source');
    assert.equal(fs.readFileSync(path.join(resume.cwd,'make.py'),'utf8'),'print(1)');
    assert(fs.existsSync(path.join(resume.cwd,'work/lib.mjs')));
    assert(!fs.existsSync(path.join(resume.cwd,'work/.env')));
    assert(!fs.existsSync(path.join(root,'make.py')));
  }finally{resume.close();}
});

test('按页查看清单并实际使用独立任务 CLI 自动收集，重复帧按序落地',async t=>{
  const ctx=project(t),task=await createAgentDraft(ctx);
  const link=await taskChannel({...ctx,...task,entry:{protocol:'exec'}});
  try{
    const first=json(await task.execute('project_assets',{limit:1}));
    const args={limit:1,offset:first.next,expectedRevision:first.revision};
    assert.equal(json(await task.execute('project_assets',args)).returned,1);
    fs.writeFileSync(path.join(ctx.root,'public','binary.dat'),Buffer.from([4,0,3]));
    await assert.rejects(task.execute('project_assets',args),/变化/);
    const listing=json(await task.execute('project_list',{directory:'public',limit:1}));
    assert.equal(listing.items[0].read,false);
    assert.equal(json(await task.execute('project_context',{limit:2})).mount.returned,2);
    const cli=async(name,args)=>JSON.parse((await promisify(execFile)(process.execPath,
      [path.join(link.folder,'vb.mjs'),'--collect',name,JSON.stringify(args)])).stdout);
    for(const source of ['gel-0.svg','gel-1.svg']){
      const result=await cli('video_pick',{source,frames:Array(13).fill(0),limit:5});
      assert.deepEqual(result.details.pages.map(p=>p.returned),[5,5,3]);
      assert.equal(result.content.length,13);
      assert.equal(new Set(result.content.map(b=>b.file)).size,1);
      assert.equal(fs.readFileSync(result.content.at(-1).file).toString('hex',0,4),'89504e47');
    }
    const wav=await cli('video_audio',{asset:'hit.wav',wav:true});
    assert.equal(fs.readFileSync(wav.content[0].file).toString('ascii',0,4),'RIFF');
  }finally{await link.close();task.close();}
});

test('工具候选与原生属性分开合并，同属性冲突只允许核对',async t=>{
  const ctx=project(t,true),{id,doc}=ctx,task=await createAgentDraft({...ctx,prompt:'调整布局'});
  try{
    const registry=schema(doc.manifest),target='launch';
    const {revision}=json(await task.execute('studio_selection'));
    await task.execute('studio_preview',{revision,operations:[{op:'position',id:target,value:[13,14]}]});
    const from=op=>task.fromFiles(proposal(registry,doc,id,0,{kind:'all'},[{...op,id:target}]).next,registry,mergeIndependent);
    const merged=from({op:'scale',value:120});
    assert(!merged.previewOnly,merged.issue);
    assert.deepEqual(merged.next.values.positions[target],[13,14]);
    assert.equal(merged.next.values.scales[target],120);
    assert(from({op:'position',value:[7,9]}).previewOnly);
    assert.deepEqual(doc.values.positions,{});
  }finally{task.close();}
});

test('任务重开、后续否定、引用和流式公开消息不继承过期决定',t=>{
  const {root,settings}=project(t),task={};
  beginTask(task,{prompt:'制作广告',reviewProfile:'game-ad'},settings,[]);
  assert(task.casualAd);
  beginTask(task,{prompt:'科学讲解'},settings,[]);
  assert(!task.casualAd);
  for(const prompt of ['需要配乐\n取消配乐','标题为“添加音乐”','A film about music','add music\nremove music'])
    assert(!automaticSound({},prompt),prompt);
  const events=[],progress=publicProgress({report:e=>events.push(e)});
  progress('已读取工程，password=private ');progress('已读取工程，继续');
  assert.equal(events.length,1);
  assert(!events[0].preview.includes('private'));
  const cli=path.join(root,'node_modules/vidbricks');
  fs.mkdirSync(cli,{recursive:true});
  fs.writeFileSync(path.join(cli,'bin.mjs'),'throw Error("must not run")');
  assert.equal(runtimeDiagnostic(root).projectCli.status,'different');
});

test('候选批注另存前以工程和真实帧复核，跨范围和过期请求拒绝',async t=>{
  const {root:directory,id,doc,signal}=project(t,true);
  const registry=schema(doc.manifest),ctx={directory,signal,state:{registry,job:doc}};
  const target='launch',scope={kind:'all'};
  const next=proposal(registry,doc,id,0,scope,[{op:'position',id:target,value:[4,1]}]).next;
  const trial=proposal(registry,next,id,0,scope,[{op:'scale',id:target,value:115}]).next;
  const proof={revision:hash(JSON.stringify([next.manifest,next.values])),resources:captureBaseline(directory,{id,doc:next}).resources};
  const request={id,doc,next,proof,noteTrial:trial,noteGroups:[{scope:{from:0,to:90,targets:[target]}}]};
  const result=await verifyAgentDraft(ctx,request);
  assert(result.refreshed);
  assert.notEqual(result.compare[0].src,result.compare[1].src);
  assert.deepEqual(result.next.values.positions[target],[4,1]);
  assert.equal(result.next.values.scales[target],115);
  assert(!next.values.scales[target]);
  assert(!doc.values.positions[target]);
  await assert.rejects(verifyAgentDraft(ctx,{...request,noteGroups:[]}),/范围/);
  await assert.rejects(verifyAgentDraft(ctx,{...request,next:trial}),/候选/);
});

test('复用只限同一工程同版本同裁切，实际换源后解码像素改变',async t=>{
  const {root,signal}=project(t);
  const file=path.join(root,'public','shape.svg');
  const source=color=>fs.writeFileSync(file,'<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="'+color+'"/></svg>');
  const get=(times,more={})=>observe(root,'video_frames',{asset:'shape.svg',frames:Array(times).fill(0),...more},signal);
  source('red');
  const a=await get(1),b=await get(3);
  assert.equal(b.details.reused,1);
  assert.equal(b.details.returned,3);
  assert.equal((await get(1,{maxEdge:5})).details.reused,0);
  source('blue');
  await assert.rejects(get(1,{ifRevision:a.details.revision}),/变化/);
  const c=await get(3);
  const pixel=r=>[...PNG.sync.read(Buffer.from(r.content[1].data,'base64')).data.slice(0,3)];
  assert.deepEqual(pixel(b),[255,0,0]);
  assert.deepEqual(pixel(c),[0,0,255]);
  assert.equal(c.details.reused,0);
});

test('宿主与挂载视图同时排除隐私文件，普通源码保留',async t=>{
  const {root}=project(t);
  for(const file of ['.env','private.key','tokens.json','outline.md'])fs.writeFileSync(path.join(root,file),'data');
  const host=createAgentHost({root});
  try{
    for(const file of ['.env','private.key','tokens.json']){
      assert.throws(()=>host.workspace.readFile(file));
      assert(!host.baseVersion.workspace.files.some(row=>row.path===file));
    }
    assert.equal(host.workspace.readFile('outline.md'),'data');
  }finally{await host.close();}
});
