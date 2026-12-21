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
const {hash,saveJson,readJson}=await import('../../src/files.mjs');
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
    prompt:'用选中的图片制作 3 秒 640x360 动画，包含竖向长方形、字母 A，独立可编辑。',files:['gel-1.svg'],frame:0,fresh:true};
  body.doc.manifest.compositions[0].timing.events=[];
  saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
  const state=await prepare({directory,id:body.id});
  const events=[];
  const ctx={directory,state,signal:AbortSignal.timeout(120000),report:e=>events.push(e),
    executable:path.join(home,body.session+'.mjs')};
  return {body,ctx,events};
}

test('Pi 从素材原件和自选帧生成工作文件，写入后按最新版本复查',async t=>{
  const {ctx,body,events}=await setup(t);
  const base=readJson(path.join(ctx.directory,'vidbricks-project.json'));
  const script=`
    const ref:Uint8Array=await vb.readBytes('work/ref.png');
    const svg=await vb.readText('assets/gel-1.svg');
    const task=JSON.parse(await vb.readText('project/task.json'));
    if(!svg.includes('svg')||ref.length<200||!task.prompt)throw Error('未获得原件、帧或原始要求');
    await vb.writeText('work/out.json',JSON.stringify(${JSON.stringify(program)}));
    return task.prompt;
  `;
  const answer=await generate(ctx,body,`async ({call})=>{
    const run=async(name,args)=>{
      const r=await call(name,args);
      assert(!r.isError,name+' '+r.content[0]?.text?.slice(0,320));
      return r;
    };
    const work=(action,args={})=>run('video_workspace',{action,...args});
    assert.equal((await run('video_task',{section:'assets'})).content[0].text,(await run('video_task',{section:'assets'})).content[0].text);
    const info=JSON.parse((await work('status')).content[0].text);
    assert.equal(info.scope,'chat');
    const captured=await work('capture',{source:'gel-1.svg',frame:0,path:'work/ref.png'});
    assert(captured.content.some(b=>b.type==='image'));
    const view=await work('view',{path:'work/ref.png'});
    assert(view.content.some(b=>b.type==='image'));
    await work('write',{path:'work/program.ts',content:${JSON.stringify(script)}});
    await run('video_run',{language:'typescript',assets:['gel-1.svg'],path:'work/program.ts'});
    await run('video_stage_file',{path:'work/out.json',target:'scene.json',sceneRevision:info.sceneRevision});
    await work('capture',{source:'draft',frame:37,path:'work/preview.png'});
    const held=await run('video_pick',{source:'draft',frames:[78,89]});
    assert.deepEqual(held.details.identicalPictures,[[78,89]]);
    const compare=await work('view',{paths:['work/ref.png','work/preview.png']});
    assert.equal(compare.content.filter(b=>b.type==='image').length,2);
    await run('video_verify',{});
    return '工作文件已完成';
  }`);
  assert.equal(answer.agentEvidence.frameImages,4);
  assert.equal(answer.agentEvidence.writes,1);
  assert(events.some(e=>e.phase==='stagePreview'));
  const draft=readJson(bindingPath(ctx.directory,body.id,body.session)+'.draft');
  assert.equal(draft.next.manifest.compositions[0].objects.length,3);
  assert(draft.checked);
  assert.deepEqual(readJson(path.join(ctx.directory,'vidbricks-project.json')),base);
  assert(!fs.existsSync(path.join(ctx.directory,'.author-work.json')));
});

test('会话副本跨暂停恢复，拒绝越权并回滚脚本失败',async()=>{
  const {withAuthorFiles}=await import('../../test/legacy/author-files.mjs');
  const {workspaceTool}=await import('../../src/author-workspace.mjs');
  const folder=fs.mkdtempSync(path.join(home,'copies-'));
  const privateFile=path.join(folder,'chat.json');
  async function turn(run,resetWorkspace=false){
    const root=fs.mkdtempSync(path.join(folder,'turn-'));
    saveJson(path.join(root,'.studio.json'),{author:true});
    const ctx={root,persistent:true,owner:{},manifest:{},assets:[],settings:{},task:{}};
    return withAuthorFiles({cwd:root,studio:true,author:true,resetWorkspace},privateFile,()=>run(
      (action,args={})=>workspaceTool(ctx,'video_workspace',{action,...args}),
      args=>workspaceTool(ctx,'video_run',{language:'javascript',...args})
    ));
  }
  const key={path:'work/sample.txt'};
  await assert.rejects(turn(async work=>{
    for(const path of ['work/../test','/tmp/file','work/.studio.json','work/CON.txt','work/test\\1'])
      await assert.rejects(work('write',{path,content:'bad'}));
    await work('write',{...key,content:'saved'});
    throw Error('paused');
  }),/paused/);
  await turn(async(work,run)=>{
    assert.equal((await work('read',key)).content[0].text,'saved');
    await assert.rejects(work('remove',{...key,fileRevision:'stale'}),/变化/);
    await assert.rejects(run({source:'return 1',assets:['private.mp4']}),/范围/);
    const result=await run({source:'await vb.writeText("work/sample.txt","bad");throw Error("rollback")'});
    assert(result.isError);
    assert.match((await work('output')).content[0].text,/rollback/);
    assert.equal((await work('read',key)).content[0].text,'saved');
  });
  await turn(async work=>assert.equal((await work('list')).content[0].text,'[]'),true);
  await turn(async work=>assert.equal((await work('list')).content[0].text,'[]'));
});

test('真实失败形状回放：292 层工程外壳、6 个 NaN 坐标与原生素材槽',async()=>{
  const {workspaceTool,resetWorkspace}=await import('../../src/author-workspace.mjs');
  const {sceneProgram}=await import('../creation-native.mjs');
  const {creationDefaults}=await import('../creation-defaults.mjs');
  const {expand}=await import('../creation-layer.mjs');
  const root=fs.mkdtempSync(path.join(home,'generated-'));
  const settings={width:1080,height:1920,fps:30,seconds:59};
  const asset={kind:'image',path:'Media/tank.png',name:'tank.png'};
  const ctx={root,owner:{},manifest:{},assets:[asset],task:{},settings,id:'LayeredScene',
    stage:(target,content)=>{assert.equal(target,'scene.json');return {content:[],program:JSON.parse(content)};}};
  const run=(name,args)=>workspaceTool(ctx,name,args);
  const source=`
    const objects=[{id:'tank',kind:'image',content:{asset:{kind:'image',default:'Media/tank.png',options:[{name:'tank',path:'Media/tank.png'}]}}}];
    for(const [i,l] of [['a','B'],['b','O'],['c','W']]){
      const x=420+i*120;
      objects.push({id:'tank-bubble-'+i,kind:'ellipse',pivot:[x,365],size:[78,78],opacity:.7,props:{stroke:'#FFFFFF',strokeWidth:4}});
      objects.push({id:'tank-letter-'+i,kind:'text',text:l,pivot:[x,368],align:'center',fontWeight:900});
    }
    while(objects.length<292)objects.push({id:'tile-'+objects.length,kind:'rectangle'});
    const scene={id:'LayeredScene',duration:1770,objects};
    await vb.writeText('work/scene.json',JSON.stringify({runtimeVersion:1,entry:'src/index.tsx',compositions:[scene]}));`;
  const generate=async source=>JSON.parse((await run('video_run',{language:'javascript',source})).content[0].text).scenes[0];
  const broken=await generate(source);
  assert.equal(broken.objects,292);
  assert.equal(broken.diagnostics.length,6);
  assert.equal(broken.diagnostics[0].field,'pivot[0]');
  assert.match(broken.units,/0\.7%/);
  assert.equal((await run('video_workspace',{action:'script'})).content[0].text,source);
  const fixed=await generate(source.replace('420+i*120',"420+'abc'.indexOf(i)*120"));
  assert.deepEqual(fixed.diagnostics,[]);
  for(const target of ['scene.json','vidbricks-project.json']){
    const result=await run('video_stage_file',{path:'work/scene.json',target});
    const program=sceneProgram(result.program,ctx.id);
    assert.equal(program.objects.length,292);
    const rows=creationDefaults(program,{settings,files:[asset]}).objects;
    const scene={...settings,timing:{duration:1770}};
    const layers=rows.map(row=>expand(row,scene,new Map([[asset.path,asset]]),0,1));
    assert.equal(layers[0].content.asset.default,asset.path);
    assert.equal(layers[1].pivot[0],420);
    assert.equal(layers[2].typography.style.fontWeight,900);
  }
  const comp={id:ctx.id,objects:[]};
  for(const input of [{compositions:[comp,comp]},{compositions:[{...comp,id:'other'}]},
    {compositions:[comp],art:'malicious.tsx'},{compositions:[{...comp,duration:20,timing:{duration:21}}]}])
    assert.throws(()=>sceneProgram(input,ctx.id),/scene.json/);
  const pending=run('video_stage_file',{path:'work/scene.json',target:'scene.json'});
  resetWorkspace(ctx.owner);
  await assert.rejects(pending,/任务已切换/);
});

test('只有出入场与隐藏参考视频的 292 层初稿不能被统计为 292 个动画层',async()=>{
  const {motionSources}=await import('../agent-scene.mjs');
  const scene={timing:{duration:1770},objects:Array.from({length:292},(_,i)=>({
    id:'layer-'+i,component:i<2?'Video':'Shape',from:i===1?1620:0,to:i===1?1770:1620,opacity:i<2?0:100
  }))};
  assert.deepEqual(motionSources(scene),{tracks:0,cutsOnly:290,clips:0,custom:0});
  scene.objects[1].opacity=100;
  scene.objects[2].keys=[{f:0,x:0},{f:20,x:0}];
  scene.objects[3].keys=[{f:0,x:0},{f:20,x:12}];
  scene.objects[4].component='Shader';
  assert.deepEqual(motionSources(scene,[{name:'Shader'}]),{tracks:1,cutsOnly:288,clips:1,custom:1});
});

test('自绘与原生组件切换仍通过草稿写入通道，保留 id 和键轨道',async()=>{
  const {patchTool}=await import('../../src/scene-patch.mjs');
  const row={id:'success-panel',kind:'rectangle',pivot:[90,110],keys:[{f:0,x:0},{f:25,x:90}]};
  const root=fs.mkdtempSync(path.join(home,'patch-'));
  saveJson(path.join(root,'scene.json'),{objects:[row]});
  const patch=patchTool(root,{execute:async(_,{content})=>JSON.parse(content)});
  const apply=changes=>patch.execute('change',{patches:[{id:row.id,changes}]});
  const updated=(await apply({component:'Platform',props:{tint:'#062A32'}})).objects[0];
  assert.equal(updated.component,'Platform');
  assert.equal(updated.kind,undefined);
  assert.equal(updated.id,row.id);
  assert.deepEqual(updated.keys,row.keys);
  await assert.rejects(apply({kind:'image',component:'Platform'}),/类型/);
});
