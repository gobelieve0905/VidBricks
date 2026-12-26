import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {agentEnvironment,agentArguments} from './agent-catalog.mjs';
import {piLines} from './pi-stream.mjs';
import {launchAgentTransport} from './agent-transport.mjs';

// One child owned by this request. Never signal a user's existing process,
// never ask the shell to parse a command, never change a provider's settings.
export const publicText=value=>String(value??'').replace(/Bearer\s+\S+|sk-[\w-]+|(?:api[_-]?key|access[_-]?token|password)\s*[=:]\s*\S+/gi,'[redacted]');
export function connection(entry,args,ctx){
  const {cwd,signal}=ctx;
  signal.throwIfAborted();
  if(![...agentArguments(entry,ctx.cwd),...args].every(s=>typeof s==='string'&&!s.includes('\0')))throw Error('无效的 Agent 参数');
  const child=ctx.hostRuntime?.spawn(entry,args,ctx)??(ctx.runSpec
    ?launchAgentTransport({runSpec:ctx.runSpec,entry,args,env:process.env}).child
    :spawn(entry.command,[...agentArguments(entry,ctx.cwd),...args],{
      cwd:ctx.hostCwd??cwd,env:agentEnvironment(entry,process.env,cwd),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']
    }));
  const pending=new Map(),complete=Promise.withResolvers();
  let closed=false,failed,onEvent=()=>{},interrupt,closing;
  // Always drain stderr. Clients may log authentication, command input or
  // private reasoning here; none of it belongs in project history.
  child.stderr.resume();
  complete.promise.catch(()=>{});
  function fail(error){
    if(failed)return;
    failed=error;
    for(const item of pending.values()){clearTimeout(item.timer);item.reject(error);}
    pending.clear();complete.reject(error);
  }
  function send(message){
    if(closed||!child.stdin.writable)return false;
    child.stdin.write(JSON.stringify(message)+'\n');return true;
  }
  function request(method,params={},timeout=0,submission=false){
    if(failed)return Promise.reject(failed);
    const id=randomUUID(),p=Promise.withResolvers();
    const timer=timeout?setTimeout(()=>{
      pending.delete(id);p.reject(Error(entry.name+' 未及时响应 '+method+'，请在原生客户端检查连接和登录状态'));
    },timeout):undefined;
    pending.set(id,{...p,timer,submission});
    const ok=send(entry.protocol==='pi'?{...params,id,type:method}:{jsonrpc:'2.0',id,method,params});
    if(!ok)fail(Error(entry.name+' 已断开'));
    else if(submission)ctx.delivery.sent();
    return p.promise;
  }
  function receive(e){
    if(!e||typeof e!=='object'||failed)return;
    const waiting=pending.get(e.id);
    if(waiting&&(e.type==='response'||!e.method&&('result' in e||'error' in e))){
      clearTimeout(waiting.timer);pending.delete(e.id);
      if(waiting.submission)ctx.delivery.acknowledged();
      if(e.error||e.success===false)waiting.reject(Object.assign(Error(publicText(e.error?.message??e.error??'Agent 请求失败').slice(0,900)),{code:e.error?.code}));
      else waiting.resolve(e.type==='response'?e.data:e.result);
      return;
    }
    try{Promise.resolve(onEvent(e)).catch(fail);}catch(error){fail(error);}
  }
  if(entry.protocol==='pi')child.stdout.setEncoding('utf8').on('data',piLines(receive,fail,undefined,()=>receive({type:'agent_end'})));
  else createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
    let value;
    try{value=JSON.parse(line);}catch{return;} // Some launchers also print a banner.
    receive(value);
  });
  child.on('error',err=>fail(Error(entry.name+' 无法启动，请检查启动器和权限 '+(err.code??''))));
  child.stdin.on('error',error=>fail(Error(entry.name+' 输入通道已关闭 '+(error.code??''))));
  // Some native tools leave a background process with inherited stdio.
  // After the client itself has exited, drain its final lines and detach only
  // our pipes. Never signal descendants or wait for their unrelated work.
  let drain;
  child.once('exit',()=>{
    drain=setTimeout(()=>{child.stdout.destroy();child.stderr.destroy();},1000);
    drain.unref();
  });
  child.on('close',(code,sig)=>{
    clearTimeout(drain);
    closed=true;
    fail(Error(entry.name+' 在任务完成前退出 ('+(code??sig??'unknown')+')，请在原生客户端核对配置和登录状态'));
  });
  function abort(){
    try{interrupt?.();}catch{/* A disconnected client cannot acknowledge interruption. */}
    fail(signal.reason??Error('已停止'));
  }
  signal.addEventListener('abort',abort,{once:true});
  function close(){
    return closing??=(async()=>{
      signal.removeEventListener('abort',abort);
      if(closed)return;
      const done=once(child,'close').catch(()=>{});
      // Ending stdin lets the native client flush its own session first.
      child.stdin.end();
      const term=setTimeout(()=>{if(!closed&&child.pid)child.kill('SIGTERM');},1800);
      const final=setTimeout(()=>{if(!closed&&child.pid)child.kill('SIGKILL');},3800);
      try{await done;}finally{clearTimeout(term);clearTimeout(final);}
    })();
  }
  return {send,request,close,
    submit:(method,params)=>request(method,params,0,true),
    setup:(method,params)=>request(method,params,30000),
    notify:(method,params)=>send({jsonrpc:'2.0',method,params}),
    reply:(id,result)=>send({jsonrpc:'2.0',id,result}),
    unsupported:id=>send({jsonrpc:'2.0',id,error:{code:-32601,message:'Use the native client for this interaction'}}),
    on:fn=>{onEvent=fn;},interrupt:fn=>{interrupt=fn;},fail,
    finish:complete.resolve,result:complete.promise};
}

// Keep protocol IDs, arguments and tool output local to the connection.
const nativeCalls=new WeakMap();
export function activity(ctx,tool,id){
  const name=publicText(tool).slice(0,150);
  let calls=nativeCalls.get(ctx);
  if(!calls)nativeCalls.set(ctx,calls={next:0,active:new Map()});
  const call=++calls.next;
  if(id!=null)calls.active.set(id,{tool:name,call,start:performance.now()});
  ctx.report?.({phase:'tool',source:'native',tool:name,call});
}
export function finishActivity(ctx,id,status){
  const calls=nativeCalls.get(ctx)?.active,item=calls?.get(id);
  if(!item)return;
  calls.delete(id);
  ctx.report?.({phase:'nativeToolEnd',source:'native',tool:item.tool,call:item.call,status,
    elapsedMs:Math.round(performance.now()-item.start)});
}
export function announce(ctx,model,thinking,entry){
  ctx.report?.({phase:'request',agent:entry.id,model:model||entry.name,thinking});
}
// Public reply chunks only. Keep one transient preview, never append raw
// protocol events or private reasoning to the conversation history.
export function publicProgress(ctx){
  let last=-Infinity;
  return text=>{
    const now=performance.now();
    if(!text||now-last<100)return;
    last=now;
    const safe=publicText(text).replace(/[\w.-]+$/,'');
    ctx.report?.({phase:'receiving',characters:text.length,preview:safe.slice(-600)});
  };
}
export function say(ctx,text){
  if(text?.trim())ctx.report?.({phase:'commentary',text:publicText(text).slice(0,1800)});
}
export function think(ctx,characters){
  ctx.report?.({phase:'reasoning',reasoning:Number.isFinite(characters)?characters:0});
}
export function receive(ctx,characters){
  ctx.report?.({phase:'receiving',characters:Number.isFinite(characters)?characters:0});
}
export async function askUser(ctx,request){
  if(!ctx.confirm){say(ctx,'此操作需要在原生客户端中确认，未授予权限');return null;}
  ctx.signal.throwIfAborted();
  if(ctx.requestSignal?.aborted)return null;
  let reply;
  try{reply=await ctx.confirm(request,ctx.requestSignal);}
  catch(error){if(ctx.requestSignal?.aborted)return null;throw error;}
  ctx.signal.throwIfAborted();
  return reply;
}
export async function useConnection(entry,args,ctx,run){
  const io=connection(entry,args,ctx);
  const questions=questionScope(ctx);
  try{return await Promise.race([run(io,questions),io.result]);}
  finally{
    questions.close();
    ctx.onSteer?.(null);
    await io.close();
  }
}

// Native requests can be withdrawn while the enclosing turn continues.
function questionScope(ctx){
  const pending=new Map();
  const cancel=id=>pending.get(id)?.abort();
  async function run(id,fn,timeout){
    if(pending.has(id))return;
    const controller=new AbortController();
    pending.set(id,controller);
    const timer=Number.isSafeInteger(timeout)&&timeout>0&&timeout<=2147483647?setTimeout(()=>cancel(id),timeout):undefined;
    try{await fn({...ctx,requestSignal:controller.signal});}
    finally{clearTimeout(timer);pending.delete(id);}
  }
  return {cancel,run,close(){for(const id of pending.keys())cancel(id);}};
}
