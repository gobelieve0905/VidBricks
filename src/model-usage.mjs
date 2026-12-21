import {evidenceLedger} from './agent-feedback.mjs';
// One meter per user operation. Only terminal assistant messages carry usage.
// Never merge request estimates, streaming deltas or agent_settled summaries.
export function modelUsage(clock=()=>performance.now(),operationId){
  const ledger=evidenceLedger();
  let initialImages=0;
  const start=clock(),elapsed=()=>Math.round(clock()-start);
  let calls=0,messages=0,images=0,tools=0,retries=0,previewMs=null,promptBytes=0,missing=false;
  let ambiguous=false;
  const sums={input:0,output:0,cacheRead:0,cacheWrite:0,costUSD:0};
  const stages=[],usageByStage={};
  const transport={requests:0,images:0,deferred:0,imageBytes:0};
  function mark(stage){
    if(operationId&&['prepare','render','subjects','localRender','verified','inspect','validate','stagePreview'].includes(stage))
      stages.push({stage,ms:elapsed()});
  }
  function observe(event){
    mark(event.phase);
    if(event.phase==='retry')retries++;
    if(event.phase==='stagePreview'&&!event.problem)previewMs??=elapsed();
  }
  function wrap(invoke){
    return async args=>{
      const stage=['scene','audio','quality','audit','repair','publish'].includes(args.usageStage)?args.usageStage:null;
      const counter=stage?(usageByStage[stage]??={calls:0,input:0,output:0,cacheRead:0,promptBytes:0}):null;
      if(counter){counter.calls++;counter.promptBytes+=Buffer.byteLength(args.prompt);}
      calls++;
      initialImages+=args.images?.length??0;
      images+=args.images?.length??0;
      promptBytes+=Buffer.byteLength(args.prompt);
      const seen=new Set();
      let received=false,anonymous=false;
      try{
        return await invoke({...args,onModelEvent:event=>{
          if(event.type==='provider_input'){
            transport.requests++;transport.images+=event.images;
            transport.deferred+=event.deferred;transport.imageBytes+=event.bytes;
          }
          ledger.observe(stage==='audit'?{...event,stage}:event);
          args.onModelEvent?.(event);
          if(event.type==='tool_execution_start')tools++;
          if(event.type==='tool_execution_end'&&!event.isError)
            images+=event.result?.content?.filter?.(x=>x.type==='image').length??0;
          if(event.type==='auto_retry_start')retries++;
          if(event.type!=='message_end'||event.message?.role!=='assistant')return;
          const {usage,responseId}=event.message;
          // Pi Responses may omit the message ID while supplying a stable
          // provider response ID. Deduplicate only within this invocation.
          const id=event.message.id??responseId;
          const identified=(typeof id==='string'&&id.trim().length>0)||Number.isSafeInteger(id);
          if(identified&&seen.has(id))return;
          if(identified)seen.add(id);
          else anonymous=true;
          // Across multiple terminal deliveries a missing identity makes
          // replay indistinguishable from two equally expensive messages.
          if(received&&anonymous)ambiguous=true;
          received=true;messages++;
          if(!usage||![usage.input,usage.output,usage.cacheRead,usage.cacheWrite].some(n=>n>0))missing=true;
          for(const k of Object.keys(sums)){
            const v=k==='costUSD'?usage?.cost?.total:usage?.[k];
            if(counter&&['input','output','cacheRead'].includes(k))
              counter[k]=counter[k]!==null&&Number.isFinite(v)&&v>=0?counter[k]+v:null;
            sums[k]=sums[k]!==null&&Number.isFinite(v)&&v>=0&&(k!=='costUSD'||v>0)?sums[k]+v:null;
          }
        }});
      }finally{if(!received)missing=true;}
    };
  }
  function snapshot(){
    const usage=Object.fromEntries(Object.entries(sums).map(([k,n])=>[k,ambiguous||missing||!messages?null:n]));
    const breakdown=Object.entries(usageByStage).map(([stage,row])=>({stage,...row,...(missing||ambiguous?{input:null,output:null,cacheRead:null}:{})}));
    return {...ledger.diagnostics(),...(transport.requests?{transport:{...transport}}:{}),...(Object.values(ledger.counts).some(Boolean)?{evidence:{initialImages,...ledger.counts}}:{}),...(breakdown.length?{breakdown}:{}),...(operationId?{operationId,stages:stages.slice()}:{}),calls,messages:ambiguous?null:messages,...usage,images,tools,retries,previewMs,totalMs:elapsed(),promptBytes};
  }
  return {observe,wrap,snapshot,mark};
}
