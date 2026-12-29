import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {visibleProjectPath} from './agent-workspace-view.mjs';
import {hash,saveJson} from './files.mjs';
import {agentArguments,agentEnvironment,wslPath} from './agent-catalog.mjs';
import {callAgentBridge} from './agent-bridge-client.mjs';
import {stateDir} from './state.mjs';

export const AGENT_HOST_SCHEMA='vidbricks.agent-host.v1';
export const AGENT_HOST_CAPABILITIES='vidbricks.agent-host-capabilities.v1';
export const AGENT_RUN_SCHEMA='vidbricks.agent-run.v1';
export const capabilityFingerprint=value=>hash(JSON.stringify(value));

// Workspace manifests use POSIX relative paths on every platform. Keep these
// policy paths in the same form instead of letting path.join emit `\\` on
// Windows, otherwise Host metadata could leak into the project manifest.
const internalRoots=['.vidbricks/agent-host','.vidbricks/agent-turns','.vidbricks/turns'];
const internalRoot=internalRoots[0];
const isInternal=name=>internalRoots.some(root=>name===root||name.startsWith(root+'/'));
// Package managers create executable links and package links inside
// node_modules. They are runtime dependencies rather than project payload,
// so they must stay out of Host manifests and version snapshots. The files
// remain available to the spawned Runtime through the real workspace.
const isDependencyPath=name=>name.split('/').some(part=>part.toLowerCase()==='node_modules');
const cleanRelative=value=>{
  if(typeof value!=='string'||!value||value.includes('\\')||value.includes('\0')||path.isAbsolute(value))
    throw Error('Agent Host 只接受工作区相对路径');
  const normalized=path.posix.normalize(value).replace(/^\.\//,'');
  if(!normalized||normalized==='.'||normalized==='..'||normalized.startsWith('../')||normalized.includes('/../'))
    throw Error('Agent Host 路径越界');
  if(isInternal(normalized))throw Error('Agent Host 内部目录不可通过工作区接口访问');
  if(!visibleProjectPath(normalized))throw Error('Agent Host 路径不在工程视图内');
  return normalized;
};

function realRoot(root){
  if(typeof root!=='string'||!root.trim())throw Error('Agent Host 缺少工作区根目录');
  const resolved=fs.realpathSync(root);
  if(!fs.lstatSync(resolved).isDirectory())throw Error('Agent Host 工作区根目录不是目录');
  return resolved;
}

function storagePath(root,relative='',metadataRoot=root){
  const storage=path.join(metadataRoot,internalRoot);
  let part=metadataRoot;
  for(const name of [internalRoot.split('/'),relative.split(path.sep)].flat().filter(Boolean)){
    if(name==='.'||name==='..')throw Error('Agent Host 版本目录无效');
    part=path.join(part,name);
    if(fs.lstatSync(part,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Agent Host 版本目录禁止符号链接');
  }
  fs.mkdirSync(storage,{recursive:true,mode:0o700});
  return relative?path.join(storage,relative):storage;
}

function resolveWorkspacePath(root,relative,{create=false}={}){
  const name=cleanRelative(relative);
  const parts=name.split('/');
  let current=root;
  for(const [index,part] of parts.entries()){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(stat?.isSymbolicLink())throw Error('Agent Host 工作区禁止经过符号链接');
    if(stat&&index<parts.length-1&&!stat.isDirectory())throw Error('Agent Host 路径父级不是目录');
  }
  if(!create&& !fs.existsSync(current))throw Error('Agent Host 文件不存在 '+name);
  return {name,file:current};
}

function fileDigest(file){
  const input=fs.openSync(file,'r'),bytes=Buffer.allocUnsafe(256*1024),h=createHash('sha256');
  try{
    for(let n;(n=fs.readSync(input,bytes,0,bytes.length,null));)h.update(bytes.subarray(0,n));
    return h.digest('hex');
  }finally{fs.closeSync(input);}
}
function walk(root,directory='',rows=[],cache){
  const folder=directory?path.join(root,directory):root;
  if(!fs.existsSync(folder))return rows;
  let entries;
  try{entries=fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'));}
  catch(error){
    if(['EACCES','EPERM'].includes(error.code)){rows.push({path:directory?directory+'/':'',kind:'unreadable',issue:error.code});return rows;}
    throw error;
  }
  for(const entry of entries){
    const relative=directory?directory+'/'+entry.name:entry.name;
    if(relative==='.git'||relative.startsWith('.git/'))continue;
    if(isInternal(relative))continue;
    if(isDependencyPath(relative)||!visibleProjectPath(relative))continue;
    const file=path.join(root,relative);
    if(entry.isSymbolicLink())throw Error('Agent Host 工作区包含不受支持的符号链接 '+relative);
    if(entry.isDirectory()){
      rows.push({path:relative+'/',kind:'directory'});
      walk(root,relative,rows,cache);
    }else if(entry.isFile()){
      try{
        const stat=fs.statSync(file,{bigint:true});
        const stamp=[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/');
        const old=cache?.get(relative);
        const digest=old?.stamp===stamp?old.digest:fileDigest(file);
        if(cache&&(old||cache.size<8192))cache.set(relative,{stamp,digest});
        rows.push({path:relative,kind:'file',bytes:Number(stat.size),digest,mode:Number(stat.mode)&0o777});
      }catch(error){
        if(!['EACCES','EPERM'].includes(error.code))throw error;
        rows.push({path:relative,kind:'unreadable',issue:error.code});
      }
    }
  }
  return rows;
}

function manifest(root,cache){
  const entries=walk(root,'',[],cache);
  const files=entries.filter(row=>row.kind==='file');
  const directories=entries.filter(row=>row.kind==='directory').map(row=>row.path).sort();
  const inaccessible=entries.filter(row=>row.kind==='unreadable');
  return {schema:'vidbricks.agent-workspace.v1',root,files,directories,inaccessible,
    hash:hash(JSON.stringify({files,directories,inaccessible}))};
}

function copyFile(source,destination,mode){
  fs.mkdirSync(path.dirname(destination),{recursive:true,mode:0o700});
  const temp=destination+'.'+randomUUID()+'.tmp';
  try{
    fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
    if(mode!==undefined)fs.chmodSync(temp,mode);
    fs.renameSync(temp,destination);
  }finally{fs.rmSync(temp,{force:true});}
}

function snapshot(root,label,parent,cache,metadataRoot=root){
  const id=randomUUID(),folder=storagePath(root,path.join('versions',id),metadataRoot);
  fs.mkdirSync(path.join(folder,'files'),{recursive:true,mode:0o700});
  const view=manifest(root,cache);
  for(const file of view.files)copyFile(path.join(root,file.path),path.join(folder,'files',file.path),file.mode);
  const record={schema:'vidbricks.agent-host-version.v1',id,label,parent:parent??null,createdAt:new Date().toISOString(),workspace:view};
  saveJson(path.join(folder,'record.json'),record);
  return record;
}

function readSnapshot(root,id,metadataRoot=root){
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw Error('Agent Host 版本 ID 无效');
  const file=storagePath(root,path.join('versions',id,'record.json'),metadataRoot);
  if(!fs.existsSync(file))throw Error('Agent Host 版本不存在');
  const record=JSON.parse(fs.readFileSync(file,'utf8'));
  if(record.schema!=='vidbricks.agent-host-version.v1'||record.id!==id||!record.workspace?.hash)
    throw Error('Agent Host 版本记录损坏');
  const workspaceHash=hash(JSON.stringify({files:record.workspace.files??[],directories:record.workspace.directories??[],inaccessible:record.workspace.inaccessible??[]}));
  if(workspaceHash!==record.workspace.hash)throw Error('Agent Host 版本清单校验失败');
  return record;
}

function restore(root,record,beforeWrite,metadataRoot=root){
  // Validate every source before touching any live file.
  for(const row of record.workspace.files){
    const {name}=resolveWorkspacePath(root,row.path,{create:true});
    const source=storagePath(root,path.join('versions',record.id,'files',name),metadataRoot);
    if(!fs.lstatSync(source,{throwIfNoEntry:false})?.isFile()||fileDigest(source)!==row.digest)
      throw Error('Agent Host 版本文件损坏 '+name);
  }
  const expected=new Set(record.workspace.files.map(row=>row.path));
  const current=walk(root);
  for(const folder of record.workspace.directories??[])resolveWorkspacePath(root,folder.replace(/\/$/,''),{create:true});
  beforeWrite?.();
  for(const row of current.filter(item=>item.kind==='file')){
    if(!expected.has(row.path))fs.rmSync(path.join(root,row.path),{force:true});
  }
  const directories=new Set(record.workspace.directories??[]);
  for(const row of current.filter(item=>item.kind==='directory').sort((a,b)=>b.path.split('/').length-a.path.split('/').length)){
    if(directories.has(row.path))continue;
    const folder=path.join(root,row.path);
    if(fs.readdirSync(folder).length===0)fs.rmSync(folder,{recursive:true,force:true});
  }
  for(const folder of directories)fs.mkdirSync(path.join(root,folder),{recursive:true});
  for(const row of record.workspace.files){
    const source=storagePath(root,path.join('versions',record.id,'files',row.path),metadataRoot);
    if(!fs.existsSync(source)||fileDigest(source)!==row.digest)throw Error('Agent Host 版本文件损坏 '+row.path);
    copyFile(source,path.join(root,row.path),row.mode);
  }
}

function capabilitySnapshot(root,bridgeNames){
  return {
    schema:AGENT_HOST_CAPABILITIES,
    workspaceRoot:root,
    workspaceRead:true,
    workspaceWrite:true,
    shell:true,
    terminal:true,
    codeExecution:true,
    network:null,
    appBridge:true,
    appBridgeTransport:'loopback-bearer|file-bearer',
    appBridgeMethods:[...bridgeNames].sort(),
    versionSnapshot:true,
    versionRestore:true
  };
}

function sameSecret(actual,expected){
  if(typeof actual!=='string'||typeof expected!=='string')return false;
  const left=Buffer.from(actual),right=Buffer.from(expected);
  return left.length===right.length&&timingSafeEqual(left,right);
}

async function bodyJson(request,limit=256*1024){
  const chunks=[];let size=0;
  for await(const chunk of request){
    size+=chunk.length;
    if(size>limit)throw Error('App Bridge 请求过大');
    chunks.push(chunk);
  }
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('App Bridge 请求格式无效');
  return value;
}

function ensurePrivateDirectory(directory,strictRoot){
  const absolute=path.resolve(directory);
  if(!strictRoot){
    fs.mkdirSync(absolute,{recursive:true,mode:0o700});
    fs.chmodSync(absolute,0o700);
    return absolute;
  }
  const boundary=path.resolve(strictRoot);
  const relative=path.relative(boundary,absolute);
  if(relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('App Bridge 目录边界无效');
  let current=boundary;
  const boundaryStat=fs.lstatSync(current,{throwIfNoEntry:false});
  if(boundaryStat?.isSymbolicLink()||boundaryStat&&!boundaryStat.isDirectory())throw Error('工作区目录不可用');
  if(!boundaryStat)fs.mkdirSync(current,{recursive:true,mode:0o700});
  for(const part of relative.split(path.sep).filter(Boolean)){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(stat?.isSymbolicLink())throw Error('App Bridge 目录不能经过符号链接');
    if(stat&&!stat.isDirectory())throw Error('App Bridge 目录不是文件夹');
    if(!stat)fs.mkdirSync(current,{mode:0o700});
  }
  fs.chmodSync(absolute,0o700);
  return absolute;
}

async function openFileBridge(host,runId){
  const parents=[path.join(host.workspaceRoot,'.vidbricks','agent-turns'),path.join(stateDir,'bridges'),os.tmpdir()];
  let directory;
  for(const parent of parents){
    try{const strict=path.resolve(parent).startsWith(path.resolve(host.workspaceRoot)+path.sep);ensurePrivateDirectory(parent,strict?host.workspaceRoot:undefined);directory=fs.mkdtempSync(path.join(parent,'bridge-'));fs.chmodSync(directory,0o700);break;}catch{}
  }
  if(!directory)throw Error('当前沙箱没有可写的 App Bridge 临时目录');
  const requests=path.join(directory,'requests'),responses=path.join(directory,'responses');
  fs.mkdirSync(requests,{recursive:true,mode:0o700});
  fs.mkdirSync(responses,{recursive:true,mode:0o700});
  const token=randomBytes(32).toString('hex');
  const seen=new Set();
  let closed=false,busy=false;
  const processRequests=async()=>{
    if(closed||busy)return;
    busy=true;
    try{
      for(const name of fs.readdirSync(requests)){
        if(!name.endsWith('.json')||seen.has(name))continue;
        seen.add(name);
        const file=path.join(requests,name);
        let result;
        try{
          const stat=fs.lstatSync(file,{throwIfNoEntry:false});
          if(!stat?.isFile()||stat.size>256*1024){fs.rmSync(file,{force:true});throw Error('App Bridge 请求过大');}
          const body=JSON.parse(fs.readFileSync(file,'utf8'));
          fs.rmSync(file,{force:true});
          if(!sameSecret(body.token,token)||body.sessionId!==host.sessionId||body.runId!==runId)
            throw Error('App Bridge 未授权');
          result={ok:true,result:await host.appBridge.call(body.method,body.args??{})};
        }catch(error){result={ok:false,error:String(error.message??'App Bridge 调用失败').slice(0,900)};}
        const output=path.join(responses,name),temporary=output+'.tmp-'+randomUUID();
        try{fs.writeFileSync(temporary,JSON.stringify(result),{flag:'wx',mode:0o600});fs.renameSync(temporary,output);}
        finally{fs.rmSync(temporary,{force:true});}
      }
    }finally{busy=false;}
  };
  const timer=setInterval(()=>{processRequests().catch(()=>{});},25);timer.unref?.();
  return {schema:'vidbricks.app-bridge.v1',transport:'file-bearer',endpoint:pathToFileURL(directory).href,
    directory,token,sessionId:host.sessionId,runId,methods:host.appBridge.methods(),close:async()=>{
      if(closed)return;
      closed=true;clearInterval(timer);fs.rmSync(directory,{recursive:true,force:true});
    }};
}

async function openSecureBridge(host,runId){
  const token=randomBytes(32).toString('hex');
  const server=http.createServer(async(request,response)=>{
    const send=(status,value)=>{
      response.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      response.end(JSON.stringify(value));
    };
    if(request.method!=='POST'||request.url!=='/bridge')return send(405,{error:'App Bridge 请求无效'});
    const supplied=request.headers.authorization?.replace(/^Bearer\s+/i,'');
    if(!sameSecret(supplied,token))return send(401,{error:'App Bridge 未授权'});
    try{
      const body=await bodyJson(request);
      if(body.sessionId!==host.sessionId||body.runId!==runId)throw Error('App Bridge 会话无效');
      const result=await host.appBridge.call(body.method,body.args??{});
      return send(200,{ok:true,result});
    }catch(error){return send(400,{error:String(error.message??'App Bridge 调用失败').slice(0,900)});}
  });
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  }catch(error){
    // Managed desktop sandboxes may deny all local sockets. Keep the bridge
    // available through private file IPC so the whole Agent task can proceed.
    try{server.close();}catch{}
    if(['EPERM','EACCES','EADDRNOTAVAIL'].includes(error?.code))return openFileBridge(host,runId);
    throw error;
  }
  const address=server.address();
  if(!address||typeof address==='string')throw Error('App Bridge 无法绑定本机端口');
  let closed=false;
  const close=async()=>{
    if(closed)return;
    closed=true;
    server.closeAllConnections?.();
    await new Promise(resolve=>server.close(()=>resolve()));
  };
  return {schema:'vidbricks.app-bridge.v1',transport:'loopback-bearer',endpoint:`http://127.0.0.1:${address.port}/bridge`,token,sessionId:host.sessionId,runId,methods:host.appBridge.methods(),close};
}

function comparableRunSpec(spec){
  const copy=structuredClone(spec);
  delete copy.runId;delete copy.sessionId;delete copy.surface;delete copy.capabilityFingerprint;
  if(copy.appBridge){delete copy.appBridge.endpoint;delete copy.appBridge.directory;delete copy.appBridge.token;delete copy.appBridge.sessionId;delete copy.appBridge.runId;}
  return copy;
}

export function runSpecFingerprint(spec){
  if(!spec||typeof spec!=='object')throw Error('Agent RunSpec 无效');
  return hash(JSON.stringify(comparableRunSpec(spec)));
}

export function agentRunEnvironment(spec){
  const bridge=spec.appBridge??{};
  return {
    VIDBRICKS_AGENT_HOST_RUN_SPEC:JSON.stringify(spec),
    VIDBRICKS_AGENT_HOST_BRIDGE_URL:bridge.endpoint??'',
    VIDBRICKS_AGENT_HOST_BRIDGE_TRANSPORT:bridge.transport??'',
    VIDBRICKS_AGENT_HOST_BRIDGE_DIRECTORY:bridge.directory??'',
    VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN:bridge.token??'',
    VIDBRICKS_AGENT_HOST_SESSION:spec.sessionId,
    VIDBRICKS_AGENT_HOST_RUN_ID:spec.runId,
    VIDBRICKS_AGENT_HOST_WORKSPACE:spec.workspaceRoot
  };
}

function wslRunSpec(spec){
  const mapped=structuredClone(spec);
  for(const key of ['workspaceRoot','cwd','hostCwd']){
    try{mapped[key]=wslPath(mapped[key]);}catch{}
  }
  if(mapped.environment){
    for(const key of ['cwd','hostCwd'])try{mapped.environment[key]=wslPath(mapped.environment[key]);}catch{}
  }
  const bridge=mapped.appBridge;
  if(bridge?.transport==='file-bearer'){
    try{
      if(bridge.directory)bridge.directory=wslPath(bridge.directory);
      if(typeof bridge.endpoint==='string'&&bridge.endpoint.startsWith('file:'))
        bridge.endpoint=pathToFileURL(wslPath(fileURLToPath(bridge.endpoint))).href;
    }catch{}
  }
  return mapped;
}

export function assertRunSpec(spec){
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||spec.schema!==AGENT_RUN_SCHEMA)
    throw Error('Agent RunSpec schema 无效');
  for(const key of ['runId','sessionId','workspaceRoot','cwd','hostCwd','baseVersion'])
    if(typeof spec[key]!=='string'||!spec[key])throw Error('Agent RunSpec 缺少 '+key);
  if(!['internal','external'].includes(spec.surface))throw Error('Agent RunSpec surface 无效');
  if(!spec.runtime||typeof spec.runtime!=='object'||typeof spec.runtime.protocol!=='string')
    throw Error('Agent RunSpec runtime 无效');
  if(!Array.isArray(spec.runtime.args)||!spec.runtime.args.every(value=>typeof value==='string'))
    throw Error('Agent RunSpec runtime 参数无效');
  if(!spec.permissions||typeof spec.permissions!=='object')throw Error('Agent RunSpec 权限无效');
  if(!spec.appBridge||spec.appBridge.schema!=='vidbricks.app-bridge.v1'||
    !['loopback-bearer','file-bearer'].includes(spec.appBridge.transport)||
    typeof spec.appBridge.endpoint!=='string'||typeof spec.appBridge.token!=='string')
    throw Error('Agent RunSpec App Bridge 无效');
  if(!spec.skill||typeof spec.skill!=='object')throw Error('Agent RunSpec Skill 无效');
  if(!spec.environment||typeof spec.environment!=='object'||typeof spec.environment.path!=='string')
    throw Error('Agent RunSpec 环境无效');
  if(typeof spec.capabilityFingerprint!=='string')throw Error('Agent RunSpec 能力指纹缺失');
  return spec;
}

function executableArgs(entry,cwd,args){
  if(!entry?.command||typeof entry.command!=='string'||entry.command.includes('\0'))throw Error('Agent Runtime 启动器无效');
  return {command:entry.command,args:[...agentArguments(entry,cwd),...(args??[])].map(value=>{
    if(typeof value!=='string'||value.includes('\0'))throw Error('Agent Runtime 参数无效');
    return value;
  })};
}

function executeWorkspace(root,command,args=[],options={}){
  if(typeof command!=='string'||!command.trim()||command.includes('\0'))throw Error('工作区命令无效');
  if(!Array.isArray(args)||!args.every(value=>typeof value==='string'&&!value.includes('\0')))throw Error('工作区命令参数无效');
  const cwd=options.cwd===undefined?root:resolveWorkspacePath(root,options.cwd).file;
  const timeout=options.timeout===undefined?15000:options.timeout;
  const maxOutput=options.maxOutput===undefined?1024*1024:options.maxOutput;
  if(!Number.isSafeInteger(timeout)||timeout<1||timeout>120000)throw Error('工作区命令超时无效');
  if(!Number.isSafeInteger(maxOutput)||maxOutput<1||maxOutput>8*1024*1024)throw Error('工作区命令输出上限无效');
  let child;
  try{child=spawn(command,args,{cwd,env:{...process.env,...options.env},shell:false,windowsHide:true,detached:true,stdio:['ignore','pipe','pipe']});}
  catch(error){return Promise.reject(Error('工作区命令无法启动 '+error.message));}
  const stdout=[],stderr=[];let bytes=0,finished=false,timer;
  const signal=options.signal;
  return new Promise((resolve,reject)=>{
    const stop=reason=>{if(finished)return;finished=true;clearTimeout(timer);try{if(child.pid)process.kill(-child.pid,'SIGTERM');else child.kill('SIGTERM');}catch{try{child.kill('SIGTERM');}catch{}};setTimeout(()=>{try{if(child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}},500).unref?.();reject(reason);};
    const collect=(target,chunk)=>{
      bytes+=chunk.length;
      if(bytes>maxOutput)return stop(Error('工作区命令输出超过限制'));
      target.push(chunk);
    };
    child.stdout.on('data',chunk=>collect(stdout,chunk));
    child.stderr.on('data',chunk=>collect(stderr,chunk));
    child.once('error',error=>stop(Error('工作区命令无法启动 '+error.message)));
    child.once('close',(code,signalName)=>{
      if(finished)return;
      finished=true;clearTimeout(timer);
      resolve({code,signal:signalName,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8')});
    });
    timer=setTimeout(()=>stop(Error('工作区命令超时')),timeout);
    signal?.addEventListener('abort',()=>stop(signal.reason??Error('工作区命令已取消')),{once:true});
    if(signal?.aborted)stop(signal.reason??Error('工作区命令已取消'));
  });
}

export async function callAgentHostBridge(runSpec,method,args={},signal){
  return callAgentBridge(runSpec?.appBridge,method,args,signal);
}

export function createAgentHost({root,selection={},bridge={}}={}){
  const workspaceRoot=realRoot(root);
  let metadataRoot=workspaceRoot;
  try{
    fs.mkdirSync(path.join(workspaceRoot,internalRoot),{recursive:true,mode:0o700});
    fs.accessSync(path.join(workspaceRoot,internalRoot),fs.constants.W_OK);
  }catch{
    metadataRoot=path.join(stateDir,'hosts',hash(workspaceRoot));
    try{fs.mkdirSync(metadataRoot,{recursive:true,mode:0o700});}
    catch(error){throw Error('工程目录不可写，且无法创建 Agent 临时状态目录：'+(error.code??'权限错误'));}
  }
  const sessionId=randomUUID();
  const cache=new Map();
  const base=snapshot(workspaceRoot,'Agent Host 基础版本',null,cache,metadataRoot);
  const versions=new Map([[base.id,base]]);
  let currentVersion=base.id,pendingVersion;
  let closed=false,working=false;
  const activeRuntimes=new Set();
  const builtin={
    'workspace.describe':()=>({schema:'vidbricks.agent-workspace.v1',root:workspaceRoot,version:currentVersion,manifest:manifest(workspaceRoot,cache)}),
    'selection.get':()=>structuredClone(selection),
    'version.current':()=>({currentVersion,pendingVersion})
  };
  const bridgeNames=new Set([...Object.keys(builtin),...Object.keys(bridge)]);
  const ensureOpen=()=>{if(closed)throw Error('Agent Host 已关闭');};
  const workspace={
    root:workspaceRoot,
    list:({fresh=false}={})=>{ensureOpen();return manifest(workspaceRoot,fresh?undefined:cache);},
    readFile(relative,options={}){
      ensureOpen();
      const {file,name}=resolveWorkspacePath(workspaceRoot,relative);
      const data=fs.readFileSync(file);
      return options.encoding===null?data:data.toString(options.encoding??'utf8');
    },
    writeFile(relative,data){
      ensureOpen();
      const {file}=resolveWorkspacePath(workspaceRoot,relative,{create:true});
      if(fs.existsSync(file)&&fs.lstatSync(file).isDirectory())throw Error('Agent Host 不能覆盖目录');
      fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
      const value=Buffer.isBuffer(data)?data:Buffer.from(String(data));
      const temp=file+'.'+randomUUID()+'.tmp';
      try{fs.writeFileSync(temp,value,{flag:'wx',mode:fs.statSync(file,{throwIfNoEntry:false})?.mode??0o644});fs.renameSync(temp,file);}
      finally{fs.rmSync(temp,{force:true});}
      return {path:cleanRelative(relative),bytes:value.length,digest:hash(value)};
    },
    execute(command,args=[],options={}){
      ensureOpen();
      return executeWorkspace(workspaceRoot,command,args,options);
    }
  };
  const appBridge={
    async call(name,args={}){
      ensureOpen();
      if(typeof name!=='string'||!bridgeNames.has(name))throw Error('未知 App Bridge 方法 '+name);
      const handler=bridge[name]??builtin[name];
      return await handler(args,{sessionId,workspaceRoot,workspace,selection,currentVersion,pendingVersion});
    },
    methods:()=>[...bridgeNames].sort()
  };
  const createVersion=({label='Agent 工作版本',metadata={}}={})=>{
    ensureOpen();
    if(working)throw Error('Agent Host 正在登记版本');
    working=true;
    try{
      const record=snapshot(workspaceRoot,label,pendingVersion??currentVersion,cache,metadataRoot);
      if(metadata&&typeof metadata==='object'&&!Array.isArray(metadata)){
        record.agent=structuredClone(metadata);
        saveJson(storagePath(workspaceRoot,path.join('versions',record.id,'record.json'),metadataRoot),record);
      }
      versions.set(record.id,record);pendingVersion=record.id;return structuredClone(record);
    }finally{working=false;}
  };
  const restoreVersion=id=>{
    ensureOpen();
    if(working)throw Error('Agent Host 正在恢复版本');
    const record=versions.get(id)??readSnapshot(workspaceRoot,id,metadataRoot);
    working=true;
    let rollback;
    try{
      restore(workspaceRoot,record,()=>{
        rollback=snapshot(workspaceRoot,'恢复前的工作副本',pendingVersion??currentVersion,cache,metadataRoot);
      },metadataRoot);
      if(manifest(workspaceRoot).hash!==record.workspace.hash)throw Error('恢复后的工作区与快照不一致');
      currentVersion=record.id;pendingVersion=undefined;
      return structuredClone(record);
    }catch(error){
      if(rollback){
        try{restore(workspaceRoot,rollback,undefined,metadataRoot);}
        catch(recovery){throw new AggregateError([error,recovery],'恢复未完成，保留恢复前版本 '+rollback.id);}
      }
      throw error;
    }
    finally{working=false;}
  };
  const applyVersion=id=>{
    const record=restoreVersion(id);pendingVersion=undefined;return record;
  };
  const prepareRuntime=async({entry=null,ctx={},model,thinking,surface='internal'}={})=>{
    ensureOpen();
    const freeCreation=ctx.freeCreation===true;
    const runId=randomUUID();
    const bridgeTransport=await openSecureBridge(host,runId);
    let runSpec;
    try{
      const inheritedEnvironment=agentEnvironment(entry??{prefix:[],nativePath:[]},process.env,ctx.cwd??workspaceRoot);
      const injectedEnvironment=agentRunEnvironment({appBridge:{endpoint:bridgeTransport.endpoint,token:bridgeTransport.token,
        sessionId:bridgeTransport.sessionId,runId},sessionId,runId,workspaceRoot});
      runSpec={
        schema:AGENT_RUN_SCHEMA,
        runId,sessionId,surface,workspaceRoot,
        cwd:ctx.cwd??workspaceRoot,
        hostCwd:ctx.hostCwd??workspaceRoot,
        baseVersion:pendingVersion??currentVersion,
        selection:structuredClone(selection),
        runtime:{id:entry?.id??'agent-host',protocol:entry?.protocol??'exec',identity:entry?.identity??null,
          version:entry?.version??null,command:entry?.command??null,args:entry?.prefix??[]},
        model:model??null,thinking:thinking??null,
        mode:freeCreation?'free-creation':'vidbricks-project',
        // A raw free-creation run has no VidBricks project Skill. Keep the
        // explicit mode in the Host RunSpec so native and external clients
        // receive the same capability claim instead of a misleading default
        // Skill identity.
        skill:freeCreation
          ?{hash:null,bundleHash:null,source:'none'}
          :{hash:ctx.agentProfile?.skill?.hash??null,bundleHash:ctx.agentProfile?.skill?.bundleHash??null,
            source:'VidBricks default Skill'},
        environment:{path:inheritedEnvironment.PATH??inheritedEnvironment.Path??'',
          cwd:ctx.cwd??workspaceRoot,hostCwd:ctx.hostCwd??workspaceRoot,
          inheritedKeys:Object.keys(inheritedEnvironment).sort(),injectedKeys:Object.keys(injectedEnvironment).sort(),
          secretValuesOmitted:true},
        // Host facilities are not grants from a client's sandbox. The
        // negotiated policy is recorded separately after the handshake.
        permissions:entry?{source:'native',workspaceRead:null,workspaceWrite:null,shell:null,codeExecution:null,network:null}:
          {source:'host',workspaceRead:true,workspaceWrite:true,shell:true,codeExecution:true,network:null},
        appBridge:{schema:bridgeTransport.schema,transport:bridgeTransport.transport,endpoint:bridgeTransport.endpoint,
          ...(bridgeTransport.directory?{directory:bridgeTransport.directory}:{}),token:bridgeTransport.token,
          sessionId:bridgeTransport.sessionId,runId:bridgeTransport.runId,methods:bridgeTransport.methods}
      };
      runSpec.capabilityFingerprint=runSpecFingerprint(runSpec);
      assertRunSpec(runSpec);
    }catch(error){await bridgeTransport.close();throw error;}
    const runtime={
      runSpec,
      environment:agentRunEnvironment(runSpec),
      bridge:bridgeTransport,
      spawn(runtimeEntry,args=[],runtimeCtx={}){
        ensureOpen();
        const clientCwd=runtimeCtx.cwd??workspaceRoot;
        const hostCwd=runtimeCtx.hostCwd??workspaceRoot;
        const command=executableArgs(runtimeEntry,clientCwd,args);
        const childRunSpec=runtimeEntry?.wsl?wslRunSpec(runSpec):runSpec;
        const childEnvironment=runtimeEntry?.wsl?agentRunEnvironment(childRunSpec):runtime.environment;
        return spawn(command.command,command.args,{cwd:hostCwd,
          env:{...agentEnvironment(runtimeEntry,process.env,clientCwd),...childEnvironment,...runtimeCtx.env},
          shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
      },
      async close(){
        if(!activeRuntimes.delete(runtime))return;
        await bridgeTransport.close();
      }
    };
    activeRuntimes.add(runtime);
    return runtime;
  };
  const attach=surface=>({
    surface,
    workspace,
    appBridge,
    capabilities:()=>capabilitySnapshot(workspaceRoot,bridgeNames),
    prepareRuntime:options=>prepareRuntime({...options,surface}),
    createVersion,
    restoreVersion,
    applyVersion,
    sessionId
  });
  const host={
    schema:AGENT_HOST_SCHEMA,sessionId,workspaceRoot,workspace,appBridge,baseVersion:structuredClone(base),
    attach,
    capabilities:()=>capabilitySnapshot(workspaceRoot,bridgeNames),
    prepareRuntime,
    createVersion,restoreVersion,applyVersion,
    state:()=>({sessionId,currentVersion,pendingVersion,workspace:manifest(workspaceRoot)}),
    async close(){
      if(closed)return;
      closed=true;
      await Promise.all([...activeRuntimes].map(runtime=>runtime.close()));
    }
  };
  return host;
}

export async function capabilitySmokeTest(host){
  if(!host||typeof host.attach!=='function')throw Error('Agent Host smoke test 参数无效');
  const internal=host.attach('internal'),external=host.attach('external');
  const probe='work/vidbricks-agent-host-smoke-'+host.sessionId+'.txt';
  const bridgeFile='work/vidbricks-agent-host-bridge-'+host.sessionId+'.json';
  const baseHash=host.workspace.list().hash;
  const result={schema:'vidbricks.agent-host-smoke.v1',checks:{}};
  const fixtureEntry={id:'agent-host-smoke',protocol:'exec',identity:'agent-host-smoke',command:process.execPath,prefix:[],nativePath:[]};
  const internalRuntime=await internal.prepareRuntime({entry:fixtureEntry});
  const externalRuntime=await external.prepareRuntime({entry:fixtureEntry});
  const runRuntime=(runtime,source)=>new Promise((resolve,reject)=>{
    const child=runtime.spawn(fixtureEntry,['--input-type=module','-e',source],{cwd:host.workspaceRoot,hostCwd:host.workspaceRoot});
    const stdout=[],stderr=[];
    child.stdout.on('data',chunk=>stdout.push(chunk));
    child.stderr.on('data',chunk=>stderr.push(chunk));
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code,signal,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8')}));
  });
  const bridgeModule=new URL('./agent-bridge-client.mjs',import.meta.url).href;
  const bridgeScript=runtime=>`const {callAgentBridge}=await import(${JSON.stringify(bridgeModule)});const body=await callAgentBridge({transport:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TRANSPORT,endpoint:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_URL,directory:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_DIRECTORY,token:process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN,sessionId:process.env.VIDBRICKS_AGENT_HOST_SESSION,runId:process.env.VIDBRICKS_AGENT_HOST_RUN_ID},'selection.get',{});const bridgeFs=(await import('node:fs')).default;bridgeFs.writeFileSync(${JSON.stringify(bridgeFile)},JSON.stringify(body));console.log(process.cwd());`;
  try{
    const internalRun=await runRuntime(internalRuntime,`const fs=(await import('node:fs')).default;fs.mkdirSync('work',{recursive:true});fs.writeFileSync(${JSON.stringify(probe)},'来自内部 Runtime');${bridgeScript(internalRuntime)}`);
    result.checks.internalRuntimeStarted=internalRun.code===0;
    result.checks.terminalExecution=internalRun.code===0;
    result.checks.codeExecution=internalRun.code===0&&internal.workspace.readFile(probe)==='来自内部 Runtime';
    result.checks.internalRuntimeCwd=internalRun.stdout.trim()===host.workspaceRoot;
    result.checks.secureBridge=JSON.stringify(JSON.parse(fs.readFileSync(path.join(host.workspaceRoot,bridgeFile),'utf8')))==JSON.stringify(await internal.appBridge.call('selection.get'));
    const externalRun=await runRuntime(externalRuntime,`const fs=(await import('node:fs')).default;if(fs.readFileSync(${JSON.stringify(probe)},'utf8')!=='来自内部 Runtime')throw Error('shared workspace read failed');fs.writeFileSync(${JSON.stringify(probe)},'来自外部 Runtime');${bridgeScript(externalRuntime)}`);
    result.checks.externalRuntimeStarted=externalRun.code===0;
    result.checks.sharedWorkspaceRead=externalRun.code===0;
    result.checks.sharedWorkspaceWrite=internal.workspace.readFile(probe)==='来自外部 Runtime';
    result.checks.sharedAppBridge=JSON.stringify(JSON.parse(fs.readFileSync(path.join(host.workspaceRoot,bridgeFile),'utf8')))==JSON.stringify(await external.appBridge.call('selection.get'));
    result.checks.sharedCapabilities=capabilityFingerprint(internal.capabilities())===capabilityFingerprint(external.capabilities());
    result.checks.sharedRunSpec=internalRuntime.runSpec.capabilityFingerprint===externalRuntime.runSpec.capabilityFingerprint;
    result.capabilityFingerprint=capabilityFingerprint(internal.capabilities());
    result.runSpecFingerprint=internalRuntime.runSpec.capabilityFingerprint;
    const invalid={...internalRuntime.runSpec,appBridge:{...internalRuntime.runSpec.appBridge,token:'0'.repeat(64)}};
    try{await callAgentHostBridge(invalid,'selection.get');result.checks.invalidBridgeRejected=false;}catch{result.checks.invalidBridgeRejected=true;}
    const version=external.createVersion({label:'Agent Host smoke test'});
    result.versionId=version.id;
    result.checks.versionCaptured=version.workspace.hash===host.workspace.list().hash;
    host.restoreVersion(host.baseVersion.id);
    result.checks.restored=host.workspace.list().hash===baseHash&&(!fs.existsSync(path.join(host.workspaceRoot,probe))&&!fs.existsSync(path.join(host.workspaceRoot,bridgeFile)));
    result.checks.baseVersionIntact=host.baseVersion.workspace.files.every(file=>{
      const target=path.join(host.workspaceRoot,file.path);
      return fs.existsSync(target)&&hash(fs.readFileSync(target))===file.digest;
    });
    result.passed=Object.values(result.checks).every(Boolean);
    if(!result.passed)throw Error('Agent Host smoke test 未通过');
    return result;
  }finally{
    await internalRuntime.close();
    await externalRuntime.close();
  }
}
