import {starterFixture} from './starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {assertAgentProfile,createAgentProfile,stableJson} from '../src/agent-profile.mjs';
import {referencePacket,referencePrompt} from '../src/agent-draft.mjs';
import {runAgent} from '../src/agents.mjs';

test('Agent 能力档案稳定记录 Skill、Prompt、上下文和工具目录指纹',()=>{
  const input={request:'制作代码视频',effectivePrompt:'制作代码视频\nSkill',context:{projectId:'p',frame:12},
    catalog:{video_read:{description:'Read',inputSchema:{type:'object'}}},skill:'# Skill\n',
    entry:{id:'local-codex',protocol:'codex'},model:'offline',thinking:'high',workspace:{projectRoot:'/tmp/p'}};
  const first=createAgentProfile(input),second=createAgentProfile({...input,catalog:{video_read:input.catalog.video_read}});
  assert.deepEqual(first,second);
  assert.match(first.skill.hash,/^[a-f0-9]{64}$/);
  assert.match(first.contextHash,/^[a-f0-9]{64}$/);
  assert.match(first.toolCatalogHash,/^[a-f0-9]{64}$/);
  assert.doesNotThrow(()=>assertAgentProfile(first));
  assert.notEqual(stableJson({a:1,b:2}),stableJson({a:2,b:1}));
});

test('reference prompt carries the same profile diagnostics to external and native entries',()=>{
  const profile=createAgentProfile({request:'读取项目',effectivePrompt:'读取项目',context:{projectId:'p'},
    catalog:{project_read:{description:'Read',inputSchema:{type:'object'}}},skill:'skill',entry:{id:'acp',protocol:'acp'}});
  const prompt=referencePrompt(referencePacket({request:'读取项目',context:{projectId:'p'},catalog:{project_read:{}},skill:'skill',profile}));
  assert.match(prompt,/【VidBricks 能力档案】/);
  assert.match(prompt,new RegExp(profile.skill.hash));
  assert.match(prompt,new RegExp(profile.toolCatalogHash));
});

test('同一请求在外置与内置入口共享 Skill、上下文和工具目录指纹',()=>{
  const base={request:'读取项目',effectivePrompt:'读取项目',context:{projectId:'p',frame:12},
    catalog:{project_read:{description:'Read',inputSchema:{type:'object'}}},skill:'skill'};
  const external=createAgentProfile({...base,entry:{id:'external',protocol:'external'}});
  const native=createAgentProfile({...base,entry:{id:'codex',protocol:'codex'}});
  assert.equal(external.skill.bundleHash,native.skill.bundleHash);
  assert.equal(external.contextHash,native.contextHash);
  assert.equal(external.toolCatalogHash,native.toolCatalogHash);
  assert.notEqual(external.agent,native.agent);
  assert.notEqual(external.protocol,native.protocol);
});

test('Codex 新会话接收 canonical Skill developerInstructions',async t=>{
  const root=starterFixture(t),temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-profile-codex-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const log=path.join(temp,'requests.jsonl'),fixture=path.resolve('test/native-client-fixture.mjs');
  const entry={id:'profile-codex',name:'Profile Codex',protocol:'codex',identity:'profile-codex',
    command:process.execPath,prefix:[fixture,'codex',log],nativePath:[]};
  await runAgent({cwd:root,composition:'LayeredScene',chat:randomUUID(),prompt:'profile',
    developerInstructions:'# VidBricks Skill',signal:AbortSignal.timeout(10000)},entry);
  const rows=fs.readFileSync(log,'utf8').trim().split('\n').map(row=>JSON.parse(row));
  const start=rows.find(row=>row.method==='thread/start');
  assert.equal(start.params.developerInstructions,'# VidBricks Skill');
});

test('本地客户端实收请求只在同会话同权限同工具时省去重复档案',async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-profile-resume-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const log=path.join(temp,'requests.jsonl'),fixture=path.resolve('test/native-client-fixture.mjs');
  const entry={id:'profile-codex',name:'Profile Codex',protocol:'codex',identity:'profile-codex',
    command:process.execPath,prefix:[fixture,'codex',log,'--capture-only'],nativePath:[]};
  const chat=randomUUID(),skill='创作与精修';
  const send=async(frame,permissionProfile,catalog)=>{
    const context={frame,permissionProfile,required:['logo.svg']};
    const request='保留商标 '+frame;
    const profile=createAgentProfile({request,context,catalog,entry,skill,permissionProfile});
    const packet=referencePacket({request,context,catalog,profile});
    await runAgent({cwd:temp,composition:'LayeredScene',chat,agentProfile:profile,
      prompt:referencePrompt({...packet,skill}),promptWithoutSkill:referencePrompt(packet),
      resumePrompt:referencePrompt(packet,{resume:true}),developerInstructions:skill,
      signal:AbortSignal.timeout(15000)},entry);
    const rows=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
    const text=rows.filter(r=>r.method==='turn/start').at(-1).params.input.find(r=>r.type==='text').text;
    assert(text.includes(request)&&text.includes('logo.svg')&&text.includes(permissionProfile));
    return text;
  };
  const tools={studio_selection:{}};
  assert.match(await send(1,'controlled-authoring',tools),/能力档案/);
  assert.doesNotMatch(await send(2,'controlled-authoring',tools),/能力档案/);
  assert.match(await send(3,'consult',tools),/能力档案/);
  assert.match(await send(4,'consult',{...tools,video_pick:{}}),/能力档案/);
});
