import {claudeAnswers} from './agent-questions.mjs';
import {useConnection,activity,finishActivity,think,say,askUser,announce,publicText} from './agent-connection.mjs';
import {execFile} from 'node:child_process';
import {agentEnvironment,agentArguments} from './agent-catalog.mjs';

function auth(entry,ctx){
  // No prompt, no token extraction. The account JSON may include personal
  // information so reduce it to an enum before crossing the local service.
  return new Promise(resolve=>{
    execFile(entry.command,[...agentArguments(entry,ctx.cwd),'auth','status','--json'],{
      cwd:ctx.hostCwd??ctx.cwd,env:agentEnvironment(entry,process.env,ctx.cwd),signal:ctx.signal,shell:false,windowsHide:true,timeout:15000
    },(_,out)=>{
      let ok;
      try{ok=JSON.parse(out).loggedIn;}catch{}
      resolve({models:[],status:ok===false?'login':ok===true?'ready':'unknown',auth:ok===true?'authenticated':'unknown'});
    });
  });
}
export function claudeClient(entry,ctx){
  ctx.capabilityDetails={mcp:null,imageInput:true,audioInput:null,sessionResume:true,cwdVerified:null,
    modelSelection:true,reasoningSelection:true,permissionRequests:true};
  if(ctx.inspect)return auth(entry,ctx);
  const flags=['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--permission-prompt-tool','stdio'];
  if(ctx.session)flags.push('--resume',ctx.session);
  if(ctx.model)flags.push('--model',ctx.model);
  if(ctx.thinking)flags.push('--effort',ctx.thinking);
  return useConnection(entry,flags,ctx,async(io,questions)=>{
    let session;
    function identify(id){
      if(!id)return;
      if((ctx.session&&id!==ctx.session)||(session&&session!==id))throw Error('Claude Code 返回的会话与选择不一致');
      if(!session){ctx.bound(id);session=id;}
    }
    io.on(async e=>{
      if(e.type==='control_cancel_request')return questions.cancel(e.request_id);
      if(e.type==='control_request')return questions.run(e.request_id,async request=>{
        const r=e.request??{};
        if(r.subtype!=='can_use_tool')return io.send({type:'control_response',response:{subtype:'error',request_id:e.request_id,error:'Unsupported interaction. Use the native terminal.'}});
        if(r.tool_name==='AskUserQuestion'){
          const updatedInput=await claudeAnswers(request,r.input);
          if(request.requestSignal.aborted)return;
          const response=updatedInput?{behavior:'allow',updatedInput}:{behavior:'deny',message:'Question cancelled'};
          return io.send({type:'control_response',response:{subtype:'success',request_id:e.request_id,response}});
        }
        const yes=await askUser(request,{kind:'confirm',title:'Claude Code · '+publicText(r.tool_name),detail:publicText(JSON.stringify(r.input,null,2))});
        if(request.requestSignal.aborted)return;
        const answer=yes===true?{behavior:'allow',updatedInput:r.input}:{behavior:'deny',message:'Not approved'};
        return io.send({type:'control_response',response:{subtype:'success',request_id:e.request_id,response:answer}});
      });
      if(e.type==='system'&&e.subtype==='init'){
        identify(e.session_id);
        announce(ctx,e.model,ctx.thinking,entry);
      }
      if(e.type==='user'&&Array.isArray(e.message?.content)){
        for(const b of e.message.content)if(b.type==='tool_result')finishActivity(ctx,b.tool_use_id,b.is_error?'error':'returned');
      }
      if(e.type==='assistant'){
        for(const b of e.message?.content??[]){
          if(b.type==='tool_use')activity(ctx,b.name,b.id);
          if(b.type==='thinking'||b.type==='redacted_thinking')think(ctx,0);
          if(b.type==='text'&&e.message?.stop_reason!=='end_turn')say(ctx,b.text);
        }
      }
      if(e.type==='result'){
        if(e.is_error||e.subtype!=='success')return io.fail(Error(publicText(e.result||e.subtype||'Claude Code 会话中断')));
        identify(e.session_id);
        io.finish({answer:e.result??'',session,usage:e.usage});
      }
    });
    io.interrupt(()=>io.send({type:'control_request',request_id:crypto.randomUUID(),request:{subtype:'interrupt'}}));
    const content=[{type:'text',text:ctx.prompt},...(ctx.images??[]).map(b=>({type:'image',source:{type:'base64',media_type:b.mimeType,data:b.data}}))];
    io.send({type:'user',message:{role:'user',content},parent_tool_use_id:null,session_id:ctx.session||''});
    return io.result;
  });
}
