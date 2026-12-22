import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {readJson} from './files.mjs';
import {agentCatalog,preferAgent} from './agent-catalog.mjs';
import {bind,binding} from './agent-sessions.mjs';
import {publicText} from './agent-connection.mjs';
import {acpClient} from './agent-acp.mjs';
import {claudeClient} from './agent-claude.mjs';
import {codexClient} from './agent-codex.mjs';
import {piClient} from './agent-pi.mjs';
import {capabilityProfile,capabilityFingerprint,assertCapabilityRequirements} from './agent-capabilities.mjs';

const clients={acp:acpClient,claude:claudeClient,codex:codexClient,pi:piClient};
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
export async function runAgent(ctx,entry=resolveAgent(ctx)){
  const {signal=new AbortController().signal}=ctx;
  signal.throwIfAborted();
  if(!ctx.inspect&&(!ctx.prompt?.trim()||typeof ctx.prompt!=='string'))throw Error('请填写要求');
  if(entry.protocol==='external'){
    if(ctx.inspect)return {status:'external',models:[],sessions:[]};
    if(!ctx.handoff)throw Error('请将请求交给原生客户端，或选择可直接连接的 Agent');
  }
  if(ctx.inspect==='sessions'&&!['codex','acp'].includes(entry.protocol))return {manual:true,sessions:[]};
  const model=option(ctx.model),thinking=option(ctx.thinking);
  const cwd=await clientPath(entry,ctx.cwd,signal);
  const state=ctx.inspect?null:bind(ctx,entry);
  const initialCapability=capabilityProfile({entry,ctx:{...ctx,cwd},details:{cwdVerified:entry.protocol==='external'?null:ctx.capabilityDetails?.cwdVerified??null,
    permissionProfile:ctx.permissionProfile,codeVideoRuntime:ctx.capabilityDetails?.codeVideoRuntime,
    codeVideoPipelineFingerprint:ctx.capabilityDetails?.codeVideoPipelineFingerprint,
    skillHash:ctx.agentProfile?.skill?.hash,toolCatalogHash:ctx.agentProfile?.toolCatalogHash}});
  const initialFingerprint=capabilityFingerprint(initialCapability);
  ctx.report?.({phase:'capabilityHandshake',status:'pending',capability:initialCapability,
    capabilityFingerprint:initialFingerprint});
  const finalize=(result,details={})=>{
    const effective={...ctx,...details};
    const capability=capabilityProfile({entry,ctx:{...ctx,cwd},details:{...effective.capabilityDetails,
      ...(result?.capability??{}),permissionProfile:ctx.permissionProfile,
      skillHash:effective.agentProfile?.skill?.hash??effective.capabilityDetails?.skillHash,
      toolCatalogHash:effective.agentProfile?.toolCatalogHash??effective.capabilityDetails?.toolCatalogHash,
      cwdVerified:entry.protocol==='external'?null:effective.capabilityDetails?.cwdVerified??null}});
    const fingerprint=capabilityFingerprint(capability);
    assertCapabilityRequirements(capability,ctx.capabilityRequirements);
    ctx.report?.({phase:'capabilityHandshake',status:'verified',capability,capabilityFingerprint:fingerprint});
    return {...result,capability,capabilityFingerprint:fingerprint};
  };
  try{
    const input={...ctx,cwd,hostCwd:ctx.cwd,version,signal,model,thinking,session:state?.session,bound:state?.bound};
    if(entry.protocol==='external'){
      state.bound(undefined);
      const r=await ctx.handoff(ctx.prompt,ctx.images,signal,ctx.ticket,
        ctx.structuredReply?{...ctx.target,structuredReply:true}:ctx.target);
      return finalize({answer:r?.answer??'',external:true,capability:{cwdVerified:null}},ctx);
    }
    const result=await clients[entry.protocol](entry,input);
    signal.throwIfAborted();
    const finalized=finalize(result,input);
    if(ctx.inspect)return finalized;
    return {...finalized,answer:publicText(finalized.answer),agent:entry.id};
  }finally{state?.release();}
}

export function agentOptions(ctx,body){
  return {cwd:ctx.directory,executable:ctx.executable,agent:body.agent||ctx.agent,
    agentIdentity:body.agentIdentity,signal:ctx.signal,model:body.model,thinking:body.thinking,
    permissionProfile:body.permissionProfile,capabilityRequirements:body.capabilityRequirements,
    confirm:ctx.confirm,report:ctx.report,onSteer:ctx.onSteer,handoff:ctx.handoff};
}
// Listing is filesystem-only. Start a client's handshake exclusively on an
// explicit request. No login, package manager, provider test or model call.
export async function agentAction(ctx,body){
  const options=agentOptions(ctx,body);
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
