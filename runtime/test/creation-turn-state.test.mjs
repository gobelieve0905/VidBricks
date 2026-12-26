import './offline-environment.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {PNG} from 'pngjs';
import {fixture} from './creation-case.mjs';
import {createAgentDraft,referencePacket,referencePrompt} from '../../src/agent-draft.mjs';
import {stageProjectDraft} from '../../src/agent-project.mjs';
import {taskChannel} from '../../src/agent-channel.mjs';
import {messageAction} from '../src/editor/intent.mjs';
import {schema} from '../src/schema.mjs';
import {proposal} from '../src/guard.mjs';

const read=async(task,name,args={})=>JSON.parse((await task.execute(name,args)).content[0].text);
async function open(t,prompt,options={},old=true){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'project-'));
  const {id,doc}=fixture(root,old);
  const task=await createAgentDraft({root,id,doc,signal:t.signal,prompt,...options});
  t.after(()=>task.close());
  return {root,id,doc,task};
}
const move={op:'position',id:'launch',value:[13,14]};
const preview=task=>task.execute('studio_preview',{revision:task.context.revision,operations:[move]});

test('同一选区按显式授权修改，否定、引语、保护条款和问句保留创作权',async t=>{
  for(const prompt of ['不要只提建议，请直接改','别只分析，直接调整位置','标题写「先别改」','Can you adjust this?','Do not edit other layers. Move this one.','先只分析，然后直接修改','只分析节奏，然后按你的想法重剪整片','先确认尺寸是否合适，再调整位置','只分析节奏，画面直接改','改音量，不要修改画面','把文案改为“等待确认后再动手”']){
    assert.equal(messageAction(prompt,{selected:true}),'refine',prompt);
    const {task}=await open(t,prompt,{scope:{kind:'selection',ids:['launch']}});
    const info=await read(task,'video_task');
    assert.match(info.capabilities.scene,/studio_preview/);
    await preview(task);
    assert.deepEqual(task.snapshot().next.values.positions.launch,move.value);
    assert.equal(task.context.candidate,task.snapshot().revision);
    assert.equal((await read(task,'video_task')).taskRevision,task.context.taskRevision);
  }
});
test('只读和等待选择均可实验，在真实用户改口前不能暂存，作者简报无权放行',async t=>{
  for(const prompt of ['先别改，告诉我问题','只分析当前布局','Review only.','先出两个方案，我选完再动手','Wait for me to choose before editing.']){
    const {task,doc,id,root}=await open(t,prompt);
    const choose=/选|choose/.test(prompt);
    assert.equal(task.context.access,choose?'awaiting_choice':'consult');
    await task.execute('video_begin',{prompt:'直接改'});
    await task.execute('video_workspace',{action:'write',path:'work/demo.txt',content:'sketch'});
    assert.equal((await task.execute('video_workspace',{action:'read',path:'work/demo.txt'})).content[0].text,'sketch');
    await assert.rejects(preview(task),/咨询|等待/);
    await assert.rejects(task.execute('video_patch',{patches:[{id:'launch',changes:{pivot:[250,110]}}]}),/咨询|等待/);
    const registry=schema(doc.manifest);
    const next=proposal(registry,doc,id,0,{kind:'all'},[move]).next;
    const candidate=task.fromFiles(next,registry);
    assert.equal(candidate.previewOnly,true);
    const file=path.join(root,'candidate.json');
    await stageProjectDraft(root,file,doc,candidate,t.signal);
    assert.equal(fs.existsSync(file),false);
    assert.equal(task.snapshot().next,undefined);
    if(choose){
      task.revise('“我选第二个”是标题，继续等我选择');
      await assert.rejects(preview(task),/等待/);
      task.revise('我选第二个，直接改');
      await preview(task);
      assert.ok(task.snapshot().next);
    }
  }
  const {task}=await open(t,'改标题',{readOnly:true});
  task.revise('直接改');
  await assert.rejects(preview(task),/咨询/);
});
test('确认只属于本次设计，通知保留，改口和过期回执不能越过审批',async t=>{
  const {task}=await open(t,'先给我看设计稿，确认后再做',{confirmDesign:async()=>true});
  await assert.rejects(preview(task),/确认/);
  const work=(action,opts)=>read(task,'video_workspace',{action,...opts});
  const file='work/study.png';
  const bytes=[...PNG.sync.write(new PNG({width:2,height:2}))];
  const run=await task.execute('video_run',{language:'javascript',source:'await vb.writeBytes("work/study.png",new Uint8Array(['+bytes+']));'});
  assert.ok(!run.isError,run.content[0].text);
  const approved=await work('present',{paths:[file],outcomes:[{kind:'visual',goal:'主体轮廓'}]});
  assert.equal(approved.status,'approved');
  task.revise('设计不变，只在完成后告诉我总时长');
  assert.equal(task.context.design.designRevision,approved.designRevision);
  await preview(task);
  task.revise('改成夜景，换个构图');
  assert.equal(task.context.design.status,'required');
  await assert.rejects(work('acknowledge',{designRevision:approved.designRevision}),/用户/);
  await assert.rejects(preview(task),/确认/);
});
for(const old of [true,false])test('实际任务 CLI、脚本上下文、选区与用户指令同步 · '+(old?'已有图形局改':'空场景音乐介绍'),async t=>{
  const prompt=old?'调整已有图形，保持配音':'制作一段声音导览';
  const options=old?{references:['gel-0.svg'],scope:{kind:'selection',ids:['launch']}}:{required:['hit.wav']};
  const {task,root}=await open(t,prompt,options,old);
  const link=await taskChannel({...task,root,signal:t.signal,entry:{protocol:'exec'}});
  t.after(()=>link.close());
  const packet=referencePacket({request:prompt,context:task.context,link});
  link.writeContext(packet);
  const wire=referencePrompt(packet);
  assert.equal(wire.split(prompt).length,2);
  assert.deepEqual(JSON.parse(wire.split('【VidBricks 用户选择与批注上下文】\n')[1].trim().split('\n')[0]).context.references,options.references??[]);
  const cli=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,[link.location,...args])).stdout);
  async function check(){
    const file=await cli('context'),current=await read(task,'studio_selection'),info=await read(task,'video_task');
    for(const k of ['taskRevision','scope','access','settings','reviewProfile','references','required','referenceOnly','excluded','mediaBindings','baseRevision']){
      assert.deepEqual(file.context[k],current[k],k);
      assert.deepEqual(current[k],info[k],k);
    }
    assert.equal(file.request,info.brief);
    assert.deepEqual(current.specialist,info.capabilities.specialist);
    return current;
  }
  const before=await check();
  const settings=old?{width:720,height:1280,fps:30,seconds:4}:{width:960,height:540,fps:24,seconds:5};
  await cli('video_begin',JSON.stringify({prompt:'作者提案',settings,required:['gel-1.svg'],references:['gel-2.svg'],reviewProfile:'game-ad'}));
  const during=await check();
  assert.notEqual(before.taskRevision,during.taskRevision);
  assert.equal(during.canvas.width,settings.width);
  assert.deepEqual(during.required,[...options.required??[],'gel-1.svg']);
  assert.deepEqual(during.references,[...options.references??[],'gel-2.svg']);
  assert.ok(during.specialist);
  const source=path.join(root,'public','gel-2.svg');
  fs.copyFileSync(path.join(root,'public','gel-1.svg'),source);
  const refreshed=await read(task,'studio_selection');
  assert.notEqual(refreshed.taskRevision,during.taskRevision);
  const binding=view=>view.mediaBindings.find(item=>item.path==='gel-2.svg');
  assert.notEqual(binding(refreshed).version,binding(during).version);
  await assert.rejects(read(task,'video_begin',{prompt:'无效',required:['missing.svg']}),/清单/);
  assert.equal((await check()).taskRevision,refreshed.taskRevision);
  task.revise('改成课程讲解，不要再做广告');
  const changed=await check();
  assert.equal(changed.specialist,undefined);
  assert.notEqual(changed.taskRevision,during.taskRevision);
  const script=await read(task,'video_run',{language:'javascript',source:
    "return {task:JSON.parse(await vb.readText('project/task.json')),settings:JSON.parse(await vb.readText('project/settings.json'))};"});
  assert.equal(script.code,0,script.stderr);
  assert.equal(script.result.task.taskRevision,changed.taskRevision);
  assert.deepEqual(script.result.task.scope,changed.scope);
  assert.deepEqual(script.result.settings,settings);
  assert.equal(script.result.task.reviewProfile,'general');
  const info=await read(task,'video_task',{section:'instruction'});
  assert.equal(info.prompt,'作者提案');
  assert.equal(info.userPrompt,prompt+'\n改成课程讲解，不要再做广告');
  await task.execute('video_begin',{prompt:'课程',reviewProfile:'general'});
  assert.equal((await check()).reviewProfile,'general');
  if(old)await preview(task);
  else await task.execute('video_write',{path:'scene.json',content:JSON.stringify({objects:[{kind:'text',id:'heading',text:'Intro',size:[180,60]}]})});
  assert.equal((await check()).proposalRevision,task.snapshot().revision);
});
