import {ask,parseAnswer,assistant,history,remember} from '../assistant.mjs';
import {activeChats,creationFile,creationLocks} from '../trial.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

import test from 'node:test';
import assert from 'node:assert/strict';

test('parse one object with prose, a fence, or trailing commas without changing quoted data',()=>{
  const value={shots:[{title:'},] " {\\'}]},json=JSON.stringify(value);
  for(const text of [json,'方案如下。'+json+'。','```json\n'+json+'\n```',json.slice(0,-3)+',},],}'])
    assert.deepEqual(parseAnswer(text),value);
});

test('reject ambiguous, broken or partial proposals',()=>{
  for(const [text,reason] of [['{} {}',/多个/],['[{}]',/对象/],['null',/对象/],['hello',/缺少/],
    ['{"shots": [',/不完整/],['{"shots": bad}',/语法/]])assert.throws(()=>parseAnswer(text),reason);
});

test('invalid replies surface once without a corrective turn or raw output in progress',async()=>{
  const events=[],prompts=[];
  const ctx={signal:new AbortController().signal,report:e=>events.push(e),
    invoke:async({prompt})=>{prompts.push(prompt);return '{"private-text":[';}};
  await assert.rejects(ask(ctx,'plan',{}),/不完整/);
  assert.equal(prompts.length,1);
  assert.doesNotMatch(prompts[0],/上次方案未通过校验/);
  assert(!JSON.stringify(events).includes('private-text'));
  assert.deepEqual(events.map(e=>e.phase),['preparing','validate']);
});

test('session changes stay in the current composition and protect active work',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chat-actions-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const id='A',session=randomUUID(),ctx={directory},file=creationFile(directory,id,session);
  const call=(action,props={})=>assistant(ctx,{action,id,session,...props});
  const turn={composition:id,session,prompt:'Hello'};
  for(const composition of ['A','B']){
    remember(directory,{...turn,composition});
    fs.writeFileSync(creationFile(directory,composition,session),'{}');
  }
  await assert.rejects(call('renameSession',{title:'  '}),/标题/);
  await call('renameSession',{title:' Summer '});
  remember(directory,{...turn,prompt:'Update'});
  assert.deepEqual(history(directory).map(t=>t.sessionTitle),['Summer',undefined,'Summer']);
  creationLocks.add(file);
  try{await assert.rejects(call('deleteSession'),/任务/);}finally{creationLocks.delete(file);}
  const task={send:()=>assert.fail('wrong task'),token:'current'};
  activeChats.set(file,task);
  try{
    await assert.rejects(call('steer',{task:'old',message:'stale'}),/模型|任务/);
    await assert.rejects(call('deleteSession'),/任务/);
  }finally{activeChats.delete(file);}
  assert.equal((await call('deleteSession')).checkpointBytes,2);
  assert(!fs.existsSync(file));
  assert(fs.existsSync(creationFile(directory,'B',session)));
  assert.deepEqual(history(directory).map(t=>t.composition),['B']);
});

test('新会话读取不到历史消息，同名会话在不同合成间隔离',async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'vb-chat-isolation-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const first=randomUUID(),second=randomUUID();
  for(const composition of ['A','B'])remember(folder,{composition,session:first,prompt:composition,result:'saved'});
  const load=session=>assistant({directory:folder,signal:AbortSignal.timeout(3000)},{action:'history',id:'A',session});
  assert.deepEqual((await load(second)).turns,[]);
  assert.deepEqual((await load(first)).turns.map(t=>t.prompt),['A']);
});

test('原生错误保留失败状态和错误文本，用户主动停止仍显示已停止',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chat-status-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const id='A',session=randomUUID();
  await assert.rejects(assistant({directory,signal:new AbortController().signal,
    dispatch:async()=>{throw Error('Request timed out: provider unavailable');}},
    {action:'plan',id,session,prompt:'继续检查'}),/provider unavailable/);
  assert.deepEqual(history(directory).map(t=>[t.status,t.result]),[['failed','Request timed out: provider unavailable']]);

  const stopped= new AbortController(),second=randomUUID();
  await assert.rejects(assistant({directory,signal:stopped.signal,
    dispatch:async()=>{stopped.abort(Error('已停止任务'));throw Error('已停止');}},
    {action:'plan',id,session:second,prompt:'停止任务'}),/已停止/);
  assert.equal(history(directory).at(-1).status,'paused');
  assert.equal(history(directory).at(-1).result,'已停止任务');
});
