import test from 'node:test';
import assert from 'node:assert/strict';
import {agentOptions} from '../src/agents.mjs';
import {createAgentProfile} from '../src/agent-profile.mjs';
import {referencePacket,referencePrompt} from '../src/agent-reference.mjs';
import {createWithAgent} from '../src/agent-task.mjs';

const context={directory:'/tmp/vidbricks-free-creation',signal:new AbortController().signal,
  executable:process.execPath,agent:'test-agent',permissionProfile:'creative'};

function packet(entry){
  const request='生成一段赛博朋克城市代码视频，优先保证视觉表达';
  const packet=referencePacket({request,catalog:{context:{}},skill:'# VidBricks Skill\n工程约束',freeCreation:true});
  const effective=referencePrompt({...packet,profile:undefined});
  const profile=createAgentProfile({request,effectivePrompt:effective,context:{},catalog:{context:{}},skill:'',entry,mode:'free-creation'});
  return {prompt:referencePrompt({...packet,profile}),basePrompt:effective,profile};
}

test('自由创作请求通过统一 Agent 选项传递到内外入口',()=>{
  const free=agentOptions(context,{freeCreation:true});
  assert.equal(free.freeCreation,true);
  const ordinary=agentOptions(context,{});
  assert.equal(ordinary.freeCreation,undefined);
});

test('自由创作模式不加载 VidBricks Skill 或工程资源视图',()=>{
  const {prompt,profile}=packet({id:'internal-codex',protocol:'codex'});
  assert.match(prompt,/【自由创作模式】/);
  assert.doesNotMatch(prompt,/【VidBricks 默认 Skill】/);
  assert.doesNotMatch(prompt,/【VidBricks 工程资源视图】/);
  assert.doesNotMatch(prompt,/VidBricks Skill/);
  assert.equal(profile.mode,'free-creation');
  assert.equal(profile.skill.bytes,0);
});

test('自由创作模式在内外 Agent 之间保持同一提示和 Skill 状态',()=>{
  const internal=packet({id:'internal-codex',protocol:'codex'});
  const external=packet({id:'external',protocol:'external'});
  assert.equal(internal.basePrompt,external.basePrompt);
  assert.equal(internal.profile.mode,external.profile.mode);
  assert.equal(internal.profile.skill.hash,external.profile.skill.hash);
  assert.equal(internal.profile.skill.bytes,external.profile.skill.bytes);
});

test('拆解请求未给范围时在启动 Agent 前返回同一份选择问题',async()=>{
  const result=await createWithAgent({cwd:'/tmp',prompt:'请把这个代码视频拆解成 VidBricks 工程',agent:'external'});
  assert.equal(result.decompositionIntake.needsQuestion,true);
  assert.equal(result.decompositionIntake.questions.length,2);
  assert.match(result.answer,/拆解程度/);
  assert.match(result.answer,/L3/);
  assert.match(result.answer,/代码源和视频都保留/);
});
