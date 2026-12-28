import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePacket,referencePrompt} from '../src/agent-reference.mjs';
import {createAgentProfile} from '../src/agent-profile.mjs';
import {agentOptions} from '../src/agents.mjs';

test('自由创作提示不注入 VidBricks Skill 和工程资源约束',()=>{
  const prompt=referencePrompt(referencePacket({
    request:'请自由创作一张赛博朋克城市海报',
    context:{permissionProfile:'controlled-authoring'},
    catalog:{video_write:{description:'write'}},
    skill:'# VidBricks Skill\n要求使用 scene.json',
    freeCreation:true
  }));
  assert.match(prompt,/【自由创作模式】/);
  assert.doesNotMatch(prompt,/【VidBricks 默认 Skill】/);
  assert.doesNotMatch(prompt,/要求使用 scene\.json/);
  assert.doesNotMatch(prompt,/【VidBricks 工程资源视图】/);
  assert.match(prompt,/赛博朋克城市海报/);
});

test('自由创作能力档案标记独立模式',()=>{
  const profile=createAgentProfile({request:'生成图片',effectivePrompt:'生成图片',mode:'free-creation',skill:'',entry:{id:'codex',protocol:'codex'}});
  assert.equal(profile.mode,'free-creation');
  assert.equal(profile.skill.bytes,0);
  assert.equal(profile.skill.source,'none');
});

test('内外 Agent 共用 freeCreation 选项',()=>{
  const ctx={directory:'/tmp',agent:'external',signal:new AbortController().signal};
  assert.equal(agentOptions(ctx,{freeCreation:true}).freeCreation,true);
  assert.equal(agentOptions(ctx,{}).freeCreation,undefined);
});
