import {starterFixture} from './starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {runAgent} from '../src/agents.mjs';
import {capabilityProfile,capabilityFingerprint,assertCapabilityRequirements} from '../src/agent-capabilities.mjs';

test('能力档案保留未知值并生成稳定指纹',()=>{
  const profile=capabilityProfile({entry:{id:'acp',protocol:'acp',identity:'one'},ctx:{cwd:'/tmp/project'},details:{imageInput:null}});
  assert.equal(profile.imageInput,null);
  assert.equal(profile.cwdVerified,null);
  assert.match(capabilityFingerprint(profile),/^[a-f0-9]{64}$/);
  assert.equal(capabilityFingerprint(profile),capabilityFingerprint({...profile}));
  assert.doesNotThrow(()=>assertCapabilityRequirements(profile,{projectCwd:true}));
  assert.throws(()=>assertCapabilityRequirements(profile,{imageInput:true}),/图片输入/);
  assert.doesNotThrow(()=>assertCapabilityRequirements({...profile,imageInput:true},{imageInput:true}));
});

test('能力握手可绑定代码视频管线指纹并拒绝漂移',()=>{
  const fingerprint='a'.repeat(64);
  const profile=capabilityProfile({
    entry:{id:'pipeline-agent',protocol:'acp',identity:'pipeline-agent'},
    ctx:{cwd:'/tmp/project'},
    details:{codeVideoPipelineFingerprint:fingerprint}
  });
  assert.equal(profile.codeVideoPipelineFingerprint,fingerprint);
  assert.doesNotThrow(()=>assertCapabilityRequirements(profile,{codeVideoPipelineFingerprint:fingerprint}));
  assert.throws(()=>assertCapabilityRequirements(profile,{codeVideoPipelineFingerprint:'b'.repeat(64)}),/代码视频管线指纹/);
});

test('能力握手区分原生 MCP 注入和任务通道桥接',()=>{
  const configured=capabilityProfile({entry:{id:'codex',protocol:'codex'},ctx:{cwd:'/tmp/project'},
    details:{mcp:true,mcpInjection:'configured'}});
  assert.doesNotThrow(()=>assertCapabilityRequirements(configured,{mcp:true,mcpInjection:'configured'}));
  const bridge=capabilityProfile({entry:{id:'acp',protocol:'acp'},ctx:{cwd:'/tmp/project'},
    details:{mcp:false,mcpInjection:'bridge-only'}});
  assert.throws(()=>assertCapabilityRequirements(bridge,{mcp:true}),/VidBricks MCP/);
  assert.doesNotThrow(()=>assertCapabilityRequirements(bridge,{mcpInjection:'bridge-only'}));
});

test('runAgent 在 ACP 握手后返回能力档案并拒绝未确认的必需能力',async t=>{
  const root=starterFixture(t);
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-capability-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const fixture=path.resolve('test/native-client-fixture.mjs'),log=path.join(temp,'requests.jsonl');
  const entry={id:'offline-acp',name:'Offline ACP',protocol:'acp',identity:'offline-acp',
    command:process.execPath,prefix:[fixture,'acp',log],nativePath:[]};
  const events=[];
  const base={cwd:root,composition:'LayeredScene',chat:randomUUID(),prompt:'能力握手',
    signal:AbortSignal.timeout(15000),report:event=>events.push(event)};
  const result=await runAgent(base,entry);
  assert.equal(result.answer,'本地响应');
  assert.equal(result.capability.schema,'vidbricks.agent-capabilities.v1');
  assert.equal(result.capability.agentId,'offline-acp');
  assert.equal(result.capability.projectCwd,fs.realpathSync(root));
  assert.equal(result.capability.cwdVerified,null);
  assert.equal(result.capability.agentHost.workspaceRead,true);
  assert.equal(result.capability.agentHost.codeExecution,true);
  assert.match(result.capability.runSpecFingerprint,/^[a-f0-9]{64}$/);
  assert.match(result.capabilityFingerprint,/^[a-f0-9]{64}$/);
  assert(events.some(event=>event.phase==='capabilityHandshake'&&event.status==='verified'));
  await assert.rejects(runAgent({...base,chat:randomUUID(),capabilityRequirements:{imageInput:true}},entry),/图片输入/);
});
