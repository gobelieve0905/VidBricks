import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAgentHost,capabilityFingerprint,capabilitySmokeTest,assertRunSpec} from '../src/agent-host.mjs';
import {callAgentHostBridge} from '../src/agent-host.mjs';
import {runAgent} from '../src/agents.mjs';

test('内部和外部 Agent 共用完整工作区、App Bridge 和版本快照',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-host-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'src'),{recursive:true});
  fs.writeFileSync(path.join(root,'scene.json'),'{}');
  fs.writeFileSync(path.join(root,'src','art.tsx'),'export const Art = 1;');
  const selection={projectId:'p',compositionId:'main',targets:[{kind:'layer',id:'scene:title'}],annotations:[{target:'scene:title',text:'更轻一点'}]};
  const host=createAgentHost({root,selection});
  const smoke=await capabilitySmokeTest(host);
  assert.equal(smoke.passed,true);
  assert.equal(smoke.checks.sharedWorkspaceRead,true);
  assert.equal(smoke.checks.sharedWorkspaceWrite,true);
  assert.equal(smoke.checks.sharedAppBridge,true);
  assert.equal(smoke.checks.sharedCapabilities,true);
  assert.equal(smoke.checks.terminalExecution,true);
  assert.equal(smoke.checks.codeExecution,true);
  assert.equal(smoke.checks.invalidBridgeRejected,true);
  assert.match(smoke.capabilityFingerprint,/^[a-f0-9]{64}$/);
  assert.equal(capabilityFingerprint(host.attach('internal').capabilities()),smoke.capabilityFingerprint);
  assert.equal(smoke.checks.restored,true);
  assert.equal(host.workspace.readFile('src/art.tsx'),'export const Art = 1;');
  await host.close();
});

test('RunSpec 同时携带 Skill、环境、权限并通过统一校验',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-host-runspec-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const host=createAgentHost({root});
  const runtime=await host.attach('internal').prepareRuntime({model:'local',thinking:'high'});
  assertRunSpec(runtime.runSpec);
  assert.equal(runtime.runSpec.model,'local');
  assert.equal(runtime.runSpec.thinking,'high');
  assert.equal(runtime.runSpec.permissions.workspaceWrite,true);
  assert.equal(runtime.runSpec.environment.secretValuesOmitted,true);
  assert(runtime.runSpec.environment.injectedKeys.includes('VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN'));
  await runtime.close();
  await host.close();
});

test('外部交接收到同一个 RunSpec，工作区修改自动登记候选版本',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-host-external-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'scene.json'),'old');
  let target;
  const result=await runAgent({cwd:root,agent:'external',prompt:'修改场景',handoff:async(_message,_images,_signal,_ticket,received)=>{
    target=received;
    assert.equal(received.runSpec.surface,'external');
    assertRunSpec(received.runSpec);
    assert.equal(received.transport.schema,'vidbricks.agent-transport.v1');
    assert.equal(received.transport.launchable,false);
    const state=await callAgentHostBridge(received.runSpec,'workspace.describe');
    assert.equal(state.root,fs.realpathSync(root));
    fs.writeFileSync(path.join(root,'scene.json'),'new');
    return {answer:'完成'};
  }});
  assert(target?.runSpec?.appBridge);
  assert.equal(result.answer,'完成');
  assert(result.projectVersion?.id);
  assert.match(result.projectVersion.parent,/^[a-f0-9-]{36}$/);
  const record=JSON.parse(fs.readFileSync(path.join(root,'.vidbricks','agent-host','versions',result.projectVersion.id,'record.json'),'utf8'));
  assert.equal(record.agent.surface,'external');
  assert.equal(fs.readFileSync(path.join(root,'scene.json'),'utf8'),'new');
});

test('Agent Host 新版本可以应用，旧版本仍可恢复',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-host-version-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'scene.json'),'old');
  const host=createAgentHost({root});
  const base=host.baseVersion.id;
  host.attach('internal').workspace.writeFile('scene.json','new');
  const next=host.attach('external').createVersion({label:'外部 Agent 修改'});
  host.restoreVersion(base);
  assert.equal(fs.readFileSync(path.join(root,'scene.json'),'utf8'),'old');
  host.applyVersion(next.id);
  assert.equal(fs.readFileSync(path.join(root,'scene.json'),'utf8'),'new');
  await host.close();
});

test('Agent Host 阻止越界和内部存储目录写入',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-host-path-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const host=createAgentHost({root});
  const agent=host.attach('internal');
  assert.throws(()=>agent.workspace.readFile('../outside.txt'),/路径越界/);
  assert.throws(()=>agent.workspace.writeFile('.vidbricks/agent-host/evil.txt','x'),/内部目录/);
  await host.close();
});
