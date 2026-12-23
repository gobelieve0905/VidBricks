import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,readJson,saveJson} from './files.mjs';
import {stateDir} from './state.mjs';

function directoryKey(dir){
  const canonical=fs.realpathSync(dir);
  return process.platform==='win32'?canonical.toLowerCase():canonical;
}
export function sameDirectory(a,b){
  if(!a||!b)return false;
  if(a===b)return true;
  try{return directoryKey(a)===directoryKey(b);}catch{return false;}
}
export function sessionId(id){
  // IDs may be passed as arguments to native clients. Never accept a path,
  // option, selector like "latest", or a shell command in place of a session.
  if(typeof id!=='string'||!/^[\w][\w.@:+-]{0,255}$/.test(id)||/^(?:[a-z]:|(?:latest|last|continue)$)/i.test(id))
    throw Error('请填写原生客户端显示的会话 ID');
  return id;
}
export function bindingPath(root,composition,chat){
  const key=hash(JSON.stringify([directoryKey(root),composition,chat]));
  return path.join(stateDir,'connections',key+'.json');
}
export function binding(root,composition,chat){
  if(!composition||!chat)return;
  try{
    const data=readJson(bindingPath(root,composition,chat));
    if(data.session)sessionId(data.session);
    if(!data.agent||!data.identity)throw Error();
    return data;
  }catch(e){if(e.code!=='ENOENT')throw Error('无法识别会话关联，请新建会话');}
}
export function forgetBinding(root,composition,chat){
  if(composition&&chat)fs.rmSync(bindingPath(root,composition,chat),{force:true});
}

// Different editor windows, CLI processes and the daemon may target the
// same conversation. A unique owner file prevents a stale cleanup from
// accidentally deleting the lock of a newer process.
export function lockSession(key,message='该原生会话正在执行另一项任务',dir=path.join(stateDir,'connections','running')){
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=path.join(dir,hash(key)),token=process.pid+'-'+randomUUID();
  const busy=()=>Error(message);
  // Publish a populated lock atomically, so an interrupted creator never
  // leaves an empty directory that prevents this session from being resumed.
  const incoming=path.join(dir,'.claim-'+token),name=path.join(incoming,token);
  fs.mkdirSync(incoming,{mode:0o700});
  let claimed=false;
  try{
    fs.writeFileSync(name,'',{mode:0o600,flag:'wx'});
    for(let attempt=0;attempt<3;attempt++){
      try{fs.renameSync(incoming,lock);claimed=true;}
      catch(error){
        if(!['EEXIST','ENOTEMPTY','EACCES','EPERM'].includes(error.code))throw error;
        const info=fs.lstatSync(lock,{throwIfNoEntry:false});
        if(!info)continue;
        if(!info.isDirectory())throw busy();
        let owner,extra;
        try{[owner,extra]=fs.readdirSync(lock);}catch(e){if(e.code==='ENOENT')continue;throw e;}
        if(extra||!owner||!/^\d+-[0-9a-f-]{36}$/.test(owner))throw busy();
        try{process.kill(Number(owner.split('-')[0]),0);throw busy();}
        catch(e){if(e.code!=='ESRCH')throw busy();}
        try{fs.unlinkSync(path.join(lock,owner));fs.rmdirSync(lock);}
        catch(e){if(e.code!=='ENOENT')throw busy();}
        continue;
      }
      return ()=>{try{fs.unlinkSync(path.join(lock,token));fs.rmdirSync(lock);}catch{/* a closed process is reclaimable */}};
    }
  }finally{
    if(!claimed){try{fs.unlinkSync(name);}catch{}try{fs.rmdirSync(incoming);}catch{}}
  }
  throw busy();
}

// Store only a pointer. Native transcripts, context, credentials and client
// preferences always stay under the client's control.
export function bind(ctx,entry){
  const {composition,chat,nativeSession}=ctx;
  const cwd=ctx.bindingRoot??ctx.cwd;
  const locks=new Map();
  const acquire=key=>{if(!locks.has(key))locks.set(key,lockSession(key));};
  const lock=id=>acquire(JSON.stringify(['session',entry.protocol,entry.wsl,id]));
  const release=()=>{for(const unlock of locks.values())unlock();locks.clear();};
  try{
    const pointer=chat&&composition?bindingPath(cwd,composition,chat):undefined;
    if(pointer)acquire('chat:'+pointer);
    const previous=binding(cwd,composition,chat);
    if(previous&&(previous.agent!==entry.id||previous.identity!==entry.identity))
      throw Error('此对话已连接到另一套 Agent 环境，请切回原连接或新建对话');
    const restart=previous?.resume===false&&!nativeSession;
    if(restart)ctx.report?.({phase:'newSession',reason:'resumeUnavailable',context:'currentProject'});
    if(previous&&nativeSession&&previous.session!==nativeSession)throw Error('原生会话 ID 已变化，请新建对话后连接');
    const session=restart?undefined:previous?.session||(nativeSession?sessionId(nativeSession):undefined);
    if(entry.protocol==='external'&&session)throw Error('请在目标 APP 或终端中直接选择会话');
    if(session)lock(session);
    let current;
    function bound(id,{resume=true}={}){
      if(id)sessionId(id);
      if((session||current)&&id!==(session??current))throw Error('原生客户端返回了不同的会话 ID');
      if(id)lock(id);
      current=id;
      const data={agent:entry.id,identity:entry.identity,session:id,...ctx.bindingRoot?{isolated:true}:{},resume:!!resume&&(!!id||entry.protocol==='external')};
      if(pointer)saveJson(pointer,data);
      ctx.onBound?.(data);
    }
    const capabilityKey=ctx.agentProfile&&hash(JSON.stringify([ctx.agentProfile.build,ctx.agentProfile.toolCatalogHash,
      ctx.agentProfile.permissionProfile,ctx.codexAccess,ctx.protectProject,ctx.capabilityRequirements,
      ctx.agentProfile.workspace?.projectCli,ctx.agentProfile.model,ctx.agentProfile.thinking]));
    function delivered(){
      if(!pointer||!current||!ctx.agentProfile?.skill?.bundleHash)return;
      const saved=binding(cwd,composition,chat);
      if(saved?.session===current)saveJson(pointer,{...saved,skillBundleHash:ctx.agentProfile.skill.bundleHash,capabilityKey});
    }
    return {session,bound,release,delivered,restart,knownSkill:session&&previous?.skillBundleHash,knownCapabilities:!!session&&!!capabilityKey&&previous?.capabilityKey===capabilityKey};
  }catch(error){release();throw error;}
}
