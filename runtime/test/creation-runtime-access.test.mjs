import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fixture} from './creation-case.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {liveProduction} from '../../src/live-production.mjs';

function project(old){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'runtime-'));
  return {root,...fixture(root,old)};
}
async function open(t,{root,id,doc},options){
  const task=await createAgentDraft({root,id,doc,signal:t.signal,...options});
  t.after(()=>task.close());
  return task;
}
async function read(execute,name,args={}){
  const reply=await execute(name,args);
  assert(!reply.isError,reply.content[0].text);
  return JSON.parse(reply.content[0].text);
}
async function capabilities(execute){
  const {capabilities:info}=await read(execute,'video_task');
  const status=await read(execute,'video_workspace',{action:'status'});
  assert.deepEqual(info.languages,status.languages);
  assert.equal(info.runtimeScope,status.runtimeScope);
  assert.match(info.runtimeScope,/video_run.*client-native/i);
  return info;
}

test('选区可从脚本工作文件提交局部候选，任务与窗口报告相同运行器',async t=>{
  const p=project(true),layer=p.doc.manifest.compositions[0].objects.at(-1);
  const task=await open(t,p,{prompt:'微调装置位置',scope:{kind:'selection',ids:[layer.id]}});
  const info=await capabilities(task.execute);
  assert.match(info.scene,/studio_preview.*workFile/);
  assert(!info.stageFile);
  assert.ok(info.languages.includes('javascript'));
  const edit={operations:[{id:layer.id,op:'position',value:[14,28]}]};
  const workFile='work/edit.json';
  const run=await read(task.execute,'video_run',{language:'javascript',
    source:'await vb.writeText("work/edit.json",'+JSON.stringify(JSON.stringify(edit))+');'});
  assert.deepEqual(run.changed,[workFile]);
  await assert.rejects(task.execute('video_patch',{patches:[{id:layer.id,changes:{pivot:[14,28]}}]}),/studio_preview/);
  await task.execute('studio_preview',{revision:task.context.revision,workFile});
  assert.deepEqual(task.snapshot().next.values.positions[layer.id],[14,28]);
  assert.equal(p.doc.values.positions[layer.id],undefined);
  const w={},snap={...p.doc,composition:p.id,production:true,base:1,generation:1};
  const window=await capabilities((method,args)=>liveProduction(p.root,w,snap,{method,...args},()=>assert.fail('不应应用'),t.signal));
  assert.equal(window.stageFile,'video_stage_file');
  assert.deepEqual(window.languages,info.languages);
});

test('缺少隔离脚本运行器时仍可用工作文件从零制作文字导览，恢复后重新检测',async t=>{
  const p=project(false),task=await open(t,p,{prompt:'制作声音导览标题'});
  const original=process.env.VIDBRICKS_SHELL;
  try{
    process.env.VIDBRICKS_SHELL=path.join(p.root,'absent','chrome-headless-shell');
    const info=await capabilities(task.execute);
    assert.ok(!info.languages.includes('javascript')&&!info.languages.includes('typescript'));
    assert.equal(info.stageFile,'video_stage_file');
    await assert.rejects(task.execute('video_run',{language:'javascript',source:'return true'}),/video_workspace status/);
    const file='work/intro.json';
    await task.execute('video_workspace',{action:'write',path:file,content:JSON.stringify({
      objects:[{kind:'text',id:'intro',text:'Listen',size:[185,56]}]
    })});
    await task.execute('video_stage_file',{path:file,target:'scene.json'});
    assert.ok(task.snapshot().next.manifest.compositions[0].objects.some(row=>row.id==='intro'));
  }finally{
    if(original===undefined)delete process.env.VIDBRICKS_SHELL;
    else process.env.VIDBRICKS_SHELL=original;
  }
  assert.ok((await capabilities(task.execute)).languages.includes('typescript'));
});

test('只读、待用户选择或待设计确认时保留私下试作，不提示越权写入',async t=>{
  for(const options of [{readOnly:true},{prompt:'等我选择再动手'},{requireDesignApproval:true}]){
    const task=await open(t,project(false),options);
    const info=await capabilities(task.execute);
    assert.match(info.target,/work\//);
    assert.doesNotMatch(info.scene+info.source+info.selection,/video_compute replace|video_write|studio_preview/);
    assert.ok(!info.stageFile&&task.catalog.video_stage_file);
    await task.execute('video_workspace',{action:'write',path:'work/idea.txt',content:'note'});
    const script=await read(task.execute,'video_run',{language:'typescript',source:'return await vb.readText("work/idea.txt");'});
    assert.equal(script.result,'note');
    await assert.rejects(task.execute('video_write',{path:'scene.json',content:'{"objects":[]}'}),/咨询|等待|确认/);
    assert.equal(task.snapshot().next,undefined);
  }
});
