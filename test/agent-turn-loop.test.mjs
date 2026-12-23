import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from '../runtime/test/creation-case.mjs';
import {createWithAgent} from '../src/agent-task.mjs';
import {normalizeTurnLoop,nextTurn} from '../src/agent-turn-loop.mjs';
import {observationLoop} from '../runtime/agent-turn.mjs';

test('Agent 多轮策略在同一任务通道中观察后继续修订',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-loop-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {doc,id}=fixture(root,false),prompts=[],fullPrompts=[],turns=[];
  const result=await createWithAgent({agent:'external',cwd:root,prompt:'第一轮',turnLoop:{maxTurns:3,
    observe({turn}){turns.push(turn);return turn===1?{prompt:'第二轮'}:{done:true};}},
    handoff:async message=>{fullPrompts.push(message);prompts.push(message.split('\n',1)[0]);return {answer:'已观察'};}},
    {id,doc,frame:0});
  assert.deepEqual(prompts,['第一轮','第二轮']);
  assert.match(fullPrompts[1],/【VidBricks 默认 Skill】/);
  assert.match(fullPrompts[1],/【VidBricks 工程资源视图】/);
  assert.deepEqual(turns,[1,2]);
  assert.equal(result.turns,2);
  assert.deepEqual(result.turnLoop,{schema:'vidbricks.agent-turn-loop.v1',maxTurns:3});
});

test('多轮策略在完成、次数上限和取消条件下停止',async()=>{
  assert.equal(normalizeTurnLoop(undefined),undefined);
  assert.throws(()=>normalizeTurnLoop({maxTurns:0}),/次数/);
  assert.equal(normalizeTurnLoop({maxTurns:13}).maxTurns,13);
  assert.equal(observationLoop(13).maxTurns,13);
  assert.throws(()=>normalizeTurnLoop({maxTurns:Infinity}),/次数/);
  const policy=normalizeTurnLoop({maxTurns:2});
  assert.equal(await nextTurn({policy,turn:2}),undefined);
  assert.equal(await nextTurn({policy,turn:1,snapshot:{checked:true}}),undefined);
  assert.equal(await nextTurn({policy,turn:1,observe:undefined}),undefined);
  const loop=observationLoop(3);
  assert.deepEqual(loop.observe({turn:1,snapshot:{checked:true}}),{done:true});
  assert.match(loop.observe({turn:1,snapshot:{next:{}}}).prompt,/第 2 轮/);
  assert.throws(()=>observationLoop(0),/次数/);
});
