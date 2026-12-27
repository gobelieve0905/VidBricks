// History and live progress must work without loading any client transport.
export const publicText=value=>String(value??'').replace(/Bearer\s+\S+|sk-[\w-]+|(?:api[_-]?key|access[_-]?token|password)\s*[=:]\s*\S+/gi,'[redacted]');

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
