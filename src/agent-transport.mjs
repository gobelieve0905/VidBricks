import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {agentArguments,agentEnvironment} from './agent-catalog.mjs';
import {agentRunEnvironment,assertRunSpec} from './agent-host.mjs';
import {saveJson} from './files.mjs';

export const AGENT_TRANSPORT_SCHEMA='vidbricks.agent-transport.v1';
export const AGENT_RUNTIME_REQUEST_SCHEMA='vidbricks.agent-runtime-request.v1';
export const AGENT_RUNTIME_RESULT_SCHEMA='vidbricks.agent-runtime-result.v1';

function workspacePath(runSpec){
  const root=fs.realpathSync(runSpec.workspaceRoot);
  const cwd=path.resolve(runSpec.hostCwd||root);
  if(cwd!==root&&!cwd.startsWith(root+path.sep))throw Error('Agent Transport 工作目录不在工作区内');
  return {root,cwd};
}

function runtimeCommand(runSpec,entry){
  const command=entry?.command??runSpec.runtime.command;
  if(entry?.command&&runSpec.runtime.command&&entry.command!==runSpec.runtime.command)
    throw Error('Agent Transport 启动器与 RunSpec 不一致');
  if(typeof command!=='string'||!command.trim()||command.includes('\0'))throw Error('Agent Transport 缺少 Runtime 启动器');
  return command;
}

function runtimeArguments(runSpec,entry,args=[]){
  if(!Array.isArray(args)||!args.every(value=>typeof value==='string'&&!value.includes('\0')))
    throw Error('Agent Transport 启动参数无效');
  const prefix=entry?agentArguments(entry,runSpec.cwd):runSpec.runtime.args;
  if(!Array.isArray(prefix)||!prefix.every(value=>typeof value==='string'&&!value.includes('\0')))
    throw Error('Agent Transport Runtime 参数无效');
  return [...prefix,...args];
}

// A generic terminal/app launcher receives a private request file instead of
// being forced through a native JSON protocol. RunSpec and Bridge credentials
// remain in the child environment and are never duplicated in this file.
export function writeAgentRuntimeRequest({folder,prompt,ticket,command,workspaceRoot,cwd}={}){
  if(typeof folder!=='string'||!path.isAbsolute(folder)||folder.includes('\0'))throw Error('Agent Runtime 请求目录无效');
  if(typeof prompt!=='string'||!prompt.trim())throw Error('Agent Runtime 请求缺少要求');
  if(ticket!==undefined&&(typeof ticket!=='string'||!ticket.trim()))throw Error('Agent Runtime ticket 无效');
  if(command!==undefined&&(typeof command!=='string'||command.includes('\0')))throw Error('Agent Runtime 工具命令无效');
  if(typeof workspaceRoot!=='string'||typeof cwd!=='string')throw Error('Agent Runtime 工作区信息无效');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const requestFile=path.join(folder,'runtime-request.json');
  const resultFile=path.join(folder,'runtime-result.json');
  saveJson(requestFile,{schema:AGENT_RUNTIME_REQUEST_SCHEMA,prompt,...(ticket?{ticket}:{}),...(command?{command}:{}),workspaceRoot,cwd,resultFile});
  return {requestFile,resultFile};
}

export function readAgentRuntimeResult(file){
  if(typeof file!=='string'||!path.isAbsolute(file)||file.includes('\0'))throw Error('Agent Runtime 结果路径无效');
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!value||typeof value!=='object'||value.schema!==AGENT_RUNTIME_RESULT_SCHEMA)
    throw Error('Agent Runtime 结果 schema 无效');
  if(!['completed','failed'].includes(value.status??'completed'))throw Error('Agent Runtime 结果状态无效');
  if(typeof value.answer!=='string'||value.answer.length>4_000_000)throw Error('Agent Runtime 结果文本无效');
  if(value.status==='failed')throw Error(value.error&&typeof value.error==='string'?value.error:'未知 Agent Runtime 失败');
  return {answer:value.answer};
}

/**
 * Turn a target.runSpec into the only environment and cwd an external
 * Transport Adapter may use. The launch descriptor contains credentials for
 * the child process. Public UI metadata comes from describeAgentTransport and
 * omits those values.
 */
export function prepareAgentTransport({runSpec,entry,env=process.env,args=[]}={}){
  assertRunSpec(runSpec);
  const {root,cwd}=workspacePath(runSpec);
  const inherited=entry?agentEnvironment(entry,env,runSpec.cwd):{...env};
  const injected=agentRunEnvironment(runSpec);
  const command=runtimeCommand(runSpec,entry);
  const commandArgs=runtimeArguments(runSpec,entry,args);
  return {
    schema:AGENT_TRANSPORT_SCHEMA,
    runSpec,
    workspaceRoot:root,
    cwd,
    command,
    args:commandArgs,
    env:{...inherited,...injected},
    envKeys:Object.keys({...inherited,...injected}).sort(),
    bridgeMethods:runSpec.appBridge.methods
  };
}

export function launchAgentTransport(options={}){
  const descriptor=prepareAgentTransport(options);
  let child;
  try{child=spawn(descriptor.command,descriptor.args,{cwd:descriptor.cwd,env:descriptor.env,
    shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});}
  catch(error){throw Error('Agent Transport 无法启动 Runtime：'+error.message);}
  return {child,descriptor};
}

export function describeAgentTransport(target){
  const runSpec=target?.runSpec;
  assertRunSpec(runSpec);
  const {root,cwd}=workspacePath(runSpec);
  return {
    schema:AGENT_TRANSPORT_SCHEMA,
    surface:runSpec.surface,
    workspaceRoot:root,
    cwd,
    runtime:runSpec.runtime,
    appBridge:runSpec.appBridge.schema,
    bridgeTransport:runSpec.appBridge.transport,
    methods:runSpec.appBridge.methods,
    launchable:typeof runSpec.runtime.command==='string'&&!!runSpec.runtime.command,
    ...(target?.transport?.autoStarted?{autoStarted:true,launcherMode:target.transport.launcherMode??'terminal'}:{})
  };
}
