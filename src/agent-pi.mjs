import {setTimeout as delay} from 'node:timers/promises';
import {useConnection,activity,finishActivity,say,think,receive,askUser,publicText} from './agent-connection.mjs';

// The client owns its environment, built-in tools, skills, extensions,
// approvals, persistence and compaction. No transcript replay or model hooks.
async function dialog(ctx,io,e){
  if(e.method==='notify')return say(ctx,e.message);
  if(!['input','select','confirm','editor'].includes(e.method))return;
  const value=await askUser(ctx,{kind:e.method==='confirm'?'confirm':'text',title:publicText(e.title||'Pi'),
    detail:publicText(e.message??e.placeholder??e.prefill),choices:e.options});
  const answer=value==null?{cancelled:true}:e.method==='confirm'?{confirmed:value===true}:{value:String(value)};
  io.send({type:'extension_ui_response',id:e.id,...answer});
}
const publicModel=m=>m&&({id:m.id,name:m.name,provider:m.provider,reasoning:m.reasoning,
  imageInput:m.input?.includes('image'),imageOutput:m.output?.includes('image')});
export function piClient(entry,ctx){
  const flags=['--mode','rpc'];
  if(ctx.session)flags.push('--session',ctx.session);
  if(ctx.model)flags.push('--model',ctx.model);
  if(ctx.thinking)flags.push('--thinking',ctx.thinking);
  return useConnection(entry,flags,ctx,async io=>{
    let last,session,legacy=false,ended=false,recovering=false,active=false,checking=false;
    let reasoning=0,characters=0,lastUpdate=0;
    function finish(aborted){
      active=false;
      if(aborted||['aborted','error'].includes(last?.stopReason))return io.fail(Error(publicText(last?.errorMessage||'Pi 已中断')));
      const answer=last?.content?.filter(b=>b.type==='text').map(b=>b.text).join('\n')??'';
      io.finish({answer,session,usage:last?.usage});
    }
    // Earlier RPC clients acknowledged prompts without a disposition and
    // emitted only agent_end. Require an explicit idle state in that case.
    // Modern clients always settle themselves, including retries and steering.
    async function idle(){
      if(!active||!legacy||!ended||recovering||checking)return;
      checking=true;
      try{
        // Older clients can report a draining stream immediately after
        // agent_end without sending another event when their queues clear.
        while(active&&legacy&&ended&&!recovering){
          const status=await io.setup('get_state');
          if(!active||recovering||!ended)return;
          if(status.isStreaming===false&&!status.isCompacting&&!status.pendingMessageCount)return finish(false);
          if(typeof status.isStreaming!=='boolean')throw Error('此 Pi 版本无法确认任务结束，请在原生客户端中继续');
          await delay(400,undefined,{signal:ctx.signal,ref:false});
        }
      }finally{checking=false;}
    }
    io.on(e=>{
      if(e.type==='extension_ui_request')return dialog(ctx,io,e);
      if(e.type==='tool_execution_start')activity(ctx,e.toolName,e.toolCallId);
      if(e.type==='tool_execution_end')finishActivity(ctx,e.toolCallId,e.isError?'error':'returned');
      if(e.type==='message_update'){
        const update=e.assistantMessageEvent;
        if(update?.type==='thinking_delta'){
          const first=reasoning===0;
          reasoning+=update.delta?.length||0;
          if(first||Date.now()-lastUpdate>=400){think(ctx,reasoning);lastUpdate=Date.now();}
        }
        if(update?.type==='text_delta'){
          characters+=update.delta?.length||0;
          if(Date.now()-lastUpdate>=400){receive(ctx,characters);lastUpdate=Date.now();}
        }
      }
      if(e.type==='message_end'&&e.message?.role==='assistant'){
        last=e.message;
        for(const block of last.content??[])
          if(block.type==='thinking'&&typeof block.thinking==='string'&&block.thinking.length>reasoning){
            reasoning=block.thinking.length;think(ctx,reasoning);
          }
        if(last.stopReason==='toolUse')for(const b of last.content??[])if(b.type==='text')say(ctx,b.text);
      }
      if(!active)return;
      if(e.type==='agent_start')ended=false;
      if(e.type==='agent_settled')return finish(e.aborted);
      if(e.type==='agent_end'){ended=true;return idle();}
      if(e.type==='auto_retry_start'||e.type==='auto_compaction_start')recovering=true;
      if(e.type==='auto_retry_end'||e.type==='auto_compaction_end'){
        recovering=false;
        if(e.success===false&&e.finalError)return io.fail(Error(publicText(e.finalError)));
        return idle();
      }
    });
    const state=await io.setup('get_state');
    session=state.sessionId;
    ctx.capabilityDetails={version:state.version,mcp:null,cwdVerified:null,
      imageInput:state.model?.input?.includes?.('image')===true,
      audioInput:state.model?.input?.includes?.('audio')===true,
      sessionResume:!!state.sessionId,modelSelection:true,
      reasoningSelection:state.thinkingLevel!==undefined,permissionRequests:true};
    if(ctx.inspect){
      const {models}=await io.setup('get_available_models');
      return {selected:publicModel(state.model),thinking:state.thinkingLevel,models:models.map(publicModel),
        status:state.model?'ready':'empty',auth:'unknown'};
    }
    if(!state.model)throw Error('请在 Pi 的原生客户端登录并选择模型');
    if(ctx.session&&ctx.session!==session)throw Error('Pi 返回的会话与选择不一致，未发送');
    const model=state.model.provider+'/'+state.model.id;
    if(ctx.model&&ctx.model!==model&&ctx.model!==state.model.id)throw Error('Pi 实际模型与所选不符，未发送');
    if(ctx.thinking&&ctx.thinking!==state.thinkingLevel)throw Error('Pi 推理强度与所选不符，未发送');
    ctx.bound(session);
    ctx.report?.({phase:'request',agent:entry.id,model,nativeModel:publicModel(state.model),thinking:state.thinkingLevel});
    io.interrupt(()=>{void io.request('abort').catch(()=>{});});
    active=true;
    // Attachments are optional. If Pi explicitly reports no image modality,
    // keep the text request alive so the Agent can inspect the project itself.
    const images=state.model?.input?.includes?.('image')===true?ctx.images:undefined;
    const result=await io.request('prompt',{message:ctx.prompt,...images?.length?{images}: {}});
    if(result?.disposition==='handled')return {answer:'',session};
    legacy=!result?.disposition;
    if(active)ctx.onSteer?.(message=>io.request('steer',{message}));
    await idle();
    return io.result;
  });
}
