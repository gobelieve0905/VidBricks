import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAgentHost} from '../src/agent-host.mjs';
import {describeAgentTransport,launchAgentTransport,prepareAgentTransport} from '../src/agent-transport.mjs';

function close(child){
  const stdout=[],stderr=[];
  child.stdout.on('data',chunk=>stdout.push(chunk));
  child.stderr.on('data',chunk=>stderr.push(chunk));
  return new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code,signal,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8')}));
  });
}

test('外部 Transport Adapter 从 RunSpec 注入 cwd、环境和 App Bridge',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-transport-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const host=createAgentHost({root,selection:{targets:['title']}});
  const entry={id:'transport-fixture',protocol:'exec',identity:'transport-fixture',command:process.execPath,prefix:[],nativePath:[]};
  const runtime=await host.prepareRuntime({entry,surface:'external'});
  const source="const fs=(await import('node:fs')).default;const r=await fetch(process.env.VIDBRICKS_AGENT_HOST_BRIDGE_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({sessionId:process.env.VIDBRICKS_AGENT_HOST_SESSION,runId:process.env.VIDBRICKS_AGENT_HOST_RUN_ID,method:'selection.get',args:{}})});const b=await r.json();fs.writeFileSync('transport-result.json',JSON.stringify({cwd:process.cwd(),workspace:process.env.VIDBRICKS_AGENT_HOST_WORKSPACE,selection:b.result}));";
  const descriptor=prepareAgentTransport({runSpec:runtime.runSpec,entry,args:['--input-type=module','-e',source]});
  assert.equal(descriptor.cwd,fs.realpathSync(root));
  assert.equal(descriptor.env.VIDBRICKS_AGENT_HOST_WORKSPACE,fs.realpathSync(root));
  assert(descriptor.envKeys.includes('VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN'));
  const transport=describeAgentTransport({runSpec:runtime.runSpec});
  assert.equal(transport.launchable,true);
  const result=await close(launchAgentTransport({runSpec:runtime.runSpec,entry,args:['--input-type=module','-e',source]}).child);
  assert.equal(result.code,0,result.stderr);
  const saved=JSON.parse(fs.readFileSync(path.join(root,'transport-result.json'),'utf8'));
  assert.equal(saved.cwd,fs.realpathSync(root));
  assert.deepEqual(saved.selection,{targets:['title']});
  await runtime.close();
  await host.close();
});

test('外部 Transport Adapter 拒绝工作区外 cwd',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-transport-path-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const host=createAgentHost({root});
  const entry={id:'transport-fixture',protocol:'exec',identity:'transport-fixture',command:process.execPath,prefix:[],nativePath:[]};
  const runtime=await host.prepareRuntime({entry,surface:'external'});
  const invalid={...runtime.runSpec,hostCwd:path.dirname(root)};
  assert.throws(()=>prepareAgentTransport({runSpec:invalid,entry}),/工作目录不在工作区/);
  await runtime.close();
  await host.close();
});
