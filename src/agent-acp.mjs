import {formAnswer} from './agent-questions.mjs';
import {sameDirectory} from './agent-sessions.mjs';
import {publicProgress,useConnection,activity,finishActivity,think,say,askUser,announce,publicText} from './agent-connection.mjs';
import {workspacePermissionAllowed} from './agent-permissions.mjs';

function optionValues(option){
  const values=[];
  for(const item of option?.options??[]){
    if(Array.isArray(item.options))values.push(...item.options);
    else if(item?.value!=null)values.push(item);
  }
  return values;
}

function configOptions(result){
  return Array.isArray(result?.configOptions)?result.configOptions.map(o=>o.configId?{...o,id:o.configId}:o):[];
}

function optionKind(option){
  const text=[option?.id,option?.name,option?.category].filter(Boolean).join(' ').toLowerCase();
  if(option?.category==='model'||/model/.test(text))return 'model';
  if(option?.category==='thought_level'||/(reason|think|effort|推理)/.test(text))return 'thinking';
}

function findOption(options,kind){
  return options.find(option=>optionKind(option)===kind&&option.type==='select');
}

function requestedConfig(options,model,thinking){
  const entries=[];
  for(const [kind,value] of [['model',model],['thinking',thinking]]){
    if(value==null)continue;
    const option=findOption(options,kind);
    if(!option)throw Error(`当前 ACP Agent 未声明${kind==='model'?'模型':'推理强度'}配置能力，无法应用 VidBricks 的选择`);
    const values=optionValues(option);
    if(values.length&&!values.some(item=>item.value===value))
      throw Error(`当前 ACP Agent 不支持所选${kind==='model'?'模型':'推理强度'}，未发送`);
    entries.push({configId:option.id,value});
  }
  return entries;
}

function selectedConfig(options,kind){
  return findOption(options,kind)?.currentValue;
}

function publicModels(options){
  const model=findOption(options,'model');
  const thinking=findOption(options,'thinking');
  const efforts=optionValues(thinking).map(item=>item.value);
  return optionValues(model).map(item=>({id:item.value,name:item.name,provider:'acp',
    reasoning:!!thinking,efforts}));
}

// V2 separates prompt insertion from completion. The idle notification and
// prompt response may cross. A held prompt must not close at the previous idle.
function foreground(io,ctx,finish){
  const seen=new Map(),inflight=new Set();
  let state,sequence=0,stopReason,first=false,closed=false,latest=0,idleAt=0;
  function settle(){
    if(closed||!first||inflight.size||state!=='idle'||idleAt<latest)return;
    closed=true;ctx.onSteer?.(null);
    if(stopReason&&stopReason!=='end_turn')io.fail(Error('ACP · '+publicText(stopReason)));
    else finish();
  }
  async function submit(sessionId,prompt,initial=false){
    if(closed||(!initial&&state!=='running'))throw Error('ACP 当前无法接收追加消息');
    const marker=++sequence;
    inflight.add(marker);
    try{
      const result=initial?await io.submit('session/prompt',{sessionId,prompt}):await io.request('session/prompt',{sessionId,prompt});
      if(typeof result?.messageId!=='string'||!result.messageId)throw Error('ACP 未确认消息已插入会话');
      latest=Math.max(latest,seen.get(result.messageId)??marker);
      if(initial)first=true;
      return result;
    }finally{
      inflight.delete(marker);
      // Let the caller consume the receipt before completing the job.
      setImmediate(settle);
    }
  }
  function update(sessionId,u){
    if(closed)return;
    if(['user_message','user_message_chunk'].includes(u.sessionUpdate)&&!seen.has(u.messageId)){
      seen.set(u.messageId,++sequence);
    }
    if(u.sessionUpdate!=='state_update')return;
    const previous=state;
    state=u.state;
    stopReason=u.stopReason;
    if(state==='idle')idleAt=++sequence;
    if(previous===state)return;
    if(state==='running'){
      ctx.onSteer?.(text=>submit(sessionId,[{type:'text',text}]),'session');
    }else ctx.onSteer?.(null);
    setImmediate(settle);
  }
  return {submit,update};
}

// ACP is capability negotiated. Agents keep their own filesystem and terminal
// tools; this host does not advertise a competing filesystem or shell.
export function acpClient(entry,ctx){
  return useConnection(entry,[],ctx,async(io,questions)=>{
    const progress=publicProgress(ctx);
    let session,streaming=false,answer='',usage,thinking=false;
    let lifecycle,messageId;
    const tools=new Set(),messages=new Map();
    io.on(async e=>{
      const p=e.params??{};
      if(e.method==='$/cancel_request')return questions.cancel(p.requestId??p.id);
      if(e.method==='elicitation/create'&&e.id!=null){
        if(!streaming||p.sessionId!==session||p.mode!=='form')return io.reply(e.id,{action:'cancel'});
        return questions.run(e.id,async request=>{
          const result=await formAnswer(request,publicText(entry.name),p.message,p.requestedSchema);
          io.reply(e.id,request.requestSignal.aborted?{action:'cancel'}:result);
        });
      }
      if(e.method==='session/request_permission'&&e.id!=null)return questions.run(e.id,async request=>{
        const options=(p.options??[]).filter(o=>['allow_once','allow_always','reject_once','reject_always'].includes(o.kind));
        if(!streaming||p.sessionId!==session||!options.length||options.some(o=>typeof o.optionId!=='string'||!o.optionId)||
          new Set(options.map(o=>o.optionId)).size!==options.length)
          return io.reply(e.id,{outcome:{outcome:'cancelled'}});
        const choice=options.find(o=>o.kind==='allow_once');
        const call=lifecycle?{title:p.title,rawInput:p.subject?.toolCall?.rawInput??p.subject}:p.toolCall??{};
        if(choice&&!lifecycle){
          const raw=call.rawInput,command=raw?.command??raw;
          const task=call.kind==='execute'&&!p.permissions&&!call.permissions&&!call.locations?.length&&
            (typeof raw==='string'||Array.isArray(raw)||raw&&Object.keys(raw).every(k=>['command','cwd'].includes(k)))&&
            ctx.allowsTaskCommand?.(command,raw?.cwd??call.cwd??p.cwd)&&
            [p.cwd,call.cwd,raw?.cwd].every(dir=>dir==null||sameDirectory(ctx.cwd,dir));
          if(task||!ctx.protectProject&&workspacePermissionAllowed(ctx.cwd,{cwd:p.cwd??call.cwd,
            ...(['read','edit','delete','move'].includes(call.kind)?{paths:raw??call.locations}:{command})}))
            return io.reply(e.id,{outcome:{outcome:'selected',optionId:choice.optionId}});
        }
        const decisions=options.map(o=>({id:o.optionId,kind:o.kind,label:publicText(o.name)}));
        const value=await askUser(request,{
          kind:'confirm',title:entry.name+' · '+publicText(call.title),decisions,
          detail:publicText([p.description,JSON.stringify(call.rawInput??call.locations??call.content,null,2)].filter(Boolean).join('\n'))
        });
        if(request.requestSignal.aborted)return io.reply(e.id,{outcome:{outcome:'cancelled'}});
        // Boolean callbacks can only express a single-use decision.
        const option=decisions.find(o=>typeof value==='boolean'?o.kind===(value?'allow_once':'reject_once'):o.id===value);
        return io.reply(e.id,{outcome:option?{outcome:'selected',optionId:option.id}:{outcome:'cancelled'}});
      });
      if(e.id!=null&&e.method)return io.unsupported(e.id);
      if(e.method!=='session/update'||!streaming||p.sessionId!==session)return;
      const u=p.update;
      if(['agent_message','agent_message_chunk','tool_call'].includes(u.sessionUpdate))ctx.delivery.acknowledged();
      lifecycle?.update(session,u);
      if(lifecycle&&['agent_message','agent_message_chunk'].includes(u.sessionUpdate)){
        const prior=messages.get(u.messageId)??{text:'',key:Symbol()};
        const chunk=u.sessionUpdate==='agent_message_chunk';
        const text=chunk?prior.text+(u.content?.type==='text'?u.content.text:''):
          u.content===undefined?prior.text:(u.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('');
        ctx.replyImages?.add(chunk?[u.content]:u.content,prior.key,!chunk);
        if(!messages.has(u.messageId))messageId=u.messageId;
        messages.set(u.messageId,{text,key:prior.key});
        if(messageId===u.messageId){answer=text;progress(text);}
      }else if(u.sessionUpdate==='agent_message_chunk'){
        if(u.content?.type==='text'){answer+=u.content.text;progress(answer);}
        else ctx.replyImages?.add([u.content]);
      }
      if(u.sessionUpdate==='tool_call'||lifecycle&&u.sessionUpdate==='tool_call_update'&&!tools.has(u.toolCallId)){
        tools.add(u.toolCallId);
        if(answer){say(ctx,answer);answer='';}
        activity(ctx,u.title||u.kind,u.toolCallId);
      }
      if(u.sessionUpdate==='agent_thought_chunk'&&!thinking)think(ctx,0);
      thinking=u.sessionUpdate==='agent_thought_chunk';
      if(['tool_call','tool_call_update'].includes(u.sessionUpdate)&&['completed','failed','cancelled'].includes(u.status)){
        finishActivity(ctx,u.toolCallId,u.status==='completed'?'returned':u.status==='failed'?'error':'cancelled');
      }
      if(u.sessionUpdate==='usage_update')usage={used:u.used===undefined?usage?.used:u.used,size:u.size===undefined?usage?.size:u.size};
    });
    const info={name:'vidbricks',version:ctx.version},capabilities=ctx.confirm?{elicitation:{form:{}}}:{};
    const legacy={protocolVersion:1,clientCapabilities:capabilities,clientInfo:info};
    let response;
    try{response=await io.setup('initialize',{...legacy,protocolVersion:2,info,capabilities});}
    catch(error){
      if(![-32602,-32022].includes(error.code))throw error;
      response=await io.setup('initialize',legacy);
    }
    const v2=response.protocolVersion===2;
    if(!v2&&response.protocolVersion!==1)throw Error('Agent 未接受受支持的 ACP 版本，请使用外部会话');
    const group=response.capabilities?.session;
    if(v2&&!group)throw Error('ACP 客户端没有声明会话能力');
    const caps=v2?{sessionCapabilities:{list:true,resume:true,options:group.options},
      promptCapabilities:{image:!!group.prompt?.image,audio:!!group.prompt?.audio}}:response.agentCapabilities??{};
    const version=(v2?response.info:response.agentInfo)?.version;
    const canResume=!!(caps.loadSession||caps.sessionCapabilities?.resume);
    ctx.capabilityDetails={version,mcp:null,
      imageInput:caps.promptCapabilities?.image===true,audioInput:caps.promptCapabilities?.audio===true,sessionResume:canResume,
      modelSelection:!!caps.sessionCapabilities?.options,reasoningSelection:!!caps.sessionCapabilities?.options,
      permissionRequests:true};
    if(ctx.inspect==='sessions'){
      if(!caps.sessionCapabilities?.list)throw Error('当前 Agent 不提供会话清单，可用会话 ID 连接');
      const page=await io.setup('session/list',{cwd:ctx.cwd,...ctx.cursor?{cursor:ctx.cursor}:{}});
      return {sessions:page.sessions.filter(t=>!t.cwd||sameDirectory(t.cwd,ctx.cwd)).map(t=>({id:t.sessionId,title:publicText(t.title||t.sessionId).slice(0,160)})),cursor:page.nextCursor};
    }
    if(ctx.inspect){
      let available=[];
      if(caps.sessionCapabilities?.options){
        const result=await io.setup('session/options',{cwd:ctx.cwd});
        available=configOptions(result);
      }
      return {status:'ready',version,auth:'unknown',models:publicModels(available),
        configOptions:available,imageInput:caps.promptCapabilities?.image===true,
        resume:!!(caps.loadSession||caps.sessionCapabilities?.resume)};
    }
    // Do not send an empty MCP list. ACP agents may have their own configured
    // servers, and an explicit empty list would silently remove them.
    const options={cwd:ctx.cwd};
    let available=[];
    if(ctx.session&&!canResume)throw Error('当前 ACP 连接无法恢复指定会话，未自动新建');
    if(ctx.model||ctx.thinking||caps.sessionCapabilities?.options&&
      (ctx.capabilityRequirements?.modelSelection||ctx.capabilityRequirements?.reasoningSelection)){
      if(!caps.sessionCapabilities?.options)
        throw Error('当前 ACP Agent 未声明会话配置能力，无法应用 VidBricks 的模型或推理选择');
      const query={cwd:ctx.cwd,...ctx.session?{sessionId:ctx.session}:{}};
      available=configOptions(await io.setup('session/options',query));
      ctx.capabilityDetails.modelSelection=!!findOption(available,'model');
      ctx.capabilityDetails.reasoningSelection=!!findOption(available,'thinking');
      const selected=requestedConfig(available,ctx.model,ctx.thinking);
      if(selected.length)options.configOptions=v2?selected.map(o=>({...o,type:'select'})):selected;
    }
    let state;
    if(ctx.session){
      session=ctx.session;
      state=await io.request(caps.loadSession?'session/load':'session/resume',{...options,sessionId:session});
    }else{
      state=await io.request('session/new',options);session=state.sessionId;
    }
    if(state?.sessionId&&session!==state.sessionId)throw Error('目标 Agent 返回了不同的会话，未发送');
    if(!session||state?.cwd&&!sameDirectory(state.cwd,ctx.cwd))throw Error('无法确认原生会话或工程目录，未发送');
    ctx.capabilityDetails.cwdVerified=state?.cwd?true:null;
    const actual=configOptions(state);
    for(const entry of options.configOptions??[]){
      const applied=actual.find(option=>option.id===entry.configId);
      if(applied?.currentValue!==entry.value)throw Error(`ACP Agent 未接受所选配置 ${entry.configId}，未发送`);
    }
    ctx.preparePrompt();
    ctx.reportPrompt?.(ctx.prompt);
    ctx.bound(session,{resume:canResume});
    announce(ctx,selectedConfig(actual,'model')||ctx.model||state?.models?.currentModelId,
      selectedConfig(actual,'thinking')||ctx.thinking,entry);
    io.interrupt(()=>io.notify('session/cancel',{sessionId:session}));
    streaming=true;
    // An attachment is a convenience from the VidBricks editor. It must not
    // prevent an Agent from using its own project and video readers when the
    // negotiated ACP surface has no image input capability.
    const prompt=[{type:'text',text:ctx.prompt},...(caps.promptCapabilities?.image===true?(ctx.images??[]).map(b=>({type:'image',data:b.data,mimeType:b.mimeType})):[])];
    if(v2){
      lifecycle=foreground(io,ctx,()=>io.finish({session,answer,usage}));
      await lifecycle.submit(session,prompt,true);
      return io.result;
    }
    const result=await io.submit('session/prompt',{sessionId:session,prompt});
    if(result.stopReason!=='end_turn')throw Error('ACP · '+publicText(result.stopReason||'未完成'));
    return {session,answer,usage:result.usage??usage};
  });
}
