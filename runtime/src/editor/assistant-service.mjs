import {ui} from '../../../src/language.mjs';
import {formatModel} from '../../../src/models.mjs';
import {dropdown} from './forms.mjs';

// The tab key survives a reload. Only the local editor service owns the
// request, progress events and result. Reconnecting never sends a new prompt.
async function draftKey(state){
  if(!state.dirty)return '';
  const bytes=new TextEncoder().encode(JSON.stringify(state.current));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
}
export function aiService(read,viewer) {
  async function watch(job,signal,onEvent,resuming=false){
    let after=0,disconnectedAt;
    const poll=command=>fetch('/ai-job',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job,after,command}),signal:AbortSignal.timeout(10000)});
    const stop=()=>{void poll('stop').catch(()=>{});};
    signal?.addEventListener('abort',stop,{once:true});
    try{
      if(signal?.aborted)stop();
      for(;;){
        signal?.throwIfAborted();
        let result;
        try{
          const response=await poll();
          if(response.status===410)throw new RangeError(await response.text());
          if(!response.ok)throw Error(await response.text());
          result=await response.json();
          disconnectedAt=undefined;
        }catch(error){
          disconnectedAt??=Date.now();
          if(error instanceof RangeError||Date.now()-disconnectedAt>180000)throw error;
          onEvent({phase:'reconnecting'});
          await new Promise(resolve=>setTimeout(resolve,1000));
          continue;
        }
        signal?.throwIfAborted();
        if(resuming){
          onEvent({phase:ui('已重新连接原任务','Reconnected to the original task')});
          resuming=false;
        }
        for(const item of result.events)onEvent(item.event);
        after=result.cursor;
        if(result.terminal){
          void poll('release').catch(()=>{});
          if(result.terminal.error)throw Error(result.terminal.error);
          return result.terminal.result;
        }
        await new Promise(resolve=>setTimeout(resolve,350));
      }
    }finally{signal?.removeEventListener('abort',stop);}
  }
  return async (payload,signal,onEvent,reconnect)=>{
    const state=read(),{version,revision}=state;
    if(reconnect){
      const result=await watch(reconnect.job,signal,onEvent,true);
      if(version!==reconnect.version||revision!==reconnect.revision||await draftKey(state)!==reconnect.draftKey)
        throw Error(ui('工程已变化，未加载旧任务的结果。','Project changed. Previous result not loaded.'));
      return result;
    }
    const ticket=viewer&&onEvent?{viewer,draftKey:await draftKey(state)}:{};
    const res=await fetch('/ai',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...payload,...ticket,version,revision,live:!!onEvent,detached:!!onEvent}),signal});
    if(!res.ok)throw Error(await res.text());
    if(!res.headers.get('content-type')?.includes('application/x-ndjson')){
      const data=await res.json();
      return onEvent&&data.job?watch(data.job,signal,onEvent):data;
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
}

const modelKey='vidbricks.ai.model';
export const chosenModel=()=>sessionStorage.getItem(modelKey)??'';
export function modelPicker(api,warn,compact=false) {
  const select=dropdown([['',ui('Pi 默认模型','Default Pi model')]]);
  select.id=document.getElementById('aiModel')?'editionModel':'aiModel';
  const previous=chosenModel();
  if(previous){select.add(new Option(previous,previous));select.value=previous;}
  select.onchange=()=>sessionStorage.setItem(modelKey,select.value);
  select.reloadModels=()=>api({action:'models'}).then(({selected,models,thinking,status,source})=>{
    const initial=select.value;
    select.replaceChildren(new Option(ui('默认','Default')+(selected?' · '+selected.id:''),''));
    for (const model of models){
      const unique=compact&&!models.some(m=>m!==model&&m.id===model.id);
      const option=new Option(unique?model.id:formatModel(model),model.provider+'/'+model.id);
      option.title=formatModel(model);select.add(option);
    }
    if(initial&&[...select.options].some(o=>o.value===initial))select.value=initial;
    select.models={models,selected,thinking,status:status??(models.length?'ready':'empty'),source};
    select.dispatchEvent(new Event('modelsready'));
    if(!models.length&&!compact)warn(ui('未发现可用模型，请在 Pi 中配置。手动编辑仍可使用。','Configure a model in Pi. Manual editing is available.'));
  }).catch(error=>{
    select.models={models:[],status:/not logged in|未登录|login required/i.test(error.message)?'login':'failed'};
    select.dispatchEvent(new Event('modelsready'));
    if(!compact)warn(error);
  });
  void select.reloadModels();
  return select;
}
