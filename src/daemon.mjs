import {checkpointBytes,projectBytes} from './project-size.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once,EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {legacyPackage} from './legacy-identity.mjs';
import {createHub} from './app-hub.mjs';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {saveJson, readJson} from './files.mjs';
import {daemonFile, history, liveDaemon, port, projects, protocol, recover, registerProject, stateDir} from './state.mjs';
import {makeJobs} from './jobs.mjs';
import {agentAction} from './agents.mjs';
import {readRefinement, saveRefinement} from './refine-store.mjs';
import {suggestRefinement} from './refine-ai.mjs';
import {checkProjectContent, readProjectManifest} from './content-project.mjs';

const adminToken = randomBytes(32).toString('hex');
const studios = new Map();
const hub=createHub(studios);
const starting = new Map();
const jobs = makeJobs();
const leases = new Map();
const browserOrigins = studioPort => [`http://localhost:${studioPort}`, `http://127.0.0.1:${studioPort}`];
const entry = fileURLToPath(new URL('../bin.mjs', import.meta.url));
const checkedProject = (index, id) => {
  if (typeof id !== 'string' || !Object.hasOwn(index, id)) throw Error('找不到项目');
  return index[id];
};
let bound=0;
let transport='loopback-http';
let fileBridge;
const matches = (a, b) => typeof a === 'string' && a.length === b.length && Buffer.byteLength(a) === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function studioInfo(binding, composition, session) {
  const url = new URL(`http://127.0.0.1:${binding.port}`);
  if (typeof composition === 'string' && /^[\w-]{1,160}$/.test(composition)) url.searchParams.set('composition',composition);
  const fragment = new URLSearchParams({'vidbricks': binding.token});
  if (session) fragment.set('session', session);
  url.hash = fragment.toString();
  return {url: url.href};
}

async function openProject(project, composition, session) {
  if (session && !history(project.id).some(item => item.id === session)) throw Error('找不到原会话');
  const existing = [...studios.values()].find(studio => studio.project.id === project.id && studio.ready && (!studio.internal || studio.browserUrl));
  if (existing) {
    if(existing.internal&&existing.browserUrl){
      const url=new URL(existing.browserUrl);
      if(typeof composition==='string'&&/^[\w-]{1,160}$/.test(composition))url.searchParams.set('composition',composition);
      return {url:url.href,internal:true,transport:'file-bearer'};
    }
    return studioInfo(existing, composition, session);
  }
  if (!starting.has(project.id)) {
    const child = spawn(process.execPath, [entry, 'studio', ...project.args, '--no-open'], {cwd: project.root, stdio: 'ignore', windowsHide: true});
    const ready = new Promise((resolve, reject) => {
      const stop = error => { clearInterval(poll); clearTimeout(timeout); reject(error); };
      const poll = setInterval(() => {
        const binding = [...studios.values()].find(studio => studio.project.id === project.id && studio.ready);
        if (binding) { clearInterval(poll); clearTimeout(timeout); resolve(binding); }
      }, 200);
      const timeout = setTimeout(() => { child.kill(); stop(Error('VidBricks 启动超时')); }, 20_000);
      child.once('error', stop);
      child.once('exit', () => stop(Error('无法启动原项目，请在项目目录重新运行 VidBricks 启动命令')));
    });
    starting.set(project.id, ready);
    void ready.finally(() => starting.delete(project.id)).catch(() => {});
  }
  return studioInfo(await starting.get(project.id), composition, session);
}

async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') throw Error('需要 application/json');
  const chunks = [];
  // Sync replies now carry both the draft manifest and its refinement.
  const limit = req.url==='/refine/sync'?checkpointBytes:
    ['/admin/app','/refine/save'].includes(req.url)?projectBytes+200_000:
    req.url==='/refine/suggest'?4_200_000:64_000;
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw Error('请求过大');
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('请求格式无效');
  return body;
}

const handleRequest = async (req, res) => {
  const origin = req.headers.origin;
  const cors = origin && [...studios.values()].some(binding => browserOrigins(binding.port).includes(origin))
    ? {'Access-Control-Allow-Origin': origin, Vary: 'Origin'} : {};
  const send = (status, data, headers = {}) => {
    res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors, ...headers});
    res.end(data === undefined ? undefined : JSON.stringify(data));
  };
  if (transport==='loopback-http' && req.headers.host !== `127.0.0.1:${bound}`) return send(403, {error: '本机连接无效'});
  if (req.method === 'OPTIONS' && cors['Access-Control-Allow-Origin']) {
    return send(204, undefined, {'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST'});
  }
  if (req.method !== 'POST') return send(405, {error: '请求方法无效'});
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  try {
    if (!origin && (matches(token, adminToken)||(transport==='file-bearer'&&fileBridge&&matches(token,fileBridge.token)))) {
      const body = await readBody(req);
      if(req.url==='/admin/open-chat')return send(200,await openProject(checkedProject(projects(),body.project),body.composition));
      if(req.url==='/admin/app'){
        const cancel=new AbortController();
        res.once('close',()=>cancel.abort());
        return send(200,await hub.dispatch(body,cancel.signal));
      }
      if (req.url === '/admin/ping') return send(200, {protocol, pid: process.pid});
      if (req.url === '/admin/register') {
        const internal=body.internal===true;
        if (!Number.isInteger(body.port) || (internal?body.port!==0:body.port<1024||body.port>65535) || !Array.isArray(body.args) || !body.args.every(arg => typeof arg === 'string')) throw Error('VidBricks 注册参数无效');
        const project = registerProject(body.root, body.args);
        const studioToken = randomBytes(32).toString('hex');
        studios.set(studioToken, {token: studioToken, project, port: body.port, executable: body.executable, agent:body.agent,
          internal,lease:typeof body.lease==='string'&&leases.has(body.lease)?body.lease:undefined, ready: false});
        return send(200, studioInfo(studios.get(studioToken)));
      }
      if (req.url === '/admin/ready') {
        const binding = studios.get(body.token);
        if (!binding) throw Error('VidBricks 连接已过期');
        binding.ready = true;
        if(typeof body.browserUrl==='string')binding.browserUrl=body.browserUrl;
        return send(200, {ok: true});
      }
      if (req.url === '/admin/agent-sync') {
        if(typeof body.studioToken!=='string'||!body.body||typeof body.body!=='object')throw Error('VidBricks 内部编辑器请求无效');
        const binding=studios.get(body.studioToken);
        if(!binding||!binding.internal)throw Error('VidBricks 内部编辑器连接已过期');
        return send(200,hub.poll(binding,body.body));
      }
      if (req.url === '/admin/unregister') {
        jobs.disconnect(studios.get(body.token));
        studios.delete(body.token);
        return send(200, {ok: true});
      }
      if (req.url === '/admin/lease') {
        if(body.action==='acquire') {
          if(!Number.isInteger(body.pid)||body.pid<=0)throw Error('后台租约进程无效');
          const lease=randomBytes(32).toString('hex');
          leases.set(lease,{pid:body.pid});leaseManaged=true;startLeaseMonitor();
          return send(200,{token:lease});
        }
        if(body.action==='release') {
          const lease=leases.get(body.lease);
          if(!lease||lease.pid!==body.pid)throw Error('后台租约无效');
          leases.delete(body.lease);
          for(const [studioToken,binding] of studios)
            if(binding.lease===body.lease){jobs.disconnect(binding);studios.delete(studioToken);}
          send(200,{ok:true});stopIfIdle();return;
        }
        throw Error('后台租约操作无效');
      }
      if (req.url === '/admin/stop') {
        if (jobs.tasks(projects()).length) throw Error('还有任务正在运行');
        if(leases.size||[...studios.values()].some(binding=>binding.lease))throw Error('还有编辑器正在运行，请先关闭编辑器');
        send(200, {ok: true});
        shutdownDaemon();
        return;
      }
    }
    const binding = studios.get(token);
    if (!binding || !browserOrigins(binding.port).includes(origin)) return send(401, {error: 'VidBricks 连接已过期，请从启动命令重新打开'});
    const {project, executable, agent} = binding;
    const body = await readBody(req);
    const index = projects();
    const destination = body.project ? checkedProject(index, body.project) : project;
    switch (req.url) {
      case '/refine/sync':return send(200,hub.poll(binding,body));
      case '/state': return send(200, {
        current: project.id,
        projects: Object.values(index).map(({id, name, root}) => ({id, name, root})),
        history: body.all === true
          ? Object.values(index).flatMap(item => history(item.id).map(session => ({...session, projectId: item.id})))
          : history(destination.id),
        tasks: jobs.tasks(index),questions:jobs.questions(binding),
      });
      case '/refine/read': {
        const refinement = readRefinement(project.root);
        const manifest = refinement && readProjectManifest(project.root);
        if (manifest) checkProjectContent(project.root, manifest);
        const catalog = manifest?.compositions?.map(scene => scene.layerVersion===1 ? scene : ({id: scene.id,
          objects: (scene.objects ?? []).filter(object => object.content).map(({id, content}) => ({id, content}))}));
        return send(200, refinement && {...refinement, catalog});
      }
      case '/refine/suggest': {
        const cancel = new AbortController();
        const onClose = () => cancel.abort();
        res.once('close', onClose);
        try {
          const suggestion = await suggestRefinement({root: project.root, executable, body:{agent,...body},
            signal:cancel.signal,review:proposal=>jobs.review(project,proposal)});
          if (!res.destroyed) return send(200, suggestion);
          return;
        } finally { res.off('close', onClose); }
      }
      case '/refine/save':
        if (jobs.tasks({[project.id]: project}).length) throw Error('请等当前项目的 Agent 任务结束后再保存精修');
        return send(200, saveRefinement(project.root, body));
      case '/agents': return send(200,await agentAction({directory:project.root,executable,agent},{...body,action:body.action??'agents'}));
      case '/models': return send(200,await agentAction({directory:project.root,executable,agent},{agent:body.agent,agentIdentity:body.agentIdentity,action:'models'}));
      case '/open': return send(200, await openProject(destination, body.composition, body.session));
      case '/submit': return send(200, jobs.submit(project, executable, {agent,...body},body.interactive===true?binding:undefined));
      case '/answer': return send(200,jobs.answer(binding,body));
      case '/cancel': return send(200, jobs.stop(destination, body.job));
      case '/proposal': return send(200, jobs.proposal(destination, body.job));
      case '/apply':
        if (destination.id !== project.id) throw Error('请切回任务原项目后应用修改');
        return send(200, jobs.apply(project, body.job, body.reverse === true));
      default: return send(404, {error: '未知操作'});
    }
  } catch (error) {
    if (!res.destroyed && !res.headersSent) send(400, {error: error.message || '操作失败'});
  }
};
const server = http.createServer(handleRequest);
let leaseManaged=false;
let leaseTimer;
let stopping=false;
const processAlive=pid=>{
  if(!Number.isInteger(pid)||pid<=0)return false;
  try { process.kill(pid,0); return true; }
  catch(error) { return error?.code==='EPERM'; }
};
const stopIfIdle=()=>{
  if(!leaseManaged||leases.size||studios.size)return;
  try { if(jobs.tasks(projects()).length)return; } catch { return; }
  shutdownDaemon();
};
const pruneLeases=()=>{
  for(const [token,lease] of leases)if(!processAlive(lease.pid)){
    leases.delete(token);
    for(const [studioToken,binding] of studios)
      if(binding.lease===token){jobs.disconnect(binding);studios.delete(studioToken);}
  }
  stopIfIdle();
};
function shutdownDaemon(){
  if(stopping)return;
  stopping=true;
  if(leaseTimer)clearInterval(leaseTimer);
  const finish=()=>process.exit(0);
  if(server.listening)server.close(finish);
  else {
    setTimeout(()=>{
      fileBridge?.close();
      try { if(readJson(daemonFile).pid===process.pid)fs.rmSync(daemonFile,{force:true}); } catch {}
      finish();
    },250);
  }
}
function startLeaseMonitor(){
  if(leaseTimer)return;
  leaseTimer=setInterval(pruneLeases,1000);
  leaseTimer.unref?.();
}

class FileResponse extends EventEmitter {
  constructor(){super();this.destroyed=false;this.headersSent=false;this.statusCode=200;this.headers={};this.body='';}
  writeHead(status,headers={}){this.statusCode=status;this.headers={...headers};this.headersSent=true;return this;}
  end(value=''){this.body=Buffer.isBuffer(value)?value.toString('utf8'):String(value??'');this.headersSent=true;this.emit('finish');return this;}
}
function startFileBridge(){
  const directory=path.join(stateDir,'daemon-bridge');
  fs.rmSync(directory,{recursive:true,force:true});
  const requests=path.join(directory,'requests'),responses=path.join(directory,'responses');
  fs.mkdirSync(requests,{recursive:true,mode:0o700});fs.mkdirSync(responses,{recursive:true,mode:0o700});
  const token=randomBytes(32).toString('hex');let closed=false,busy=false;
  const processRequests=async()=>{
    if(closed||busy)return;busy=true;
    try{
      for(const name of fs.readdirSync(requests)){
        if(!name.endsWith('.json'))continue;
        const file=path.join(requests,name),stat=fs.lstatSync(file,{throwIfNoEntry:false});
        if(!stat?.isFile())continue;
        let result;
        try{
          if(stat.size>256*1024)throw Error('请求过大');
          const body=JSON.parse(fs.readFileSync(file,'utf8'));fs.rmSync(file,{force:true});
          if(!matches(body.token,token))throw Error('后台连接未授权');
          const request=Readable.from([Buffer.from(body.body??'','utf8')]);
          request.method=body.method??'POST';request.url=body.url??'/admin/ping';request.headers=body.headers??{};
          const response=new FileResponse();await handleRequest(request,response);
          result={ok:true,status:response.statusCode,headers:response.headers,body:response.body};
        }catch(error){result={ok:false,error:String(error.message??error).slice(0,900)};fs.rmSync(file,{force:true});}
        const output=path.join(responses,name),temporary=output+'.tmp-'+randomBytes(8).toString('hex');
        try{fs.writeFileSync(temporary,JSON.stringify(result),{flag:'wx',mode:0o600});fs.renameSync(temporary,output);}finally{fs.rmSync(temporary,{force:true});}
      }
    }finally{busy=false;}
  };
  const timer=setInterval(()=>{processRequests().catch(()=>{});},25);
  return {directory,token,close(){if(closed)return;closed=true;clearInterval(timer);fs.rmSync(directory,{recursive:true,force:true});}};
}

fs.mkdirSync(stateDir, {recursive: true, mode: 0o700});
async function listen(requested) {
  server.listen(requested,'127.0.0.1');
  await once(server,'listening');
}

function conflictType() {
  // Read the old marker only for diagnostics. Never send its credentials to
  // whoever occupies the port, or interfere with a running legacy project.
  try {
    const old=liveDaemon(path.join(os.homedir(),'.'+legacyPackage,'daemon.json'));
    if (old && (old.port ?? 43823)===port && old.protocol<protocol) return 'legacy';
  } catch { /* A legacy directory may be inaccessible. */ }
  return 'occupied';
}

let conflict;
try {
  await listen(port);
  bound=server.address().port;
} catch (error) {
  if (!['EADDRINUSE','EACCES','EPERM','EADDRNOTAVAIL'].includes(error.code)) throw error;
  conflict=conflictType();
  console.error('VidBricks',error.code,port,conflict);
  try { await listen(0); bound=server.address().port; }
  catch (fallback) {
    if(!['EPERM','EADDRNOTAVAIL','EACCES'].includes(fallback?.code))throw fallback;
    transport='file-bearer';fileBridge=startFileBridge();bound=0;
  }
}
if(!bound&&transport==='loopback-http'){transport='file-bearer';fileBridge=startFileBridge();}
if (conflict) console.error('VidBricks fallback port',bound);
recover();
// A reader may briefly hold the previous marker open during replacement.
for(let attempt=0;;attempt++){
  try{
    saveJson(daemonFile,{pid:process.pid,token:transport==='file-bearer'?fileBridge.token:adminToken,protocol,port:bound,preferredPort:port,conflict,transport,...fileBridge?{directory:fileBridge.directory}:{} });
    break;
  }catch(error){
    if(error.syscall!=='rename'||!['EBUSY','EACCES','EPERM'].includes(error.code)||attempt>=5)throw error;
    await delay(25*(attempt+1));
  }
}
server.on('close', () => {
  try { if (readJson(daemonFile).pid === process.pid) fs.rmSync(daemonFile, {force: true}); }
  catch { /* Startup may not have reached registration. */ }
});
