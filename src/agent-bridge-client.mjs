import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function directoryFor(config) {
  if (typeof config?.directory === 'string' && path.isAbsolute(config.directory)) return config.directory;
  if (typeof config?.endpoint === 'string' && config.endpoint.startsWith('file:')) {
    const directory = fileURLToPath(new URL(config.endpoint));
    if (path.isAbsolute(directory)) return directory;
  }
  throw Error('App Bridge 文件通道缺少目录');
}

async function callFileBridge(config, method, args, signal) {
  const directory = directoryFor(config);
  const requests = path.join(directory, 'requests');
  const responses = path.join(directory, 'responses');
  const id = randomUUID();
  const request = path.join(requests, id + '.json');
  const response = path.join(responses, id + '.json');
  const temporary = request + '.tmp-' + randomUUID();
  signal?.throwIfAborted();
  const deadline=Date.now()+120000;
  try {
    fs.writeFileSync(temporary, JSON.stringify({requestId:id,token:config.token,
      sessionId:config.sessionId,runId:config.runId,method,args}), {flag:'wx',mode:0o600});
    fs.renameSync(temporary, request);
    for (;;) {
      signal?.throwIfAborted();
      if (Date.now()>deadline) throw Error('App Bridge 响应超时');
      if (!fs.existsSync(directory)||!fs.existsSync(requests)||!fs.existsSync(responses))
        throw Error('App Bridge 已关闭');
      if (fs.existsSync(response)) {
        const result = JSON.parse(fs.readFileSync(response, 'utf8'));
        if (!result?.ok) throw Error(result?.error || 'App Bridge 调用失败');
        return result.result;
      }
      await sleep(25);
    }
  } finally {
    fs.rmSync(temporary,{force:true});
    fs.rmSync(request,{force:true});
    fs.rmSync(response,{force:true});
  }
}

export async function callAgentBridge(config, method, args = {}, signal) {
  if (!config?.transport || !config.token || !config.sessionId || !config.runId)
    throw Error('Agent RunSpec 缺少 App Bridge 凭据');
  if (config.transport === 'file-bearer') return callFileBridge(config,method,args,signal);
  if (config.transport !== 'loopback-bearer' || !config.endpoint)
    throw Error('当前宿主沙箱不支持 App Bridge 网络通道，请改用任务工具或本地文件通道');
  const response = await fetch(config.endpoint,{method:'POST',signal,
    headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
    body:JSON.stringify({sessionId:config.sessionId,runId:config.runId,method,args})});
  let body;
  try { body = await response.json(); } catch { throw Error('App Bridge 返回无效'); }
  if (!response.ok || body?.ok !== true) throw Error(body?.error || 'App Bridge 调用失败');
  return body.result;
}

