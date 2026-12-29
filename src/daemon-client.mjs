import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {daemonFile, daemonEndpoint, liveDaemon, protocol, stateDir} from './state.mjs';

const logFile = path.join(stateDir,'daemon.log');
const ui = (zh,en) => process.env.VIDBRICKS_LANGUAGE==='en' ? en : zh;
function cleanupStaleDaemonState() {
  if(!fs.existsSync(daemonFile))return;
  let info;
  try { info=JSON.parse(fs.readFileSync(daemonFile,'utf8')); }
  catch { return; }
  if(!Number.isSafeInteger(info?.pid)||info.pid<=0)return;
  try { process.kill(info.pid,0); return; }
  catch(error) { if(error?.code==='EPERM')return; }
  const fallback=path.resolve(stateDir,'daemon-bridge');
  const candidate=typeof info.directory==='string'?path.resolve(info.directory):fallback;
  const stateRoot=path.resolve(stateDir)+path.sep;
  if(candidate===fallback||candidate.startsWith(stateRoot))fs.rmSync(candidate,{recursive:true,force:true});
  fs.rmSync(daemonFile,{force:true});
}
function failure(zh,en) {
  return Object.assign(Error(ui(zh,en)), {startup:true});
}


const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const transientConnection=error=>['ECONNREFUSED','ECONNRESET','EPIPE','UND_ERR_SOCKET'].includes(error?.cause?.code??error?.code);
async function fileStage(info,action,body={},signal){
  if(typeof info?.directory!=='string'||!info.token)throw Error('后台文件通道信息无效');
  const requests=path.join(info.directory,'requests'),responses=path.join(info.directory,'responses');
  const id=randomUUID(),name=id+'.json',request=path.join(requests,name),response=path.join(responses,name),temporary=request+'.tmp-'+randomUUID();
  try{
    fs.writeFileSync(temporary,JSON.stringify({token:info.token,method:'POST',url:'/admin/'+action,headers:{host:'127.0.0.1:0','content-type':'application/json',authorization:'Bearer '+info.token},body:JSON.stringify(body)}),{flag:'wx',mode:0o600});
    fs.renameSync(temporary,request);
    const deadline=Date.now()+(action==='app'?95_000:5_000);
    for(;;){
      signal?.throwIfAborted();
      if(Date.now()>deadline)throw Error('后台文件通道响应超时');
      if(!fs.existsSync(info.directory))throw Error('后台文件通道已关闭');
      if(fs.existsSync(response)){
        const result=JSON.parse(fs.readFileSync(response,'utf8'));
        fs.rmSync(response,{force:true});
        if(!result.ok)throw Error(result.error||'后台请求失败');
        const value=result.body?JSON.parse(result.body):undefined;
        if(result.status>=400)throw Error(value?.error||'后台请求失败');
        return value;
      }
      await sleep(25);
    }
  }finally{fs.rmSync(temporary,{force:true});fs.rmSync(request,{force:true});fs.rmSync(response,{force:true});}
}

function reportStartup(message) {
  if (process.connected) process.send({startup:message},()=>{});
  else console.error(message);
}

export async function stage(info,action,body={},options={}) {
  if(info?.transport==='file-bearer')return fileStage(info,action,body,options.signal);
  const res = await fetch(daemonEndpoint(info)+'/admin/'+action, {
    method:'POST', redirect:'error', headers:{Authorization:'Bearer '+info.token,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(2500)
  });
  const data=await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}

export async function acquireDaemonLease(info) {
  let current=info,result;
  for(let attempt=0;;attempt++){
    try {
      result=await stage(current,'lease',{action:'acquire',pid:process.pid});
      break;
    } catch(error) {
      if(!transientConnection(error)||attempt>=2)throw error;
      await sleep(100*(attempt+1));
      current=await daemon();
      Object.assign(info,current);
    }
  }
  if(!/^[a-f0-9]{64}$/.test(result?.token??''))throw Error('后台租约响应无效');
  let released=false;
  return {
    token:result.token,
    async release(){
      if(released)return;
      released=true;
      await stage(current,'lease',{action:'release',lease:result.token,pid:process.pid}).catch(()=>{});
    }
  };
}

export async function probe(allowOlder=false) {
  const info=liveDaemon(daemonFile);
  if (!info) return null;
  let reply;
  try {
    reply=await stage(info,'ping');
  } catch (error) {
    if (error.cause?.code==='ECONNREFUSED') return null;
    throw failure('本机后台未正常响应。请保存工作后重启 VidBricks。','The local service is unresponsive. Save your work and restart VidBricks.');
  }
  if (reply.pid!==info.pid) throw failure('后台进程与记录不符，请重新登录系统后再试。','Local service identity mismatch. Sign out and back in, then retry.');
  if (!allowOlder && reply.protocol!==protocol) throw failure(
    '旧版后台正在使用同一数据目录。请保存所有工程后运行 vidbricks stop，或重新登录系统。',
    'An older service is using the same data folder. Save all projects and run vidbricks stop, or sign out and back in.');
  return info;
}

function announce(info) {
  if (info.conflict) {
    const legacy=info.conflict==='legacy';
    reportStartup(ui(
      (legacy?'检测到旧版后台':'本机端口 '+info.preferredPort+' 不可用')+'，已自动改用端口 '+info.port+'。',
      (legacy?'Older service detected':'Local port '+info.preferredPort+' unavailable')+'. Switched to port '+info.port+'.'));
  }
  return info;
}

// Windows can briefly deny access to a directory while another handle to
// the same startup lock is closing. Retry only the contested filesystem work.
const sharingError=error=>['EPERM','EACCES','EBUSY'].includes(error.code);
async function releaseLock(lock,owner) {
  for(const remove of [()=>fs.unlinkSync(path.join(lock,owner)),()=>fs.rmdirSync(lock)]){
    for(let attempt=0;;attempt++){
      try { remove(); break; }
      catch(error){
        // A concurrent cleaner may have freed the old lock. Never touch a replacement.
        if(['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))return;
        if(!sharingError(error)||attempt>=5)throw error;
        await delay(50);
      }
    }
  }
}

// Serialize first launch per data directory. Two apps racing for the preferred
// port must not both recover jobs and publish different fallback addresses.
async function connect() {
  const existing=await probe();
  if (existing) return existing;
  cleanupStaleDaemonState();
  fs.mkdirSync(stateDir,{recursive:true,mode:0o700});
  const lock=path.join(stateDir,'daemon.start');
  // Publish a nonempty directory atomically. A concurrent stale-lock
  // cleaner can only remove the marker it observed, never a new owner.
  const owner='owner-'+randomUUID();
  const pending=fs.mkdtempSync(lock+'-');
  const deadline=Date.now()+15000;
  try {
    fs.writeFileSync(path.join(pending,owner),'',{flag:'wx'});
    for (;;) {
      try{
        const stat=fs.lstatSync(lock,{throwIfNoEntry:false});
        if(!stat){ fs.renameSync(pending,lock); break; }
        if(stat.isDirectory()&&Date.now()-stat.mtimeMs>30000){
          const names=fs.readdirSync(lock);
          if(names.length===1&&/^owner-[a-f0-9-]{36}$/.test(names[0])){
            const marker=path.join(lock,names[0]);
            if(Date.now()-fs.lstatSync(marker).mtimeMs>30000)fs.unlinkSync(marker);
          }
          fs.rmdirSync(lock);
          continue;
        }
      }catch(error){
        if(sharingError(error)){
          if(Date.now()>deadline)throw error;
        }else if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))throw error;
      }
      if(Date.now()>deadline)throw failure('后台正在启动，请稍后重试。','The local service is starting. Retry shortly.');
      await delay(100);
    }
  }catch(error){
    fs.rmSync(pending,{recursive:true,force:true,maxRetries:3});
    throw error;
  }
  try {
    const running=await probe();
    if (running) return running;
    const log=fs.openSync(logFile,'a',0o600);
    let child,failed=false;
    try {
      child=spawn(process.execPath,[fileURLToPath(new URL('./daemon.mjs',import.meta.url))],
        {detached:true,stdio:['ignore',log,log],windowsHide:true});
      child.once('error',()=>{failed=true;});
      child.unref();
    } finally { fs.closeSync(log); }
    for (let i=0;i<100;i++) {
      await delay(100);
      if (failed || child.exitCode!==null || child.signalCode) break;
      const info=await probe();
      if (info) return announce(info);
    }
    if (child.exitCode===2) throw failure(
      '无法绑定本机端口，自动切换端口也失败。请检查本机网络权限。\n'+logFile,
      'Could not bind the preferred or fallback port. Check local network permissions.\n'+logFile);
    throw failure('本机后台启动失败，请查看日志。\n'+logFile,'Local service failed to start. Check the log.\n'+logFile);
  } finally {
    await releaseLock(lock,owner);
  }
}

export async function daemon() {
  try { return await connect(); }
  catch (e) {
    if (e.startup) throw e;
    const detail=e.code?' ('+[e.syscall,e.code].filter(Boolean).join(' ')+')':'';
    throw failure('无法启动本机后台，请检查数据目录及读写权限。'+detail+'\n'+stateDir,
      'Cannot start local service. Check the data folder and permissions.'+detail+'\n'+stateDir);
  }
}
