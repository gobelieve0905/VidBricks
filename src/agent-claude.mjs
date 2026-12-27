import {claudeAnswers,formAnswer} from './agent-questions.mjs';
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
// Only choices actually suggested by the client can persist a permission.
// The UI receives a display label and an opaque choice, never the update.
async function toolApproval(ctx,r){
  const names=new Map([['Read','读取文件'],['Write','写入文件'],['Edit','修改文件'],['Bash','运行命令']]);
  const title='Claude Code · '+(names.get(r.tool_name)||publicText(r.tool_name));
  const input=r.input;
  // Keep complete arguments visible for commands and edits. A plain read
  // only needs the file name when no other arguments were supplied.
  const simpleRead=r.tool_name==='Read'&&typeof input?.file_path==='string'&&Object.keys(input).length===1;
  const detail=publicText([r.description,r.blocked_path,simpleRead?input.file_path:JSON.stringify(input,null,2)].filter(Boolean).join('\n'));
  const scopes={session:'当前会话',localSettings:'本机当前工程',projectSettings:'工程设置（可共享）',userSettings:'所有工程'};
  const updates=(Array.isArray(r.permission_suggestions)?r.permission_suggestions:[]).filter(u=>
    u&&Object.hasOwn(scopes,u.destination)&&(
      u.type==='addRules'&&u.behavior==='allow'&&Array.isArray(u.rules)&&u.rules.length&&u.rules.every(x=>typeof x?.toolName==='string')||
      u.type==='addDirectories'&&Array.isArray(u.directories)&&u.directories.length&&u.directories.every(x=>typeof x==='string')
    ));
  const decisions=updates.length?[{id:'once',kind:'allow_once'},...updates.map((u,i)=>{
    const labels=u.type==='addRules'?u.rules.map(x=>(names.get(x.toolName)||x.toolName)+(x.ruleContent?' ('+x.ruleContent+')':' （全部操作）')):
      u.directories.map(path=>'添加工作目录 '+path);
    return {id:'update-'+i,kind:u.destination==='session'?'allow_session':'allow_always',
      label:publicText(scopes[u.destination]+' · '+labels.join('、'))};
  }),{id:'deny',kind:'reject_once'}]:undefined;
  const value=await askUser(ctx,{kind:'confirm',title,detail,decisions});
  const update=updates.find((_,i)=>value==='update-'+i);
  if(value!==true&&!(decisions&&value==='once')&&!update)return {behavior:'deny',message:'Not approved'};
  return {behavior:'allow',updatedInput:r.input,...update?{updatedPermissions:[update]}:{}};
}

export function claudeClient(entry,ctx){
  ctx.capabilityDetails={mcp:null,imageInput:true,audioInput:null,sessionResume:true,cwdVerified:null,
    modelSelection:true,reasoningSelection:true,permissionRequests:true};
  if(ctx.inspect)return auth(entry,ctx);
  ctx.preparePrompt();
  ctx.reportPrompt?.(ctx.prompt);
  const flags=['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--include-partial-messages','--permission-prompt-tool','stdio'];
  if(ctx.session)flags.push('--resume',ctx.session);
  if(ctx.model)flags.push('--model',ctx.model);
  if(ctx.thinking)flags.push('--effort',ctx.thinking);
  return useConnection(entry,flags,ctx,async(io,questions)=>{
    let session,open=false,ended=false,timer;
    const first=crypto.randomUUID(),pending=new Map();
    const user=(uuid,content)=>({type:'user',uuid,origin:{kind:'human'},message:{role:'user',content},
      parent_tool_use_id:null,session_id:session||ctx.session||''});
    // A stream may merge the extra message or answer it in a subsequent
    // result. Never treat a write to stdin as a receipt.
    function add(message){
      if(!open||ended)throw Error('Claude Code 当前不能接收追加消息');
      const id=crypto.randomUUID(),receipt=Promise.withResolvers();
      pending.set(id,receipt);
      if(!io.send(user(id,[{type:'text',text:message}]))){
        pending.delete(id);throw Error('Claude Code 连接已关闭');
      }
      return receipt.promise;
    }
    function closePending(){
      clearTimeout(timer);
      open=false;ended=true;
      for(const receipt of pending.values())receipt.reject(Error('Claude Code 未确认追加消息，请核对原生会话'));
      pending.clear();
    }
    function acknowledge(e){
      if(e.parent_tool_use_id||!session||e.session_id!==session)return;
      const ids=Array.isArray(e.user_message_uuids)?e.user_message_uuids:[e.user_message_uuid];
      if(!open&&!ended&&['assistant','stream_event'].includes(e.type)&&Array.isArray(e.user_message_uuids)&&ids.includes(first)){
        open=true;ctx.onSteer?.(add,'session');
      }
      for(const id of ids){
        if(!pending.has(id))continue;
        pending.get(id).resolve({messageId:id});
        pending.delete(id);
        clearTimeout(timer);
      }
    }
    function identify(id){
      if(!id)return;
      if((ctx.session&&id!==ctx.session)||(session&&session!==id))throw Error('Claude Code 返回的会话与选择不一致');
      if(!session){ctx.bound(id);session=id;}
    }
    io.on(async e=>{
      if(['assistant','stream_event','result'].includes(e.type)){
        if(e.parent_tool_use_id&&e.type==='result')return;
        if(!e.parent_tool_use_id)ctx.delivery.acknowledged();
        if(e.type==='result'&&(e.is_error||e.subtype!=='success'))return io.fail(Error(publicText(e.result||e.subtype||'Claude Code 会话中断')));
        if(!e.parent_tool_use_id)identify(e.session_id);
        acknowledge(e);
      }
      if(e.type==='control_cancel_request')return questions.cancel(e.request_id);
      if(e.type==='control_request')return questions.run(e.request_id,async request=>{
        const r=e.request??{};
        if(r.subtype==='elicitation'){
          const response=(r.mode??'form')==='form'?await formAnswer(request,publicText(r.mcp_server_name||'Claude Code'),r.message,r.requested_schema??r.requestedSchema):{action:'decline'};
          if(!request.requestSignal.aborted)io.send({type:'control_response',response:{subtype:'success',request_id:e.request_id,response}});
          return;
        }
        if(r.subtype!=='can_use_tool')return io.send({type:'control_response',response:{subtype:'error',request_id:e.request_id,error:'Unsupported interaction. Use the native terminal.'}});
        if(r.tool_name==='AskUserQuestion'){
          const updatedInput=await claudeAnswers(request,r.input);
          if(request.requestSignal.aborted)return;
          const response=updatedInput?{behavior:'allow',updatedInput}:{behavior:'deny',message:'Question cancelled'};
          return io.send({type:'control_response',response:{subtype:'success',request_id:e.request_id,response}});
        }
        const answer=await toolApproval(request,r);
        if(request.requestSignal.aborted)return;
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
          if(ctx.replyImages&&!e.parent_tool_use_id&&!e.isReplay&&session&&e.session_id===session&&
            e.message?.role==='assistant'&&b.type==='image'){
            const source=b.source?.type==='base64'?b.source:undefined;
            ctx.replyImages.add([{type:'image',data:source?.data,mimeType:source?.media_type,annotations:b.annotations}]);
          }
          if(b.type==='tool_use')activity(ctx,b.name,b.id);
          if(b.type==='thinking'||b.type==='redacted_thinking')think(ctx,0);
          if(b.type==='text'&&e.message?.stop_reason!=='end_turn')say(ctx,b.text);
        }
      }
      if(e.type==='result'){
        const result={answer:e.result??'',session,usage:e.usage};
        if(pending.size){
          // The first result may precede an already queued follow-up.
          // A hook can drop input altogether, so do not wait indefinitely.
          if(result.answer)say(ctx,result.answer);
          clearTimeout(timer);
          if(!(e.queued_turn_count>0))timer=setTimeout(()=>{closePending();io.finish(result);},30000);
          return;
        }
        ended=true;ctx.onSteer?.(null);
        io.finish(result);
      }
    });
    io.interrupt(()=>io.send({type:'control_request',request_id:crypto.randomUUID(),request:{subtype:'interrupt'}}));
    const content=[{type:'text',text:ctx.prompt},...(ctx.images??[]).map(b=>({type:'image',source:{type:'base64',media_type:b.mimeType,data:b.data}}))];
    if(!io.send(user(first,content)))throw Error('Claude Code 连接已关闭');
    ctx.delivery.sent();
    try{return await io.result;}
    finally{closePending();}
  });
}
