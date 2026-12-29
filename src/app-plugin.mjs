import http from 'node:http';
import {daemonFile,daemonEndpoint,liveDaemon,protocol} from './state.mjs';
import {stage} from './daemon-client.mjs';

// Local plug-in API. No model, shell command, MCP server or project directory required.
export async function studioRequest(method,args={},signal){
  const info=liveDaemon(daemonFile);
  if(!info)throw Error('请先在 VidBricks 打开工程');
  if(info.protocol!==protocol)throw Error('请先保存工程并重启新版 VidBricks');
  const render=['preview','video_verify','video_check','video_apply','video_pick','video_frames','video_audio'].includes(method);
  // Dense control audits can outlast both a preview timeout and fetch's header
  // timeout. Keep the loopback request cancellable until the audit finishes.
  const timeout=AbortSignal.timeout(method.startsWith('video_')||method==='apply'?95000:16000);
  const stop=render?signal:signal?AbortSignal.any([timeout,signal]):timeout;
  if(info.transport==='file-bearer')return stage(info,'app',{...args,method},{signal:stop});
  return new Promise((resolve,reject)=>{
    const request=http.request(daemonEndpoint(info)+'/admin/app',{method:'POST',signal:stop,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+info.token}},async response=>{
      try{
        const chunks=[];
        for await(const chunk of response)chunks.push(chunk);
        const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(response.statusCode!==200)throw Error(data.error);
        resolve(data);
      }catch(error){reject(error);}
    });
    request.on('error',reject);
    request.end(JSON.stringify({...args,method}));
  });
}
export async function studioTools(){
  const {windowTools,describeTools}=await import('./studio-tools.mjs');
  return describeTools(windowTools);
}
export async function studioTool(name,args,signal){
  const {callWindow}=await import('./studio-tools.mjs');
  return callWindow(studioRequest,name,args,signal);
}
export const studio={tools:studioTools,tool:studioTool,selection:q=>studioRequest('selection',q),projects:()=>studioRequest('projects'),layers:q=>studioRequest('layers',q),preview:q=>studioRequest('preview',q),apply:q=>studioRequest('apply',q)};
