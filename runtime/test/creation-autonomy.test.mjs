import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {installAuthor} from './offline-author.mjs';

// Isolate discovery and saved sessions before loading the application's state.
// Even a missing or malformed fixture cannot fall back to an installed Pi.
const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-home-'));
after(()=>fs.rmSync(home,{force:true,recursive:true,maxRetries:3}));
Object.assign(process.env,{VIDBRICKS_HOME:home,VIDBRICKS_SYSTEM_PI:'off',PATH:home,
  PI_CODING_AGENT_DIR:path.join(home,'pi'),PI_CODING_AGENT_SESSION_DIR:path.join(home,'sessions'),
  npm_config_offline:'true',VIDBRICKS_PI:path.join(home,'unavailable.mjs')});
if(process.platform==='win32')process.env.APPDATA=home;
const {fixture}=await import('./creation-case.mjs');
const {prepare}=await import('../host.mjs');
const {assistant}=await import('../assistant.mjs');
const {saveJson,readJson}=await import('../../src/files.mjs');
const {videoGuide}=await import('../../src/video-guide.mjs');
const {liveProduction}=await import('../../src/live-production.mjs');
const {bindingPath}=await import('../../src/agent-sessions.mjs');

async function generate(ctx,body,author){
  installAuthor(ctx.executable,author);
  try{return await assistant(ctx,body);}
  catch(error){
    const log=ctx.executable+'.log';
    if(fs.existsSync(log))throw Error(fs.readFileSync(log,'utf8'),{cause:error});
    throw error;
  }
}

const program={objects:[
  {id:'tile',kind:'rectangle',size:[120,164],pivot:[280,150],props:{radius:9,tint:'#daf5ff'}},
  {id:'original',kind:'image',path:'gel-1.svg',size:[98,104],pivot:[280,150],keys:[{f:0,y:120},{f:78,y:171}]},
  {id:'caption',kind:'text',text:'A',size:[63,70],pivot:[280,150]}
]};
async function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-'));
  t.after(()=>fs.rmSync(directory,{force:true,recursive:true,maxRetries:3}));
  const body={...fixture(directory,false),action:'plan',production:'author',model:'mock/author',session:crypto.randomUUID(),
    prompt:'用选中的图片制作 3 秒 640x360 动画，包含竖向长方形、字母 A，独立可编辑。',files:['gel-1.svg'],frame:0,fresh:true,autoSound:false};
  body.doc.manifest.compositions[0].timing.events=[];
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  const state=await prepare({directory,id:body.id});
  const events=[];
  const ctx={directory,state,signal:AbortSignal.timeout(120000),report:e=>events.push(e),
    executable:path.join(home,body.session+'.mjs')};
  return {body,ctx,events};
}

test('同一任务通过用户原生客户端和外部窗口，自主选帧、提交、再选帧、修改、验收，原件不动',async t=>{
  const {body,ctx,events}=await setup(t);
  const {directory}=ctx;
  const base=readJson(path.join(directory,'vidbricks-project.json'));
  const changed={patches:[{id:'caption',changes:{text:'B'}}]};
  const commands=[
    ['video_task',{section:'instruction'}],['video_pick',{source:'gel-1.svg',frames:[0]}],
    ['video_write',{path:'scene.json',content:JSON.stringify(program)}],['video_frames',{frames:[37,76]}],
    ['video_patch',changed],['video_pick',{source:'draft',frames:[37,89]}],['video_verify',{}]
  ];
  const result=await generate(ctx,body,`async ({call,prompt,images})=>{
    const skill=(await call('video_guide',{document:'skill'})).content[0].text;
    assert.equal(skill,${JSON.stringify(videoGuide('skill'))});
    assert(!prompt.includes(skill));
    assert(prompt.includes('【VidBricks 工程资源视图】'));
    assert(Array.isArray(images));
    assert.notEqual(fs.realpathSync(process.cwd()),${JSON.stringify(fs.realpathSync(directory))});
    assert(fs.existsSync('vidbricks-project.json'));
    assert(fs.existsSync('public/gel-1.svg'));
    const list=await call('video_task',{section:'assets'});
    assert(!list.isError&&!list.content[0].text.includes('.studio.json'));
    const rows=[];
    for(const [name,args] of ${JSON.stringify(commands)}){
      const reply=await call(name,args);
      assert(!reply.isError,name+' '+reply.content[0].text?.slice(0,210));
      rows.push(name);
      if(name==='video_task')assert.equal(JSON.parse(reply.content[0].text).prompt,${JSON.stringify(body.prompt)});
      if(name==='video_pick'||name==='video_frames'){
        assert.equal(reply.content.filter(v=>v.type==='image'&&Buffer.from(v.data,'base64').length>200).length,args.frames.length);
      }
    }
    return rows.join(',');
  }`);
  assert.equal(events.filter(e=>e.phase==='request').length,1);
  assert.equal(result.agentEvidence.frameImages,5);
  assert.equal(result.agentEvidence.frameErrors,0);
  assert(!events.some(e=>e.phase==='compare'||e.phase==='retry'));
  const draft=readJson(bindingPath(directory,body.id,body.session)+'.draft');
  const scene=draft.next.manifest.compositions[0];
  assert.equal(scene.objects.length,3);
  assert.equal(scene.objects[2].content.text,'B');
  assert.equal(result.summary,commands.map(([name])=>name).join(','));
  assert(draft.checked);
  assert.deepEqual(readJson(path.join(directory,'vidbricks-project.json')),base);
  const w={},snap={...body.doc,composition:body.id,production:true,base:1,generation:1};
  const invoke=(method,args)=>liveProduction(directory,w,snap,{method,...args},()=>assert.fail('只暂存'),ctx.signal);
  await invoke('video_begin',{prompt:body.prompt,settings:body.settings,required:body.files,autoSound:false});
  for(const [name,args] of commands){
    const reply=await invoke(name,args);
    assert(!reply.isError,reply.content[0].text.slice(0,128));
  }
  assert.deepEqual(JSON.parse(JSON.stringify(w.stage.manifest.compositions[0])),scene);
  const recovered=await assistant(ctx,{...body,action:'recoverAgentDraft'});
  assert.deepEqual(recovered.next,draft.next);
  assert.deepEqual(readJson(path.join(directory,'vidbricks-project.json')),base);
});

test('Pi 自主制作不附加第二轮审美裁判，不触发资源替换，用户原话和任意素材可重读',async t=>{
  const {body,ctx,events}=await setup(t);
  delete body.production; // The public assistant entry also defaults to author.
  const result=await generate(ctx,body,`async ({call,prompt})=>{
    assert(!prompt.includes(${JSON.stringify(videoGuide('skill'))}));
    assert(prompt.includes('【VidBricks 工程资源视图】'));
    const data=async section=>JSON.parse((await call('video_task',{section})).content[0].text);
    assert.equal((await data('instruction')).prompt,${JSON.stringify(body.prompt)});
    assert((await data('assets')).some(f=>f.path==='gel-2.svg'));
    const original=await call('video_pick',{source:'gel-2.svg',frames:[0]});
    assert(original.content.some(c=>c.type==='image'&&c.data));
    const write=await call('video_write',{path:'scene.json',content:${JSON.stringify(JSON.stringify(program))}});
    assert(!write.isError);
    return '只提交这一版';
  }`);
  assert.equal(events.filter(e=>e.phase==='request').length,1);
  assert.equal(result.next.manifest.compositions[0].objects.length,3);
  assert.equal(result.checked,false);
});

test('自主模式明确失败不会重新委派或跨供应商回退',async t=>{
  const {body,ctx}=await setup(t);
  await assert.rejects(assistant(ctx,body),/所选 Agent 不可用/);
  const failure=`async ()=>{fs.appendFileSync(import.meta.filename+'.calls','1');throw Error('模拟服务失败');}`;
  await assert.rejects(generate(ctx,body,failure),/模拟服务失败/);
  assert.equal(fs.readFileSync(ctx.executable+'.calls','utf8'),'1');
  ctx.executable=path.join(home,'reject.mjs');
  const reject=`async ()=>{fs.appendFileSync(import.meta.filename+'.calls','1');return '{"objects":[]}';}`;
  const text=await generate(ctx,{...body,session:crypto.randomUUID(),model:'mock/reject'},reject);
  assert.equal(text.answer,'{"objects":[]}');
  assert(!text.next,'客户端回复不能被擅自当作工作稿');
  assert.equal(fs.readFileSync(ctx.executable+'.calls','utf8'),'1');
});

test('自主广告在同一会话内复核，只采纳同版证据，旧版结论失效',async t=>{
  const {body,ctx,events}=await setup(t);
  body.prompt='制作休闲游戏广告，640x360，时长3秒，全程静音。';
  const result=await generate(ctx,body,`async ({call,prompt})=>{
    assert(!prompt.includes('通过 video_guide 读取 casual-game-creative-director'));
    const run=async(name,args={})=>{
      const r=await call(name,args);
      assert(!r.isError,r.content[0].text?.slice(0,240));return r.details;
    };
    await run('video_begin',{prompt:${JSON.stringify(body.prompt)},reviewProfile:'game-ad'});
    await run('video_write',{path:'scene.json',content:${JSON.stringify(JSON.stringify({...program,soundtrack:false}))}});
    const first=await run('video_verify');
    assert(!first.quality.passed&&first.revision);
    const conclusion=info=>({revision:info.revision,pass:true,evidence:Object.fromEntries(
      ['gameplay','art','creative','motion'].map(k=>[k,{pass:true,finding:'字母位于竖版牌面，球从上向下运动',frames:[info.frames[0],info.frames.at(-1)]}]))});
    assert((await run('video_verify',{review:conclusion(first)})).quality.passed);
    await run('video_patch',{patches:[{id:'caption',changes:{text:'C'}}]});
    const stale=await call('video_verify',{review:conclusion(first)});
    assert(stale.isError&&stale.content[0].text.includes('版本'));
    const second=await run('video_verify');
    assert.notEqual(first.revision,second.revision);
    assert(!second.quality.passed,'旧版通过结论不能继承到新版');
    const final=await run('video_verify',{review:conclusion(second)});
    assert(final.quality.passed,JSON.stringify(final.quality.issues));
    const again=await run('video_verify');
    assert.equal(again.revision,second.revision);
    assert(again.quality.passed,JSON.stringify(again.quality.issues));
    return '已检查第二版';
  }`);
  assert.equal(events.filter(e=>e.phase==='request').length,1);
  assert(result.checked);
  assert(!events.some(e=>e.phase==='compare'||e.phase==='retry'));
});

test('不同选帧请求不累计为死循环，成功后清除旧诊断，完全相同的失败可止损',async()=>{
  const {toolGuard}=await import('../../test/legacy/tool-guard.mjs');
  const guard=toolGuard({author:true});
  const call=frame=>guard({type:'tool_execution_end',toolName:'video_frames',isError:true,args:{frames:[frame],seconds:[0]},
    result:{content:[{type:'text',text:'FRAME_SELECTOR_CONFLICT'}]}});
  for(let f=0;f<100;f++)assert(!call(f).stop);
  guard({type:'tool_execution_end',toolName:'video_task',result:{}});
  for(let n=1;n<=4;n++)assert.equal(call(99).stop,n===4);
  const check=()=>guard({type:'tool_execution_end',toolName:'video_verify',args:{},isError:true,
    result:{content:[{type:'text',text:'foam-0.life (unchanged)'}]}});
  for(let i=0;i<5;i++){
    assert.equal(check().stop,false);
    guard({type:'tool_execution_end',toolName:'video_patch',result:{details:{written:['scene.json']}}});
  }
  for(let n=1;n<=4;n++)assert.equal(check().stop,n===4);
});
