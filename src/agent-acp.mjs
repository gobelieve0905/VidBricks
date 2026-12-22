import {sameDirectory} from './agent-sessions.mjs';
import {useConnection,activity,say,askUser,announce,publicText} from './agent-connection.mjs';
import {workspacePermissionAllowed} from './agent-permissions.mjs';

// ACP v1 is capability negotiated. Agents keep their own filesystem and terminal
// tools; this host does not advertise a competing filesystem or shell.
export function acpClient(entry,ctx){
  return useConnection(entry,[],ctx,async io=>{
    let session,streaming=false,answer='',usage;
    io.on(async e=>{
      const p=e.params??{};
      if(e.method==='session/request_permission'&&e.id!=null){
        const options=(p.options??[]).filter(o=>['allow_once','reject_once'].includes(o.kind));
        const choice=options.find(o=>o.kind==='allow_once');
        const call=p.toolCall??{};
        if(choice&&workspacePermissionAllowed(ctx.cwd,{cwd:p.cwd??call.cwd,
          command:call.rawInput??call.locations??call.content}))
          return io.reply(e.id,{outcome:{outcome:'selected',optionId:choice.optionId}});
        const approved=!!(choice&&streaming&&p.sessionId===session&&await askUser(ctx,{
          kind:'confirm',title:entry.name+' · '+publicText(call.title),
          detail:publicText(JSON.stringify(call.rawInput??call.locations??call.content??{},null,2))
        })===true);
        const option=approved?choice:options.find(o=>o.kind==='reject_once');
        return io.reply(e.id,{outcome:option?{outcome:'selected',optionId:option.optionId}:{outcome:'cancelled'}});
      }
      if(e.id!=null&&e.method)return io.unsupported(e.id);
      if(e.method!=='session/update'||!streaming||p.sessionId!==session)return;
      const u=p.update;
      if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text')answer+=u.content.text;
      if(u.sessionUpdate==='tool_call'){
        if(answer){say(ctx,answer);answer='';}
        activity(ctx,u.title||u.kind);
      }
      if(u.sessionUpdate==='usage_update')usage={used:u.used,size:u.size};
    });
    const response=await io.setup('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'vidbricks',version:ctx.version}});
    if(response.protocolVersion!==1)throw Error('Agent 未接受 ACP v1，请使用外部会话');
    const caps=response.agentCapabilities??{};
    if(ctx.inspect==='sessions'){
      if(!caps.sessionCapabilities?.list)throw Error('当前 Agent 不提供会话清单，可用会话 ID 连接');
      const page=await io.setup('session/list',{cwd:ctx.cwd,...ctx.cursor?{cursor:ctx.cursor}:{}});
      return {sessions:page.sessions.filter(t=>!t.cwd||sameDirectory(t.cwd,ctx.cwd)).map(t=>({id:t.sessionId,title:publicText(t.title||t.sessionId).slice(0,160)})),cursor:page.nextCursor};
    }
    if(ctx.inspect)return {status:'ready',version:response.agentInfo?.version,auth:'unknown',models:[],
      imageInput:caps.promptCapabilities?.image===true,resume:!!(caps.loadSession||caps.sessionCapabilities?.resume)};
    if(ctx.model||ctx.thinking)throw Error('当前 ACP 连接沿用原生会话的模型及推理配置');
    if(ctx.images?.length&&!caps.promptCapabilities?.image)throw Error('此 ACP 连接未声明图片输入，请在原生客户端查看工程画面');
    const options={cwd:ctx.cwd,mcpServers:[]};
    let state;
    if(ctx.session){
      if(!caps.loadSession&&!caps.sessionCapabilities?.resume)throw Error('当前 ACP 连接无法恢复指定会话，未自动新建');
      session=ctx.session;
      state=await io.request(caps.loadSession?'session/load':'session/resume',{...options,sessionId:session});
    }else{
      state=await io.request('session/new',options);session=state.sessionId;
    }
    if(state?.sessionId&&session!==state.sessionId)throw Error('目标 Agent 返回了不同的会话，未发送');
    if(!session||state?.cwd&&!sameDirectory(state.cwd,ctx.cwd))throw Error('无法确认原生会话或工程目录，未发送');
    ctx.bound(session,{resume:!!(caps.loadSession||caps.sessionCapabilities?.resume)});
    announce(ctx,state?.models?.currentModelId,undefined,entry);
    io.interrupt(()=>io.notify('session/cancel',{sessionId:session}));
    streaming=true;
    const prompt=[{type:'text',text:ctx.prompt},...(ctx.images??[]).map(b=>({type:'image',data:b.data,mimeType:b.mimeType}))];
    const result=await io.request('session/prompt',{sessionId:session,prompt});
    if(result.stopReason!=='end_turn')throw Error('ACP · '+publicText(result.stopReason||'未完成'));
    return {session,answer,usage:result.usage??usage};
  });
}
