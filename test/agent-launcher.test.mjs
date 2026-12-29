import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {after,test} from 'node:test';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb portable launcher-'));
const taskRoot=fs.mkdtempSync(path.join(os.tmpdir(),'vb portable launcher-task-'));
const fixture=fileURLToPath(new URL('./native-client-fixture.mjs',import.meta.url));
const bridgeModule=new URL('../src/agent-bridge-client.mjs',import.meta.url).href;
fs.copyFileSync(fixture,path.join(root,'agent-fixture.mjs'));
fs.cpSync(fileURLToPath(new URL('../starter/',import.meta.url)),taskRoot,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
fs.copyFileSync(fixture,path.join(taskRoot,'agent-fixture.mjs'));
fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify({runtimeVersion:1,compositions:[]},null,2));
const {agentCatalog,setProjectExternalLauncher,readProjectExternalLauncher,projectLauncherProfile}=await import('../src/agent-catalog.mjs');
const {runAgent,agentAction}=await import('../src/agents.mjs');
const {assistant}=await import('../runtime/assistant.mjs');
const {createWithAgent}=await import('../src/agent-task.mjs');
const {readJson}=await import('../src/files.mjs');
const {readRefinement}=await import('../src/refine-store.mjs');

after(()=>{fs.rmSync(root,{recursive:true,force:true});fs.rmSync(taskRoot,{recursive:true,force:true});});

test('工程 launcher 只保存可迁移描述，并在本机解析后启动完整 Runtime',async()=>{
  await agentAction({directory:root},{action:'configureExternalLauncher',launcher:{protocol:'acp',command:'node',args:['agent-fixture.mjs','acp','launcher-requests.jsonl']}});
  const saved=JSON.parse(fs.readFileSync(path.join(root,'vidbricks-agent.json'),'utf8'));
  assert.deepEqual(saved,{schema:'vidbricks.agent-launcher.v1',launcher:{protocol:'acp',command:'node',args:['agent-fixture.mjs','acp','launcher-requests.jsonl']}});
  assert.deepEqual(readProjectExternalLauncher(root),saved.launcher);
  const catalog=agentCatalog({cwd:root,settings:{links:[]}});
  const row=catalog.agents.find(item=>item.id==='external');
  assert.equal(row.protocol,'external');
  assert.equal(row.launcher.portable,true);
  assert.equal(catalog.resolve('external').launcherProtocol,'acp');
  const result=await runAgent({cwd:root,agent:'external',prompt:'便携 launcher',signal:AbortSignal.timeout(30000)});
  assert.equal(result.answer,'本地响应');
  assert.equal(result.agent,'external');
  assert.equal(result.capability.protocol,'acp');
  assert.equal(result.capability.cwdVerified,null);
  const request=JSON.parse(fs.readFileSync(path.join(root,'launcher-requests.jsonl'),'utf8').split('\n')[0]);
  assert.equal(request.cwd,fs.realpathSync(root));
  assert.equal(request.hostWorkspace,fs.realpathSync(root));
  assert.equal(request.runSpec,true);
  assert.equal(request.bridge,true);
});

test('工程 launcher 在另一台电脑缺少程序时保留配置但不伪造可启动状态',()=>{
  setProjectExternalLauncher(root,{protocol:'acp',command:'vidbricks-agent-that-does-not-exist',args:[]});
  const catalog=agentCatalog({cwd:root,settings:{links:[]}});
  const row=catalog.agents.find(item=>item.id==='external');
  assert.equal(row.available,true);
  assert.equal(row.launcher.status,'missing');
  assert.equal(catalog.resolve('external').launcherProtocol,undefined);
});

test('未知 terminal launcher 自动启动并继承 Host、Bridge 与工作区',async()=>{
  fs.writeFileSync(path.join(root,'unknown-agent.mjs'),`import fs from 'node:fs';
const request=JSON.parse(fs.readFileSync(process.env.VIDBRICKS_AGENT_HOST_REQUEST_FILE,'utf8'));
const {callAgentBridge}=await import(${JSON.stringify(bridgeModule)});
const bridge={result:await callAgentBridge({transport:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TRANSPORT,endpoint:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_URL,directory:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_DIRECTORY,token:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN,sessionId:process.env.VIDBRICKS_AGENT_HOST_SESSION,runId:process.env.VIDBRICKS_AGENT_HOST_RUN_ID},'workspace.describe',{})};
fs.writeFileSync(process.env.VIDBRICKS_AGENT_HOST_WORKSPACE+'/unknown-agent-output.json',JSON.stringify({request,bridge}));
fs.writeFileSync(process.env.VIDBRICKS_AGENT_HOST_RESULT_FILE,JSON.stringify({schema:'vidbricks.agent-runtime-result.v1',answer:'未知 Agent 已完成'}));`);
  setProjectExternalLauncher(root,{protocol:'terminal',command:'node',args:['unknown-agent.mjs']});
  const taskFolder=fs.mkdtempSync(path.join(os.tmpdir(),'vb unknown request-'));
  let target,handedOff=false;
  try{
    const result=await runAgent({cwd:root,agent:'external',prompt:'启动未知 Agent',ticket:'ticket-unknown',taskFolder,
      taskCommand:'node vb.mjs',signal:AbortSignal.timeout(30000),handoff:async(message,images,signal,ticket,value)=>{
        handedOff=true;target=value;
        for(let attempt=0;attempt<50&&!fs.existsSync(path.join(root,'unknown-agent-output.json'));attempt++)
          await new Promise(resolve=>setTimeout(resolve,20));
        return {answer:'用户取回'};
      }});
    assert.equal(result.answer,'未知 Agent 已完成');
    assert.equal(result.capability.protocol,'terminal');
    assert.equal(result.capability.cwdVerified,true);
    assert.match(result.projectVersion?.id??'',/^[a-f0-9-]{36}$/);
    assert.equal(handedOff,false);
    const output=JSON.parse(fs.readFileSync(path.join(root,'unknown-agent-output.json'),'utf8'));
    assert.equal(output.request.schema,'vidbricks.agent-runtime-request.v1');
    assert.equal(output.request.ticket,'ticket-unknown');
    assert.equal(output.request.command,'node vb.mjs');
    assert.equal(output.bridge.result.root,fs.realpathSync(root));
  }finally{fs.rmSync(taskFolder,{recursive:true,force:true});}
});

test('未知 terminal launcher 未返回结果时回退到手工交接',async()=>{
  fs.writeFileSync(path.join(root,'unknown-agent-no-result.mjs'),`process.stdout.write('working\\n');`);
  setProjectExternalLauncher(root,{protocol:'terminal',command:'node',args:['unknown-agent-no-result.mjs']});
  let handedOff=false;
  const result=await runAgent({cwd:root,agent:'external',prompt:'没有结果文件',signal:AbortSignal.timeout(30000),handoff:async()=>{
    handedOff=true;return {answer:'手工取回'};
  }});
  assert.equal(handedOff,true);
  assert.equal(result.answer,'手工取回');
});

test('带工程工具的外部任务入口也自动复用完整 Runtime',async()=>{
  setProjectExternalLauncher(taskRoot,{protocol:'acp',command:'node',args:['agent-fixture.mjs','acp','task-launcher-requests.jsonl']});
  const manifest=readJson(path.join(taskRoot,'vidbricks-project.json'));
  const values=readRefinement(taskRoot).values;
  const result=await createWithAgent({cwd:taskRoot,agent:'external',prompt:'selection render',signal:AbortSignal.timeout(45000)},
    {id:manifest.compositions[0].id,doc:{manifest,values},frame:25,scope:{kind:'selection',ids:['cards:a:tile']}});
  assert.equal(result.answer,'已使用原生工具');
  assert.equal(result.draft.affected.length,1);
  const launch=JSON.parse(fs.readFileSync(path.join(taskRoot,'task-launcher-requests.jsonl'),'utf8').split('\n')[0]);
  assert.equal(launch.hostWorkspace,fs.realpathSync(taskRoot));
});

test('工程 launcher 拒绝机器绝对路径和凭据参数',()=>{
  assert.throws(()=>projectLauncherProfile({protocol:'acp',command:'/usr/local/bin/codex'}),/相对入口/);
  assert.throws(()=>projectLauncherProfile({protocol:'acp',command:'codex',args:['--api-key=secret']}),/登录信息/);
});

test('编辑器保留工程 launcher 配置入口和移除入口',()=>{
  const source=fs.readFileSync(new URL('../runtime/src/editor/agent-controls.mjs',import.meta.url),'utf8');
  assert.match(source,/configureExternalLauncher/);
  assert.match(source,/Remove project launcher/);
});

test('编辑器 /ai action 会调用同一个工程 launcher 配置接口',async()=>{
  await assistant({directory:root},{action:'configureExternalLauncher',launcher:{protocol:'acp',command:'node',args:[]}});
  assert.deepEqual(readProjectExternalLauncher(root),{protocol:'acp',command:'node',args:[]});
});
