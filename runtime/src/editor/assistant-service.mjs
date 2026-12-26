import {exchange,questionRecord} from './agent-timeline.mjs';
import {ui} from '../../../src/language.mjs';
import {aiRequestBytes,fitsUtf8} from '../../../src/project-size.mjs';
import {interaction,nativeActions} from './agent-controls.mjs';
export {modelPicker} from './agent-controls.mjs';

// The tab key survives a reload. Only the local editor service owns the
// request, progress events and result. Reconnecting never sends a new prompt.
async function draftKey(state){
  if(!state.dirty)return '';
  const bytes=new TextEncoder().encode(JSON.stringify(state.current));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
}
export function aiService(read,viewer=crypto.randomUUID()) {
  // Utility tasks own a separate reply area outside their disabled form.
  function inlineReply(q,signal){
    const host=api.questionHost;
    if(!host?.isConnected||signal.aborted)return null;
    const {node,answer}=exchange(questionRecord(q),signal);
    node.classList.add('taskExchange');
    if(host.tagName==='DIALOG')host.querySelector('footer').before(node);
    else host.append(node);
    node.scrollIntoView({block:'nearest'});
    return answer.finally(()=>node.remove());
  }
  async function watch(job,signal,onEvent,resuming,questions){
    let after=0,disconnectedAt,question,waiting;
    const poll=(command,extra,interrupt)=>fetch('/ai-job',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job,after,command,viewer,seenQuestion:question?.id,...extra}),
      signal:AbortSignal.any([AbortSignal.timeout(10000),...(interrupt?[interrupt]:[])])});
    const stop=()=>{waiting?.abort();question?.controller.abort();void poll('stop').catch(()=>{});};
    function pause(ms){
      const {signal}=waiting;
      if(!ms||signal.aborted)return;
      return new Promise(resolve=>{
        function done(){clearTimeout(timer);signal.removeEventListener('abort',done);resolve();}
        const timer=setTimeout(done,ms);
        signal.addEventListener('abort',done,{once:true});
      });
    }
    signal?.addEventListener('abort',stop,{once:true});
    try{
      if(signal?.aborted)stop();
      for(;;){
        signal?.throwIfAborted();
        waiting=new AbortController();
        const reply=question?.reply;
        let result;
        try{
          const response=await poll(reply?'answer':undefined,reply??{wait:!resuming},waiting.signal);
          if([400,403,409,410,422].includes(response.status))throw new RangeError(await response.text());
          if(!response.ok)throw Error(await response.text());
          result=await response.json();
          disconnectedAt=undefined;
        }catch(error){
          // Answering interrupts only the read. Keep the cursor so an event
          // racing that interruption can be collected with the reply.
          if(waiting.signal.aborted)continue;
          disconnectedAt??=Date.now();
          if(error instanceof RangeError||Date.now()-disconnectedAt>180000)throw error;
          onEvent({phase:'reconnecting'});
          await pause(1000);
          continue;
        }
        signal?.throwIfAborted();
        if(resuming){
          onEvent({phase:ui('已重新连接原任务','Reconnected to the original task')});
          resuming=false;
        }
        after=result.cursor;
        // Keep polling and refreshing the lease while the user reads a native
        // approval or works in an external application. Never assume consent.
        if(!result.question&&question){question.controller.abort();question=null;}
        if(result.question&&question?.id!==result.question.id){
          question?.controller.abort();
          const controller=new AbortController(),item={id:result.question.id,controller};
          question=item;
          // Route only to the conversation that submitted this job. No
          // fallback approval modal if a non-chat caller lacks a message UI.
          const q=result.question;
          const answer=q.kind==='confirm'&&q.design===true?
            (questions?.reviewDesign??questions)?.(q,controller.signal):
            (questions?.interaction??(q.kind==='text'||q.kind==='confirm'||q.choices?.length&&!['confirm','handoff'].includes(q.kind)?
              inlineReply:interaction))(q,controller.signal,item);
          void Promise.resolve(answer??null).then(value=>{
            if(controller.signal.aborted)return;
            item.reply={request:item.id,value};
            waiting.abort();
          });
        }
        for(const item of result.events){
          onEvent(item.event);
          question?.report?.(item.event);
        }
        if(result.terminal){
          void poll('release').catch(()=>{});
          if(result.terminal.error)throw Error(result.terminal.error);
          return result.terminal.result;
        }
        // Batch bursts of streaming events. Older services and busy pools
        // keep short polling; user replies and stop always interrupt it.
        if(!reply&&!question?.reply)await pause(result.watch?(result.events.length?32:0):350);
      }
    }finally{question?.controller.abort();signal?.removeEventListener('abort',stop);}
  }
  const api=async (payload,signal,onEvent,reconnect,questions)=>{
    const state=read(),{version,revision}=state;
    if(reconnect){
      const result=await watch(reconnect.job,signal,onEvent,true,questions);
      if(version!==reconnect.version||revision!==reconnect.revision||await draftKey(state)!==reconnect.draftKey)
        throw Error(ui('工程已变化，未加载旧任务的结果。','Project changed. Previous result not loaded.'));
      return result;
    }
    if(nativeActions.has(payload?.action)){
      const options=api.connection?.get(payload.session??'');
      if(options)payload={...payload,...await options()};
      onEvent??=()=>{};
    }
    const ticket=viewer&&onEvent?{viewer,draftKey:await draftKey(state)}:{};
    const body=JSON.stringify({...payload,...ticket,version,revision,live:!!onEvent,detached:!!onEvent});
    if(payload.chatImages?.length&&!fitsUtf8(body,aiRequestBytes))
      throw Error(ui('工程和附图合计超出请求容量，请分次发送或导入工程素材。','Project and images exceed the request size. Send separately or import images as project media.'));
    const res=await fetch('/ai',{method:'POST',headers:{'Content-Type':'application/json'},body,signal});
    if(!res.ok)throw Error(await res.text());
    if(!res.headers.get('content-type')?.includes('application/x-ndjson')){
      const data=await res.json();
      return onEvent&&data.job?watch(data.job,signal,onEvent,false,questions):data;
    }
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let partial='';
    for(;;){
      const {done,value}=await reader.read();
      if(done)throw Error(ui('任务连接中断，请重试','Task disconnected. Retry.'));
      const lines=(partial+value).split('\n');partial=lines.pop();
      for(const line of lines){
        const event=JSON.parse(line);
        if(event.error)throw Error(event.error);
        if('result' in event)return event.result;
        onEvent?.(event);
      }
    }
  };
  return api;
}
