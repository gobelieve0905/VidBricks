import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {hash, readJson, saveJson} from './files.mjs';

function chooseStateDir(){
  const configured=path.resolve(process.env.VIDBRICKS_HOME || path.join(os.homedir(), '.vidbricks'));
  try{
    fs.mkdirSync(configured,{recursive:true,mode:0o700});
    fs.accessSync(configured,fs.constants.W_OK);
    return configured;
  }catch(error){
    if(process.env.VIDBRICKS_HOME)throw Error('VIDBRICKS_HOME 无法写入：'+configured+'（'+(error.code??'权限错误')+'）');
    try{
      // The fallback must be stable across daemon, CLI and child processes.
      // A random directory would make each process see a different history.
      const fallback=path.join(os.tmpdir(),'vidbricks-state');
      fs.mkdirSync(fallback,{recursive:true,mode:0o700});
      fs.chmodSync(fallback,0o700);
      fs.accessSync(fallback,fs.constants.W_OK);
      return fallback;
    }catch(fallbackError){
      throw Error('默认状态目录和临时目录均不可写，请设置可写的 VIDBRICKS_HOME：'+(fallbackError.code??'权限错误'));
    }
  }
}
export const stateDir = chooseStateDir();
const defaultStateDir=path.resolve(path.join(os.homedir(),'.vidbricks'));
export const stateDirFallback = !process.env.VIDBRICKS_HOME && stateDir!==defaultStateDir && !stateDir.startsWith(defaultStateDir+path.sep);
// Runtime scratch data must remain usable when the host denies the default
// system temporary directory. Preserve the normal platform location first,
// then fall back to a private state directory.
export function privateTempDirectory(prefix='vidbricks-',parents=[]){
  const candidates=[...parents,os.tmpdir(),path.join(stateDir,'tmp')];
  let last;
  for(const parent of candidates){
    try{
      fs.mkdirSync(parent,{recursive:true,mode:0o700});
      const directory=fs.mkdtempSync(path.join(parent,prefix));
      fs.chmodSync(directory,0o700);
      return fs.realpathSync(directory);
    }catch(error){last=error;}
  }
  throw Error('当前沙箱没有可写的临时目录，请设置可写的 VIDBRICKS_HOME：'+(last?.code??'权限错误'));
}
export const port = Number(process.env.VIDBRICKS_PORT || 43823);
// Production proposals require a live manifest, generation and undoable apply.
export const protocol = 14;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('VIDBRICKS_PORT 无效');
export function daemonEndpoint(info) {
  const actual=info.port ?? port; // 0.5.1 and earlier did not record the bound port.
  if (!Number.isInteger(actual) || actual<1024 || actual>65535) throw Error('无效的后台端口');
  return 'http://127.0.0.1:'+actual;
}

export function liveDaemon(file) {
  let info;
  try { info=readJson(file); }
  catch (error) { if (error.code==='ENOENT' || error instanceof SyntaxError) return null; throw error; }
  if (!Number.isSafeInteger(info?.pid) || info.pid<=0 || !/^[a-f0-9]{64}$/.test(info.token)) return null;
  try { process.kill(info.pid,0); } // Liveness check only. Never terminate another process.
  catch (error) { if (error.code!=='EPERM') return null; }
  return info;
}
export const daemonFile = path.join(stateDir, 'daemon.json');
const indexFile = path.join(stateDir, 'projects.json');
export const idPattern = /^[a-f0-9-]{36}$/;
const projectId = /^[a-f0-9]{64}$/;

function load(file, fallback) {
  try { return readJson(file); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export function projects() { return load(indexFile, {}); }
export function registerProject(root, args) {
  root = fs.realpathSync(root);
  const id = hash(process.platform === 'win32' ? root.toLowerCase() : root);
  const index = projects();
  const project = {id, root, name: path.basename(root), args};
  index[id] = project;
  saveJson(indexFile, index);
  return project;
}

function folder(id) {
  if (!projectId.test(id)) throw Error('项目 ID 无效');
  return path.join(stateDir, 'projects', id);
}
function historyPath(id) { return path.join(folder(id), 'history.json'); }
export function history(id) { return load(historyPath(id), []); }
export function saveHistory(id, entries) { saveJson(historyPath(id), entries); }
export function proposalFile(project, job) {
  if (!idPattern.test(job)) throw Error('任务 ID 无效');
  return path.join(folder(project), 'proposals', `${job}.json`);
}
export function recover() {
  for (const id of Object.keys(projects())) {
    const entries = history(id);
    let changed = false;
    for (const session of entries) for (const turn of session.turns) {
      if (['queued', 'running', 'stopping'].includes(turn.status)) {
        turn.status = 'interrupted';
        changed = true;
      }
    }
    if (changed) saveHistory(id, entries);
  }
}
export function createSession(title) {
  return {id: randomUUID(), title, updatedAt: Date.now(), turns: []};
}
