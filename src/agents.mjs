import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {readJson} from './files.mjs';
import {agentCatalog,preferAgent,setProjectExternalLauncher,clearProjectExternalLauncher} from './agent-catalog.mjs';
import {bind,binding} from './agent-sessions.mjs';
import {publicText} from './agent-progress.mjs';
import {acpClient} from './agent-acp.mjs';
import {claudeClient} from './agent-claude.mjs';
import {codexClient} from './agent-codex.mjs';
import {piClient} from './agent-pi.mjs';
import {capabilityProfile,capabilityFingerprint,assertCapabilityRequirements} from './agent-capabilities.mjs';
import {promptDelivery} from './agent-delivery.mjs';
import {agentMcpInjection} from './agent-mcp.mjs';
import {createAgentHost} from './agent-host.mjs';
import {describeAgentTransport,readAgentRuntimeResult,writeAgentRuntimeRequest} from './agent-transport.mjs';
import {stateDir} from './state.mjs';

const clients={acp:acpClient,claude:claudeClient,codex:codexClient,pi:piClient};
const requireWritableTemp=()=>os.tmpdir();
const version=readJson(new URL('../package.json',import.meta.url)).version;

export function resolveAgent(ctx){
  const saved=binding(ctx.cwd,ctx.composition,ctx.chat);
  if(saved&&ctx.agent&&saved.agent!==ctx.agent)throw Error('此对话已连接到另一套 Agent 环境，请切回原连接或新建对话');
  return agentCatalog(ctx).resolve(ctx.agent||saved?.agent||undefined,ctx.agentIdentity||saved?.identity);
}
export async function clientPath(entry,dir,signal){
  if(!entry.wsl)return dir;
  const {stdout}=await promisify(execFile)(entry.command,['--distribution',entry.wsl,'--exec','wslpath','-u',dir],
    {windowsHide:true,timeout:15000,signal});
  const name=stdout.trim();
  if(!path.posix.isAbsolute(name)||/[\r\n\0]/.test(name))throw Error('无法把工程路径转换到 WSL，请从目标发行版打开工程');
  return name;
}
function option(v){
  if(v==null||v==='')return;
  if(typeof v!=='string'||!v.trim()||v.length>300||v.startsWith('-')||/[\r\n\0]/.test(v))throw Error('原生 Agent 选项无效');
  return v;
}
function stopExternalProcess(child){
  if(!child||child.exitCode!==null||child.signalCode)return Promise.resolve();
  return new Promise(resolve=>{
    const done=()=>resolve();
    child.once('close',done);
    try{child.kill('SIGTERM');}catch{resolve();}
    const timer=setTimeout(()=>{try{if(child.exitCode===null)child.kill('SIGKILL');}catch{}},1800);
    timer.unref?.();
    child.once('close',()=>clearTimeout(timer));
  });
}
async function waitExternalResult(file,child,signal){
  let exited=false,exitError;
  const onExit=(code,signalName)=>{exited=true;if(code&&code!==0)exitError=Error('未知 Agent 进程退出 ('+(code??signalName)+')');};
  const onError=error=>{exited=true;exitError=Error('未知 Agent 无法启动 '+error.message);};
  child.once('exit',onExit);
  child.once('error',onError);
  try{
    const deadline=()=>exited?Date.now()+1500:Infinity;
    let until=deadline();
    for(;;){
      if(fs.existsSync(file)){
        try{return {result:readAgentRuntimeResult(file)};}
        catch(error){if(exited&&Date.now()>=until)return {exited:true,error};}
      }
      if(exited&&Date.now()>=until)return {exited:true,error:exitError};
      await delay(100,undefined,{signal});
      if(exited&&until===Infinity)until=deadline();
    }
  }finally{child.off('exit',onExit);child.off('error',onError);}
}
export async function runAgent(ctx,entry){
  const delivery=promptDelivery(ctx.report);
  try{return await dispatchAgent(ctx,entry??resolveAgent(ctx),delivery);}
  catch(error){
    if(!ctx.inspect)delivery.failed(error);
    throw error;
  }
}
async function dispatchAgent(ctx,entry,delivery){
  const {signal=new AbortController().signal}=ctx;
  signal.throwIfAborted();
  if(!ctx.inspect&&(!ctx.prompt?.trim()||typeof ctx.prompt!=='string'))throw Error('请填写要求');
  // A configured Agent APP / Terminal row keeps the logical external ID while
  // executing through either a native protocol or the generic terminal mode.
  const executionEntry=entry.protocol==='external'&&entry.launcherProtocol
    ?{...entry,protocol:entry.launcherProtocol}:entry;
  const autoExternal=entry.protocol==='external'&&entry.launcherProtocol==='terminal';
  const manualExternal=entry.protocol==='external'&&!entry.launcherProtocol;
  const externalHandoff=manualExternal||autoExternal;
  if(externalHandoff){
    if(ctx.inspect)return {status:autoExternal?'external-terminal':'external',models:[],sessions:[]};
    if(manualExternal&&!ctx.handoff)throw Error('请将请求交给原生客户端，或选择可直接连接的 Agent');
  }
  if(ctx.inspect==='sessions'&&!['codex','acp'].includes(executionEntry.protocol))return {manual:true,sessions:[]};
  const model=option(ctx.model),thinking=option(ctx.thinking);
  const cwd=await clientPath(executionEntry,ctx.cwd,signal);
  const mcpInjection=ctx.mcpInjection??agentMcpInjection(executionEntry,cwd,ctx.draftTicket);
  const injectionStatus=mcpInjection?.status??'unavailable';
  const ownsAgentHost=!ctx.inspect&&!ctx.agentHost;
  const agentHost=ctx.agentHost??(ownsAgentHost?createAgentHost({root:ctx.cwd,selection:ctx.selection??ctx.turnContext??{}}):undefined);
  let state;
  try{state=ctx.inspect?null:bind(ctx,executionEntry);}
  catch(error){if(ownsAgentHost)await agentHost.close();throw error;}
  const hostCapabilities=agentHost?.capabilities();
  const initialWorkspaceHash=agentHost?.workspace.list().hash;
  const captureProjectVersion=()=>{
    if(!agentHost||agentHost.workspace.list().hash===initialWorkspaceHash)return;
    return agentHost.createVersion({label:`${entry.name??entry.id??'Agent'} 工作版本`,metadata:{
      runId:hostRuntime?.runSpec.runId??null,sessionId:agentHost.sessionId,surface:hostRuntime?.runSpec.surface??
        (entry.protocol==='external'?'external':'internal'),runtime:entry.id??null,
      capabilityFingerprint:hostRuntime?.runSpec.capabilityFingerprint??null,selection:hostRuntime?.runSpec.selection??null
    }});
  };
  const initialCapability=capabilityProfile({entry:executionEntry,ctx:{...ctx,cwd},details:{...ctx.capabilityDetails,cwdVerified:manualExternal?null:ctx.capabilityDetails?.cwdVerified??null,
    mcp:injectionStatus==='configured'?true:injectionStatus==='bridge-only'?false:null,
    mcpInjection:injectionStatus,
    hostCapabilities,
    permissionProfile:ctx.permissionProfile,codeVideoRuntime:ctx.capabilityDetails?.codeVideoRuntime,
    codeVideoPipelineFingerprint:ctx.capabilityDetails?.codeVideoPipelineFingerprint,
    skillHash:ctx.agentProfile?.skill?.hash,skillBundleHash:ctx.agentProfile?.skill?.bundleHash,
    toolCatalogHash:ctx.agentProfile?.toolCatalogHash}});
  const initialFingerprint=capabilityFingerprint(initialCapability);
  ctx.report?.({phase:'capabilityHandshake',status:'pending',capability:initialCapability,
    capabilityFingerprint:initialFingerprint});
  let hostRuntime;
  function profileFor(effective,result){
    const facts=effective.capabilityDetails;
    return capabilityProfile({entry:executionEntry,ctx:{...ctx,cwd},details:{...ctx.capabilityDetails,...facts,
      tools:ctx.capabilityDetails?.tools,
      mcpInjection:facts?.mcpInjection??injectionStatus,
      mcp:facts?.mcp??(injectionStatus==='bridge-only'?false:null),
      ...(result?.capability??{}),permissionProfile:ctx.permissionProfile,
      skillHash:effective.agentProfile?.skill?.hash??effective.capabilityDetails?.skillHash,
      skillBundleHash:effective.agentProfile?.skill?.bundleHash??effective.capabilityDetails?.skillBundleHash,
      toolCatalogHash:effective.agentProfile?.toolCatalogHash??effective.capabilityDetails?.toolCatalogHash,
      hostCapabilities:effective.capabilityDetails?.hostCapabilities??hostCapabilities,
      runSpecFingerprint:effective.capabilityDetails?.runSpecFingerprint??hostRuntime?.runSpec.capabilityFingerprint,
      cwdVerified:manualExternal?null:effective.capabilityDetails?.cwdVerified??result?.capability?.cwdVerified??(autoExternal?true:null)}});
  }
  const finalize=(result,details)=>{
    const capability=profileFor(details,result);
    const fingerprint=capabilityFingerprint(capability);
    ctx.report?.({phase:'capabilityHandshake',status:'verified',capability,capabilityFingerprint:fingerprint});
    return {...result,capability,capabilityFingerprint:fingerprint,...!ctx.inspect&&{delivery:delivery.snapshot()}};
  };
  let externalChild,requestCleanup;
  try{
    const {tools,workspaceWrite,nativePermissions,codeVideoRuntime,codeVideoPipelineFingerprint}=ctx.capabilityRequirements??{};
    if(!ctx.inspect)assertCapabilityRequirements(initialCapability,{tools,codeVideoRuntime,codeVideoPipelineFingerprint,
      ...(executionEntry.protocol==='codex'?{}:{workspaceWrite,nativePermissions})});
    hostRuntime=agentHost&&!ctx.inspect?await agentHost.prepareRuntime({entry:executionEntry,ctx:{...ctx,cwd},model,thinking,
      surface:entry.protocol==='external'?'external':'internal'}):undefined;
    const input={...ctx,cwd,hostCwd:ctx.cwd,version,signal,model,thinking,session:state?.session,bound:state?.bound,mcpInjection,hostRuntime,
      runSpec:hostRuntime?.runSpec,capabilityDetails:{...ctx.capabilityDetails,hostCapabilities,
        runSpecFingerprint:hostRuntime?.runSpec.capabilityFingerprint}};
    input.delivery=delivery;
    input.preparePrompt=()=>{
      signal.throwIfAborted();
      const capability=profileFor(input);
      delivery.prepare(input,capability,{handoff:manualExternal});
      ctx.report?.({phase:'capabilityHandshake',status:'ready',capability,capabilityFingerprint:capabilityFingerprint(capability)});
    };
    if(externalHandoff){
      input.capabilityDetails={...input.capabilityDetails,cwdVerified:autoExternal?true:null,
        imageInput:autoExternal?false:null,audioInput:null,sessionResume:null,modelSelection:null,
        reasoningSelection:null,permissionRequests:null};
      input.preparePrompt();
      state.bound(undefined);
      const target={...(ctx.target??{}),...(ctx.structuredReply?{structuredReply:true}: {})};
      if(hostRuntime){
        target.runSpec=hostRuntime.runSpec;
        target.transport=describeAgentTransport(target);
      }
      if(autoExternal){
        let taskFolder=ctx.taskFolder;
        if(!taskFolder){
          const parents=[path.join(ctx.cwd,'.vidbricks','agent-turns'),path.join(stateDir,'agent-turns'),requireWritableTemp()];
          for(const parent of parents){
            try{fs.mkdirSync(parent,{recursive:true,mode:0o700});taskFolder=fs.mkdtempSync(path.join(parent,'runtime-'+randomUUID()+'-'));break;}catch{}
          }
          if(!taskFolder)throw Error('当前沙箱没有可写的 Agent 任务目录，请选择可写工程或设置 VIDBRICKS_HOME');
        }
        if(!ctx.taskFolder)requestCleanup=()=>fs.rmSync(taskFolder,{recursive:true,force:true});
        const request=writeAgentRuntimeRequest({folder:taskFolder,prompt:input.prompt,ticket:ctx.ticket,
          command:ctx.taskCommand,workspaceRoot:hostRuntime.runSpec.workspaceRoot,cwd});
        externalChild=hostRuntime.spawn(executionEntry,[],{cwd,hostCwd:ctx.cwd,env:{
          VIDBRICKS_AGENT_HOST_RUNTIME_MODE:'terminal',
          VIDBRICKS_AGENT_HOST_TASK_DIR:taskFolder,
          VIDBRICKS_AGENT_HOST_REQUEST_FILE:request.requestFile,
          VIDBRICKS_AGENT_HOST_RESULT_FILE:request.resultFile,
          ...(ctx.taskCommand?{VIDBRICKS_AGENT_HOST_TASK_COMMAND:ctx.taskCommand}:{})
        }});
        delivery.sent();
        externalChild.stdout?.resume();externalChild.stderr?.resume();
        externalChild.once('error',error=>ctx.report?.({phase:'externalLaunchFailed',error:publicText(error.message)}));
        externalChild.once('exit',(code,signalName)=>ctx.report?.({phase:'externalExited',code,signal:signalName}));
        target.transport={...target.transport,autoStarted:true,launcherMode:'terminal'};
        const automatic=await waitExternalResult(request.resultFile,externalChild,signal);
        if(automatic.result){
          delivery.acknowledged();
          ctx.report?.({phase:'externalResult'});
          const finalized=finalize({answer:automatic.result.answer,external:true},input);
          const projectVersion=captureProjectVersion();
          return projectVersion?{...finalized,projectVersion}:finalized;
        }
        ctx.report?.({phase:'externalResultMissing',error:automatic.error?.message});
        if(!ctx.handoff)throw automatic.error??Error('未知 Agent 未返回 Runtime 结果');
      }
      delivery.sent();
      const r=await ctx.handoff(ctx.prompt,manualExternal?input.images:ctx.images,signal,ctx.ticket,target);
      delivery.acknowledged();
      const finalized=finalize({answer:r?.answer??'',external:true},input);
      const projectVersion=captureProjectVersion();
      return projectVersion?{...finalized,projectVersion}:finalized;
    }
    const client=clients[executionEntry.protocol];
    if(!client)throw Error('未找到外部 Agent 的原生协议适配器');
    let layer='userPrompt';
    if(ctx.agentProfile&&ctx.promptWithoutSkill&&ctx.developerInstructions){
      const known=state?.knownSkill===ctx.agentProfile.skill.bundleHash;
      const developer=executionEntry.protocol==='codex'&&!state?.session;
      if(known||developer){
        input.prompt=known&&state.knownCapabilities&&ctx.resumePrompt?ctx.resumePrompt:ctx.promptWithoutSkill;
        layer=developer?'developerInstructions':'session';
      }
      if(state?.restart)input.prompt+='\n本轮为新会话。请依据当前工程和候选继续，原生历史未恢复。';
      input.reportPrompt=prompt=>delivery.describe(prompt,layer,developer?ctx.developerInstructions:'');
    }
    const result=await client(executionEntry,input);
    if(!ctx.inspect)delivery.acknowledged();
    state?.delivered?.();
    signal.throwIfAborted();
    const finalized=finalize(result,input);
    if(ctx.inspect)return finalized;
    const projectVersion=captureProjectVersion();
    return {...finalized,answer:publicText(finalized.answer),agent:entry.id,...projectVersion?{projectVersion}: {}};
  }catch(error){
    try{
      const projectVersion=captureProjectVersion();
      if(projectVersion)ctx.report?.({phase:'projectVersion',version:projectVersion.id,interrupted:true});
    }catch{ctx.report?.({phase:'checkpointUnavailable'});}
    throw error;
  }finally{
    try{await stopExternalProcess(externalChild);}
    finally{
      try{await hostRuntime?.close();}
      finally{
        requestCleanup?.();
        state?.release();
        if(ownsAgentHost)await agentHost.close();
      }
    }
  }
}

export function agentOptions(ctx,body){
  return {cwd:ctx.directory,executable:ctx.executable,agent:body.agent||ctx.agent,
    agentIdentity:body.agentIdentity,signal:ctx.signal,model:body.model,thinking:body.thinking,
    codexAccess:body.codexAccess,permissionProfile:body.permissionProfile,capabilityRequirements:body.capabilityRequirements,
    confirm:ctx.confirm,report:ctx.report,onSteer:ctx.onSteer,handoff:ctx.handoff,
    ...(body.turnLoop?{turnLoop:body.turnLoop}: {}),
    ...(body.freeCreation===true?{freeCreation:true}: {}),
    ...(body.standaloneCreation===true?{standaloneCreation:true}: {}),
    ...(body.decompositionLevel?{decompositionLevel:body.decompositionLevel}: {}),
    ...(body.decompositionSourceMode?{decompositionSourceMode:body.decompositionSourceMode}: {}),
    ...(body.decompositionRequested===true?{decompositionRequested:true}: {}),
    ...(body.codeSource?{codeSource:body.codeSource}: {}),
    ...(body.codeSourceAvailable!==undefined?{codeSourceAvailable:body.codeSourceAvailable}: {})};
}
// Listing is filesystem-only. Start a client's handshake exclusively on an
// explicit request. No login, package manager, provider test or model call.
export async function agentAction(ctx,body){
  const options=agentOptions(ctx,body);
  if(body.action==='configureExternalLauncher'){
    const launcher=body.launcher;
    if(body.clear===true)clearProjectExternalLauncher(ctx.directory);
    else setProjectExternalLauncher(ctx.directory,launcher);
    return agentAction(ctx,{action:'agents'});
  }
  if(body.action==='agents'||body.action==='chooseAgent'){
    const catalog=agentCatalog({...options,agent:ctx.agent});
    if(body.action==='chooseAgent'){
      if(body.agent)catalog.resolve(body.agent,body.agentIdentity);
      preferAgent(body.agent,catalog);
    }
    const saved=binding(ctx.directory,body.id,body.session);
    return {...catalog,binding:saved,...body.action==='chooseAgent'?{preferred:body.agent??''}:{}};
  }
  return runAgent({...options,inspect:body.action==='agentSessions'?'sessions':body.action==='models'?'catalog':'models',cursor:body.cursor});
}
