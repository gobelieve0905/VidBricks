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
  return Array.isArray(result?.configOptions)?result.configOptions:[];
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

// ACP v1 is capability negotiated. Agents keep their own filesystem and terminal
// tools; this host does not advertise a competing filesystem or shell.
export function acpClient(entry,ctx){
  return useConnection(entry,[],ctx,async(io,questions)=>{
    const progress=publicProgress(ctx);
    let session,streaming=false,answer='',usage,thinking=false;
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
        const call=p.toolCall??{};
        if(choice){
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
          detail:publicText(JSON.stringify(call.rawInput??call.locations??call.content??{},null,2))
        });
        if(request.requestSignal.aborted)return io.reply(e.id,{outcome:{outcome:'cancelled'}});
        // Boolean callbacks can only express a single-use decision.
        const option=decisions.find(o=>typeof value==='boolean'?o.kind===(value?'allow_once':'reject_once'):o.id===value);
        return io.reply(e.id,{outcome:option?{outcome:'selected',optionId:option.id}:{outcome:'cancelled'}});
      });
      if(e.id!=null&&e.method)return io.unsupported(e.id);
      if(e.method!=='session/update'||!streaming||p.sessionId!==session)return;
      const u=p.update;
      if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text'){answer+=u.content.text;progress(answer);}
      if(u.sessionUpdate==='tool_call'){
        if(answer){say(ctx,answer);answer='';}
        activity(ctx,u.title||u.kind,u.toolCallId);
      }
      if(u.sessionUpdate==='agent_thought_chunk'&&!thinking)think(ctx,0);
      thinking=u.sessionUpdate==='agent_thought_chunk';
      if(['tool_call','tool_call_update'].includes(u.sessionUpdate)&&['completed','failed','cancelled'].includes(u.status)){
        finishActivity(ctx,u.toolCallId,u.status==='completed'?'returned':u.status==='failed'?'error':'cancelled');
      }
      if(u.sessionUpdate==='usage_update')usage={used:u.used,size:u.size};
    });
    const response=await io.setup('initialize',{protocolVersion:1,clientCapabilities:ctx.confirm?{elicitation:{form:{}}}:{},clientInfo:{name:'vidbricks',version:ctx.version}});
    if(response.protocolVersion!==1)throw Error('Agent 未接受 ACP v1，请使用外部会话');
    const caps=response.agentCapabilities??{};
    const canResume=!!(caps.loadSession||caps.sessionCapabilities?.resume);
    ctx.capabilityDetails={version:response.agentInfo?.version,mcp:null,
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
      return {status:'ready',version:response.agentInfo?.version,auth:'unknown',models:publicModels(available),
        configOptions:available,imageInput:caps.promptCapabilities?.image===true,
        resume:!!(caps.loadSession||caps.sessionCapabilities?.resume)};
    }
    // Do not send an empty MCP list. ACP agents may have their own configured
    // servers, and an explicit empty list would silently remove them.
    const options={cwd:ctx.cwd};
    let available=[];
    if(ctx.session&&!canResume)throw Error('当前 ACP 连接无法恢复指定会话，未自动新建');
    if(ctx.model||ctx.thinking){
      if(!caps.sessionCapabilities?.options)
        throw Error('当前 ACP Agent 未声明会话配置能力，无法应用 VidBricks 的模型或推理选择');
      const query={cwd:ctx.cwd,...ctx.session?{sessionId:ctx.session}:{}};
      available=configOptions(await io.setup('session/options',query));
      const selected=requestedConfig(available,ctx.model,ctx.thinking);
      if(selected.length)options.configOptions=selected;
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
    ctx.bound(session,{resume:!!(caps.loadSession||caps.sessionCapabilities?.resume)});
    const actual=configOptions(state);
    for(const entry of options.configOptions??[]){
      const applied=actual.find(option=>option.id===entry.configId);
      if(applied?.currentValue!==entry.value)throw Error(`ACP Agent 未接受所选配置 ${entry.configId}，未发送`);
    }
    announce(ctx,selectedConfig(actual,'model')||ctx.model||state?.models?.currentModelId,
      selectedConfig(actual,'thinking')||ctx.thinking,entry);
    io.interrupt(()=>io.notify('session/cancel',{sessionId:session}));
    streaming=true;
    // An attachment is a convenience from the VidBricks editor. It must not
    // prevent an Agent from using its own project and video readers when the
    // negotiated ACP surface has no image input capability.
    const prompt=[{type:'text',text:ctx.prompt},...(caps.promptCapabilities?.image===true?(ctx.images??[]).map(b=>({type:'image',data:b.data,mimeType:b.mimeType})):[])];
    const result=await io.request('session/prompt',{sessionId:session,prompt});
    if(result.stopReason!=='end_turn')throw Error('ACP · '+publicText(result.stopReason||'未完成'));
    return {session,answer,usage:result.usage??usage};
  });
}
