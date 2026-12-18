import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {legacyPackage} from './legacy-identity.mjs';
import {daemonFile,liveDaemon,port,protocol} from './state.mjs';
import {stage} from './daemon-client.mjs';

const run=promisify(execFile);
const ui=(zh,en)=>process.env.VIDBRICKS_LANGUAGE==='en'?en:zh;
const historical=path.join(os.homedir(),'.'+legacyPackage,'daemon.json');

// A stale PID or a matching port alone never authorizes a stop request.
async function ownsListener(pid,address) {
  const options={timeout:3000,windowsHide:true,maxBuffer:4*1024*1024};
  if(process.platform==='win32'){
    const exe=path.join(process.env.SystemRoot,'System32','netstat.exe');
    const {stdout}=await run(exe,['-ano','-p','TCP'],options);
    return stdout.split(/\r?\n/).some(line=>{
      const [kind,local,remote,,owner]=line.trim().split(/\s+/);
      return kind==='TCP' && local==='127.0.0.1:'+address && remote==='0.0.0.0:0' && owner===String(pid);
    });
  }
  const {stdout}=await run('/usr/sbin/lsof',['-nP','-a','-p',String(pid),'-iTCP@127.0.0.1:'+address,'-sTCP:LISTEN','-Fp'],options);
  return stdout.split('\n').includes('p'+pid);
}

async function identify(file) {
  try {
    const info=liveDaemon(file);
    const shared=file===daemonFile;
    if(!info || !Number.isInteger(info.protocol) || (shared && info.protocol===protocol)) return;
    const actual=info.port??(shared?port:43823);
    if(!shared && actual!==port) return;
    if(!Number.isInteger(actual) || actual<1024 || actual>65535 || !await ownsListener(info.pid,actual)) return;
    const reply=await stage(info,'ping');
    if(reply.pid===info.pid && reply.protocol===info.protocol) return info;
  } catch { /* Unknown listeners are never stopped. */ }
}

// Run before creating a folder or migrating files. The caller owns the UI.
export async function resolveLegacy(ask) {
  for(const file of new Set([daemonFile,historical])){
    const info=await identify(file);
    if(!info) continue;
    const canKeep=file!==daemonFile;
    let message=canKeep
      ?ui('保留旧版，当前任务会继续，新版将使用其他端口。停止旧版会断开旧编辑器，请先保存工程。','Keep the old service to continue its tasks on a separate port. Stopping it disconnects old editors. Save your work first.')
      :ui('两个版本共用数据目录，无法同时运行。请保存旧版工程后再停止旧版后台。','Both versions use the same data folder. Save your projects before stopping the old service.');
    let canStop=true;
    for(;;){
      const choice=await ask({legacyChoice:true,message,canKeep,canStop});
      if(choice==='keep' && canKeep) break;
      if(choice!=='stop'||!canStop) return false;
      const current=await identify(file);
      if(!current || current.pid!==info.pid || current.token!==info.token || current.port!==info.port || current.protocol!==info.protocol) {
        throw Error(ui('后台状态已变化，未执行停止。请重新打开工程。','Service changed. Nothing was stopped. Reopen the project.'));
      }
      try {
        await stage(current,'stop');
        break;
      } catch (error) {
        message=/任务正在运行/.test(error.message)
          ?ui('旧版仍有任务，请在旧版中取消任务或等待完成后重试。','Tasks are running. Cancel them in the old version or wait, then retry.')
          :ui('无法确认旧版已停止。请检查旧版状态后重试。','Could not confirm shutdown. Check the old service and retry.');
        canStop=false;
      }
    }
  }
  return true;
}

export async function promptLegacy() {
  const {createInterface}=await import('node:readline/promises');
  return resolveLegacy(async ({message,canKeep,canStop})=>{
    const input=createInterface({input:process.stdin,output:process.stderr});
    try {
      const options=[canKeep&&ui('[k] 保留','[k] Keep'),canStop&&ui('[s] 停止','[s] Stop'),ui('[c] 取消','[c] Cancel')];
      const answer=await input.question(message+'\n'+options.filter(Boolean).join('  ')+' ');
      return answer.trim()==='k'?'keep':answer.trim()==='s'?'stop':'cancel';
    } finally { input.close(); }
  });
}
