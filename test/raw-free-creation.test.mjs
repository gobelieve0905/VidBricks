import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {prepareDecomposition} from '../src/decomposition.mjs';
import {createFreeCreationTools,runFreeCreation} from '../src/agent-task.mjs';
import {referencePacket,referencePrompt} from '../src/agent-reference.mjs';

const {version}=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url)));

function fakeAgentHost(root) {
  const directory=fs.realpathSync(root), id=randomUUID(), workspace={hash:'raw-free-creation-fixture',files:[]};
  const runSpec={schema:'vidbricks.agent-run.v1',runId:id,sessionId:id,surface:'external',workspaceRoot:directory,
    cwd:directory,hostCwd:directory,baseVersion:id,selection:{},
    runtime:{id:'external',protocol:'external',identity:null,version:null,command:null,args:[]},model:null,thinking:null,
    mode:'free-creation',
    skill:{hash:null,bundleHash:null,source:'none'},
    environment:{path:process.env.PATH??'',cwd:directory,hostCwd:directory,inheritedKeys:[],injectedKeys:[],secretValuesOmitted:true},
    permissions:{source:'host',workspaceRead:true,workspaceWrite:true,shell:true,codeExecution:true,network:null},
    appBridge:{schema:'vidbricks.app-bridge.v1',transport:'file-bearer',endpoint:'file:///fixture',token:'fixture',
      sessionId:id,runId:id,methods:[]},capabilityFingerprint:'raw-free-creation-fixture'};
  return {baseVersion:{workspace},workspace:{list:()=>workspace},capabilities:()=>({}),
    prepareRuntime:async()=>({runSpec,close:async()=>{}}),close:async()=>{}};
}

function packStub(args,cwd,env) {
  assert.deepEqual(args.slice(0,2),['pack','--ignore-scripts']);
  fs.writeFileSync(path.join(env.npm_config_pack_destination,`vidbricks-${version}.tgz`),'offline fixture');
}

test('自由创作工具只携带普通工作区上下文，不创建 VidBricks 工程骨架',async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-raw-free-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const tools=createFreeCreationTools({prompt:'从零写一个代码视频',references:['参考图 A']});
  assert.deepEqual(tools.catalog,{});
  assert.equal(tools.currentContext().mode,'free-creation');
  assert.deepEqual(tools.snapshot().references,['参考图 A']);

  let prompt,received;
  const result=await runFreeCreation({cwd:root,agent:'external',prompt:'从零写一个代码视频',
    signal:AbortSignal.timeout(20000),agentHost:fakeAgentHost(root),
    handoff:async (message,_images,_signal,_ticket,target)=>{
      prompt=message;
      received=target;
      fs.writeFileSync(path.join(root,'scene.js'),'export const scene = { objects: [{ id: "free-layer", kind: "shape", bbox: [0, 0, 100, 60] }] };\n');
      return {answer:'自由创作完成'};
    }});
  assert.equal(result.freeCreation,true);
  assert.equal(result.draft.standalone,true);
  assert.equal(received.runSpec.mode,'free-creation');
  assert.equal(received.runSpec.skill.source,'none');
  assert.equal(fs.existsSync(path.join(root,'vidbricks-project.json')),false);
  assert.equal(fs.existsSync(path.join(root,'vidbricks-refine.json')),false);
  assert.equal(fs.existsSync(path.join(root,'src','index.tsx')),false);
  assert.equal(fs.existsSync(path.join(root,'src','Stage.tsx')),false);
  assert.equal(fs.existsSync(path.join(root,'.vidbricks','agent-turns')),false);
  assert.equal(fs.existsSync(path.join(root,'scene.js')),true);
  assert.match(prompt,/【自由创作模式】/);
  assert.doesNotMatch(prompt,/【VidBricks 默认 Skill】|【VidBricks 工程资源视图】|project_context/);
});

test('内外 Agent 的自由创作提示和工具边界保持一致',()=>{
  const base={request:'从零生成一段代码视频',context:{mode:'free-creation'},catalog:createFreeCreationTools().catalog,
    skill:'',freeCreation:true};
  const internal=referencePrompt(referencePacket(base));
  const external=referencePrompt(referencePacket(base));
  assert.equal(internal,external);
  assert.doesNotMatch(internal,/【VidBricks 默认 Skill】|【VidBricks 工程资源视图】|project_context/);
});

test('自由创作仍把用户选区、帧和附件作为可视化上下文交给 Agent',()=>{
  const context={mode:'free-creation',frame:42,selection:['title'],selectedLayers:[{id:'title',name:'标题',kind:'text'}],
    attachments:[{kind:'frame',frame:42,mimeType:'image/png'}]};
  const tools=createFreeCreationTools({prompt:'继续创作',context});
  const prompt=referencePrompt(referencePacket({request:'继续创作',context:tools.currentContext(),catalog:tools.catalog,skill:'',freeCreation:true}));
  assert.equal(tools.currentContext().frame,42);
  assert.deepEqual(tools.currentContext().selection,['title']);
  assert.equal(tools.currentContext().selectedLayers[0].name,'标题');
  assert.match(prompt,/title/);
  assert.match(prompt,/42/);
  assert.doesNotMatch(prompt,/【VidBricks 默认 Skill】|【VidBricks 工程资源视图】/);
});

test('code-aware 拆解保存源码快照并重建图层，源码缺失明确回退',async t=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'vb-code-decompose-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const source=path.join(parent,'input.mp4'); fs.writeFileSync(source,'offline video fixture');
  const code=path.join(parent,'code'); fs.mkdirSync(code);
  fs.writeFileSync(path.join(code,'scene.js'),`export const scene={objects:[{id:'source-title',kind:'text',component:'Title',text:'可编辑标题',bbox:[10,10,160,30]}]};\n`);
  const root=path.join(parent,'project');
  const result=await prepareDecomposition({root,source,metadata:{width:320,height:180,fps:30,duration:2},npm:packStub,
    mode:'reconstruct',sourceMode:'code-aware',codeSource:code,rebuild:true});
  const rebuiltManifest=result.manifest;
  assert.equal(rebuiltManifest.source.code.reconstruction.status,'reconstructed');
  assert.equal(rebuiltManifest.source.code.snapshot.files.length,1);
  assert.equal(rebuiltManifest.elements.find(row=>row.id==='source-title').representation,'reconstructed');
  const project=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'),'utf8'));
  assert.equal(project.compositions[0].objects.some(row=>row.id==='source-title'),true);
  assert.equal(project.compositions[0].objects.find(row=>row.id==='source-video').hidden,true);

  const missingRoot=path.join(parent,'missing-project');
  const missing=await prepareDecomposition({root:missingRoot,source,metadata:{width:320,height:180,fps:30,duration:2},npm:packStub,
    mode:'reconstruct',sourceMode:'code-aware',codeSource:path.join(parent,'missing-code')});
  assert.equal(missing.decomposition.sourceMode,'pixel-only');
  assert.ok(missing.decomposition.issues.some(row=>row.code==='CODE_SOURCE_UNAVAILABLE'));
  assert.equal(missing.decomposition.elements.some(row=>row.representation==='reconstructed'),false);
});
