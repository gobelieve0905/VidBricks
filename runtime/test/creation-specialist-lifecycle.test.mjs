import './offline-environment.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {makeMcpServer} from '../../src/mcp.mjs';
import {createAgentDraft} from '../../src/agent-draft.mjs';
import {adDirection,videoGuide} from '../../src/video-guide.mjs';
import {assistant} from '../assistant.mjs';
import {prepare} from '../host.mjs';
import {installAuthor} from './offline-author.mjs';
import {fixture} from './creation-case.mjs';

const settings={width:640,height:360,fps:30,seconds:3};
const caption={kind:'text',id:'title',text:'History',size:[250,70],pivot:[320,130]};
const voice={kind:'audio',id:'voice',role:'voiceover',path:'hit.wav',volume:58};
const scene=program=>({path:'scene.json',content:JSON.stringify(program)});
const read=async(task,name,args={})=>{
  const reply=await task.execute(name,args);
  assert(!reply.isError,reply.content[0].text);
  return JSON.parse(reply.content[0].text);
};
function project(old=false){
  const root=fs.mkdtempSync(path.join(process.env.VIDBRICKS_HOME,'specialist-'));
  const {id,doc}=fixture(root,old);
  return {root,id,doc};
}
async function open(t,prompt,options={},old=false){
  const task=await createAgentDraft({...project(old),signal:t.signal,prompt,settings,...options});
  t.after(()=>task.close());
  return task;
}

test('已配乐的广告改为博物馆导览，保留原话及旧稿，当前配乐、动效和验收不再引用旧要求',async t=>{
  const prompt='演示玩法，标题飞入，加配乐';
  const task=await open(t,prompt,{reviewProfile:'game-ad'});
  await read(task,'video_begin',{prompt:'作者的推广方案',autoSound:true});
  await read(task,'video_write',scene({objects:[{...caption,keys:[{f:0,x:120},{f:30,x:0}]}]}));
  const old=task.snapshot();
  assert(old.plan.sounds.size>0);
  assert(task.context.specialist);
  const turn='新任务，制作博物馆导览';
  task.revise(turn);
  const info=await read(task,'video_task');
  assert.equal(info.brief,prompt+'\n'+turn);
  assert.equal(info.brief.slice(info.origins.briefStart),turn);
  assert.equal(info.reviewProfile,'general');
  assert.equal(info.capabilities.specialist,undefined);
  assert.equal(task.snapshot().revision,old.revision);
  await assert.rejects(read(task,'video_verify'),/需求已更新/);
  await read(task,'video_patch',{patches:[{id:'title',changes:{text:'Museum'}}]});
  assert.equal(task.snapshot().plan.sounds?.size??0,0);
  assert(old.plan.sounds.size>0);
  await read(task,'video_write',scene({objects:[caption]}));
  const {plan}=task.snapshot();
  assert.equal(plan.config.brief,turn);
  assert.equal(plan.config.autoSound,false);
  assert.equal(plan.sounds?.size??0,0);
  const report=await read(task,'video_verify');
  assert.equal(report.quality,undefined);
  assert.equal(report.validation.requirements.items.some(row=>row.kind==='gameplay'),false);
  assert.equal(task.snapshot().issue,undefined);
});

test('改任务后的增量编译只重置未经编辑的临时补音，保留已调音轨和作者指定的自动混音',async t=>{
  for(const soundtrack of [undefined,'auto']){
    const task=await open(t,'制作推广片，加配乐',{reviewProfile:'game-ad'});
    await read(task,'video_write',scene({soundtrack,objects:[caption,voice]}));
    const {original}=task.snapshot().plan;
    const bed=original.objects.find(row=>row.sound?.kind==='music');
    assert(bed);
    assert(original.objects.some(row=>row.sound?.kind==='sfx'));
    await read(task,'video_patch',{patches:[{id:bed.id,changes:{volume:31}}]});
    const previous=structuredClone(task.snapshot().next);
    task.revise('切换任务，做一份产品展示');
    assert.deepEqual(task.snapshot().next,previous);
    await read(task,'video_patch',{patches:[{id:'title',changes:{text:'Product'}}]});
    const {objects}=task.snapshot().plan.original;
    assert.equal(objects.find(row=>row.id===bed.id).volume,31);
    assert.equal(objects.find(row=>row.id==='voice').volume,voice.volume);
    assert.equal(objects.some(row=>row.sound?.kind==='sfx'),soundtrack==='auto');
  }
});

test('仅切换专项时保留候选、原声、手调和自主混音，当前复核随用户改口更新',async t=>{
  const task=await open(t,'制作访谈片头，标题是“开启游戏广告专项”');
  assert.equal(task.context.reviewProfile,'general');
  await read(task,'video_write',scene({soundtrack:'authored',objects:[caption,voice]}));
  await read(task,'video_patch',{patches:[{id:'voice',changes:{volume:44}}]});
  const before=task.snapshot();
  const previous=structuredClone(before.next);
  assert.equal(before.plan.original.objects.find(n=>n.id==='voice').volume,44);
  await read(task,'video_begin',{reviewProfile:'game-ad'});
  assert.equal((await read(task,'studio_selection')).reviewProfile,'game-ad');
  assert.ok((await read(task,'video_verify',{section:'quality'})).quality);
  task.revise('退出广告专项');
  assert.equal(task.snapshot().checked,false);
  const general=await read(task,'video_begin',{reviewProfile:'game-ad'});
  assert.equal(general.reviewProfile,'general');
  assert.equal(general.specialist,undefined);
  const report=await read(task,'video_verify');
  assert.equal(report.quality,undefined);
  assert(report.validation.audio.peak>0);
  assert.deepEqual(task.snapshot().next,previous);
  assert.equal(task.snapshot().revision,before.revision);
  assert.equal(task.snapshot().issue,undefined);
  task.revise('启用游戏广告专项');
  assert((await read(task,'video_task')).capabilities.specialist);
  await read(task,'video_patch',{patches:[{id:'title',changes:{pivot:[240,123]}}]});
  const {plan}=task.snapshot();
  assert.equal(plan.config.casualAd,true);
  assert.equal(plan.config.autoSound,false);
  assert.equal(plan.original.objects.find(n=>n.id==='voice').volume,44);
});

test('中途切换任务不撤销选区、只读和独立设置，引用与局改不切换任务',async t=>{
  const task=await open(t,'先别改，启用游戏广告专项',{scope:{kind:'selection',ids:['launch']},autoSound:false},true);
  for(const message of ['把标题改为「新任务，停止广告」','不要退出广告专项','换成新的配色','Switch to general?',
    '另做一个片尾','新任务.mp4','关闭游戏广告专项.wav']){
    task.revise(message);
    assert.equal(task.context.reviewProfile,'game-ad');
    assert.equal(task.context.origins.briefStart,0);
  }
  task.revise('New task: cut a hardware walkthrough. Add music.');
  assert.equal(task.context.reviewProfile,'general');
  assert.equal(task.context.access,'consult');
  assert.equal(task.context.autoSound,false);
  const preview=()=>task.execute('studio_preview',{revision:task.context.revision,operations:[{id:'launch',op:'position',value:[63,41]}]});
  await assert.rejects(preview(),/咨询/);
  task.revise('可以直接改');
  await preview();
  const before=task.snapshot();
  assert.deepEqual(before.next.values.positions.launch,[63,41]);
  await read(task,'video_begin',{reviewProfile:'game-ad'});
  await read(task,'video_begin',{reviewProfile:'general'});
  assert.deepEqual(task.snapshot().next,before.next);
  assert.deepEqual(task.context.scope.ids,['launch']);
  await assert.rejects(read(task,'video_begin',{reviewProfile:'game-ad',prompt:'不同任务',settings}),/提案/);
});

test('工程 MCP 在同一个动作演示候选上切换专项，保留静音、动作轨道和磁盘工程',async t=>{
  const {root}=project(),file=path.join(root,'vidbricks-project.json');
  const saved=fs.readFileSync(file);
  const server=makeMcpServer(root),client=new Client({name:'specialist-test',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  t.after(async()=>{await client.close();await server.close();});
  await Promise.all([server.connect(a),client.connect(b)]);
  const call=(name,args)=>read({execute:(name,args)=>client.callTool({name,arguments:args})},name,args);
  const prompt='比较两段弹跳动作，全程静音';
  await call('video_begin',{prompt,settings,reviewProfile:'game-ad'});
  await call('video_write',scene({objects:[{id:'ball',kind:'ellipse',size:[60,60],pivot:[200,180],
    keys:[{f:0,y:0},{f:35,y:100},{f:75,y:12}]}]}));
  const before=await call('video_task');
  assert(before.capabilities.specialist);
  assert((await call('video_verify',{section:'quality'})).quality);
  await call('video_begin',{reviewProfile:'general'});
  const after=await call('video_task');
  assert.equal(after.reviewProfile,'general');
  assert.equal(after.capabilities.specialist,undefined);
  assert.equal(before.proposalRevision,after.proposalRevision);
  const report=await call('video_verify');
  assert.equal(report.quality,undefined);
  const staged=await call('video_read',{path:'scene.json'});
  assert.deepEqual(staged.objects.map(n=>n.id),['ball']);
  assert.equal(staged.objects[0].keys.length,3);
  assert.deepEqual(fs.readFileSync(file),saved);
});

test('离线原生协议保留工程上下文、专项状态、改题材原话和最新上下文，不自动注入默认 Skill',async()=>{
  const direction=adDirection('',{active:true});
  const turn='  切换任务，制作木工课程\n\t请保留现场教学环节  \n';
  for(const [prompt,reviewProfile,enabled] of [
    ['启用游戏广告专项，制作游戏广告',undefined,true],
    ['关闭游戏广告专项，制作科技讲座','game-ad',false],
    ['制作一条休闲游戏广告创意',undefined,false]
  ]){
    const {root,doc,id}=project();
    const session=crypto.randomUUID(),executable=path.join(process.env.VIDBRICKS_HOME,session+'.mjs');
    installAuthor(executable,async ({call,prompt,send,receive})=>{
      const wire=JSON.parse(prompt.split('【VidBricks 用户选择与批注上下文】\n')[1].trim().split('\n')[0]).context;
      const skill=(await call('video_guide',{document:'skill'})).content[0].text;
      assert(!prompt.includes(skill));
      assert(prompt.includes('【VidBricks 工程资源视图】'));
      const info=async()=>JSON.parse((await call('video_task')).content[0].text);
      const first=await info();
      assert.equal(wire.taskRevision,first.taskRevision);
      assert.equal(wire.specialist,first.capabilities.specialist);
      if(wire.specialist){
        const input=await receive();
        assert.equal(input.type,'steer');
        send({type:'response',id:input.id,success:true,data:{}});
        const fresh=await info();
        const selection=JSON.parse((await call('studio_selection')).content[0].text);
        assert.notEqual(first.taskRevision,fresh.taskRevision);
        assert.equal(fresh.taskRevision,selection.taskRevision);
        assert.equal(selection.reviewProfile,'general');
        assert(!selection.specialist&&!fresh.capabilities.specialist);
        assert.equal(fresh.brief,first.brief+'\n'+input.message);
        assert.equal(fresh.brief.slice(fresh.origins.briefStart),input.message);
      }
      return JSON.stringify({profile:wire.reviewProfile,skill:prompt.includes(skill)?skill:undefined,specialist:wire.specialist});
    });
    const body={action:'consult',agent:'pi',model:'mock/author',session,doc,id,prompt,reviewProfile};
    let sent;
    const ctx={directory:root,executable,state:await prepare({directory:root,id}),signal:AbortSignal.timeout(30000),
      report:event=>{
        if(enabled&&event.phase==='interactive'&&event.task&&!sent)
          sent=assistant(ctx,{action:'steer',id,session,task:event.task,message:turn});
      }};
    const result=await assistant(ctx,body);
    const message=JSON.parse(result.answer);
    assert.equal(message.skill,undefined);
    assert.equal(message.profile,enabled?'game-ad':'general');
    assert.equal(message.specialist,enabled?direction:undefined);
    if(enabled){
      assert((await sent).accepted);
      assert.equal(result.updatedBrief,prompt+'\n'+turn);
    }
  }
});

test('创意版本入口以当前明确指令决定专项，关闭后仍可局改母版',async t=>{
  const {root,doc,id}=project(true);
  const state=await prepare({directory:root,id});
  const intro=adDirection('',{local:true,active:true});
  for(const [prompt,reviewProfile,enabled] of [
    ['调整位置，保留构图','game-ad',true],
    ['调整位置，保留构图','general',false],
    ['启用游戏广告专项，调整位置',undefined,true],
    ['关闭游戏广告专项，调整位置','game-ad',false],
    ['不要启用游戏广告专项，调整位置','game-ad',false],
    ['新任务，调整位置','game-ad',false]
  ]){
    const invoke=async({prompt:wire})=>{
      assert.equal(wire.includes(intro),enabled);
      assert(wire.includes(prompt));
      return JSON.stringify({variants:[{name:'位移',operations:[{op:'position',id:'launch',value:[32,15]}]}]});
    };
    const result=await assistant({directory:root,state,invoke,signal:t.signal},
      {action:'variants',id,doc,scope:{kind:'selection',ids:['launch']},count:1,prompt,reviewProfile});
    assert.equal(result.choices.length,1);
    assert.deepEqual(doc.values.positions,{});
  }
});
