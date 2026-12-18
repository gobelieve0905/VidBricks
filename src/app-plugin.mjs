import {daemonFile,daemonEndpoint,liveDaemon,protocol} from './state.mjs';

// Local plug-in API. No model, shell command, MCP server or project directory required.
export async function studioRequest(method,args={}){
  const info=liveDaemon(daemonFile);
  if(!info)throw Error('请先在 VidBricks 打开工程');
  if(info.protocol!==protocol)throw Error('请先保存工程并重启新版 VidBricks');
  const response=await fetch(daemonEndpoint(info)+'/admin/app',{redirect:'error',method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${info.token}`},body:JSON.stringify({...args,method}),signal:AbortSignal.timeout(16000)});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  return data;
}
export const studio={projects:()=>studioRequest('projects'),layers:q=>studioRequest('layers',q),preview:q=>studioRequest('preview',q),apply:q=>studioRequest('apply',q)};
