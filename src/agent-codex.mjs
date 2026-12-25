import {turnUsage} from './native-usage.mjs';
import {publicProgress,activity,finishActivity,think,announce,askUser,publicText,say,useConnection} from './agent-connection.mjs';
import {sameDirectory} from './agent-sessions.mjs';
import {workspacePermissionAllowed,filesystemPermissionRequest} from './agent-permissions.mjs';

// Per conversation only. Do not edit the native client's config or infer
// elevated access from a project, a prompt, or a saved thread ID.
function permissionOverride(ctx){
  switch(ctx.codexAccess){
    case undefined: case '': return;
    case 'auto': return {approvalPolicy:'on-request',approvalsReviewer:'auto_review',
      sandbox:ctx.protectProject?'read-only':'workspace-write'};
    case 'manual': return {approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:'read-only'};
    case 'full': return {approvalPolicy:'never',sandbox:'danger-full-access'};
    default: throw Error('未知的 Codex 权限模式');
  }
}

// The native client owns execution and policy enforcement. VidBricks
// supplies a per-chat override only when selected by the user.
async function question(io,ctx,{id,method,params:q},items){
  const prompt=(title,detail)=>askUser(ctx,{kind:'confirm',title,detail:publicText(detail)});
  if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
    const item=items.get(q.itemId);
    const action=q.command||item?.command||item?.changes?.map(c=>[c.path,c.diff].join('\n')).join('\n')||
      (q.grantRoot?'Write access to '+q.grantRoot:null);
    const cwd=q.cwd??item?.cwd;
    const command=method==='item/commandExecution/requestApproval';
    // A one-shot approval only for the live editor bridge, including on a
    // read-only terminal. The host enforces the same draft scope as MCP.
    const extra=(q.kind!=null&&q.kind!=='command')||q.environmentId||q.additionalPermissions||
      q.networkApprovalContext||q.proposedNetworkPolicyAmendments?.length||q.permissions||q.grantRoot;
    if(ctx.codexAccess!=='manual'&&command&&!extra&&ctx.allowsTaskCommand?.(action,cwd)&&
       (!item?.command||JSON.stringify(item.command)===JSON.stringify(action))&&
       (!item?.cwd||sameDirectory(item.cwd,cwd))&&
       (q.availableDecisions==null||Array.isArray(q.availableDecisions)&&q.availableDecisions.includes('accept')))
      return io.reply(id,{decision:'accept'});
    const allowed=!(command&&extra)&&workspacePermissionAllowed(ctx.cwd,{cwd,
      command:method.includes('commandExecution')?action:undefined,
      paths:method.includes('fileChange')?[q.grantRoot,item?.changes?.map(c=>c.path)]:undefined});
    if(ctx.codexAccess!=='manual'&&!ctx.protectProject&&allowed)return io.reply(id,{decision:'accept'});
    const grant=action&&await prompt(method.includes('commandExecution')?'Codex · 运行命令':'Codex · 写入文件',
      [q.cwd,q.reason,action].filter(Boolean).join('\n'));
    return io.reply(id,{decision:grant===true?'accept':'decline'});
  }
  if(method==='item/permissions/requestApproval'){
    if(ctx.codexAccess!=='manual'&&!ctx.protectProject&&filesystemPermissionRequest(q.permissions)&&workspacePermissionAllowed(ctx.cwd,{cwd:q.cwd,permissions:q.permissions}))
      return io.reply(id,{permissions:q.permissions,scope:'turn'});
    const ok=await prompt('Codex · 本轮权限',[q.reason,JSON.stringify(q.permissions,null,2)].filter(Boolean).join('\n'));
    return io.reply(id,{permissions:ok===true?q.permissions:{},scope:'turn'});
  }
  if(method==='item/tool/requestUserInput'){
    const answers=Object.create(null);
    for(const item of q.questions??[]){
      if(item.isSecret)continue;
      const value=await askUser(ctx,{kind:'text',title:publicText(item.header),detail:publicText(item.question),
        choices:item.options?.map(o=>o.label)});
      answers[item.id]={answers:typeof value==='string'?[value]:[]};
    }
    return io.reply(id,{answers});
  }
  if(method==='mcpServer/elicitation/request'){
    const request=q.request??{};
    const mode=request.mode;
    const form=['form','openai/form','openaiForm'].includes(mode)||!!request.requestedSchema;
    const meta=q._meta??request._meta??null;
    const detail=[q.serverName&&`MCP ${q.serverName}`,request.message,
      form&&request.requestedSchema&&'请按 requestedSchema 粘贴 JSON：'+JSON.stringify(request.requestedSchema),
      mode==='url'&&request.url&&`外部页面：${request.url}`].filter(Boolean).join('\n');
    if(form){
      const value=await askUser(ctx,{kind:'text',title:'Codex · MCP 信息请求',detail:publicText(detail)});
      if(typeof value!=='string'||!value.trim())return io.reply(id,{action:'decline',content:null,_meta:meta});
      let content;
      try{content=JSON.parse(value);}catch{return io.reply(id,{action:'decline',content:null,_meta:meta});}
      if(!content||typeof content!=='object'||Array.isArray(content))
        return io.reply(id,{action:'decline',content:null,_meta:meta});
      return io.reply(id,{action:'accept',content,_meta:meta});
    }
    const ok=await askUser(ctx,{kind:'confirm',title:'Codex · MCP 外部请求',detail:publicText(detail)});
    return io.reply(id,{action:ok===true?'accept':'decline',content:null,_meta:meta});
  }
  io.unsupported(id);
}

function normalizeModel(m){
  return {id:m.model||m.id,name:m.displayName,provider:'codex',imageInput:m.inputModalities?.includes('image'),
    reasoning:!!m.supportedReasoningEfforts?.length,efforts:m.supportedReasoningEfforts?.map(x=>x.reasoningEffort)};
}
export function codexClient(entry,ctx){
  return useConnection(entry,['app-server'],ctx,async io=>{
    const items=new Map(),messages=new Map(),progress=publicProgress(ctx);
    let thread,turn,answer='',usage,started,permissionMs=0,waiting=0,waitStart;
    const count=turnUsage(!!ctx.session);
    io.on(async e=>{
      const p=e.params??{};
      if('id' in e&&e.method){
        if((p.threadId&&thread&&thread!==p.threadId)||(p.turnId&&turn&&turn!==p.turnId))return io.unsupported(e.id);
        const approval=e.method.endsWith('/requestApproval');
        if(approval){
          if(!waiting)waitStart=performance.now();
          waiting++;
        }
        try{return await question(io,ctx,e,items);}
        finally{
          if(approval&&--waiting===0)permissionMs+=performance.now()-waitStart;
        }
      }
      if(!thread||p.threadId!==thread||turn&&p.turnId&&p.turnId!==turn)return;
      if(e.method==='turn/started')turn=p.turn.id;
      if(e.method==='item/started'){
        const item=p.item;
        if(['commandExecution','fileChange'].includes(item.type))items.set(item.id,item);
        if(!['userMessage','agentMessage','reasoning','plan'].includes(item.type))activity(ctx,item.tool||item.type,item.id);
        if(item.type==='reasoning')think(ctx,0);
      }
      if(e.method==='item/agentMessage/delta'&&p.itemId&&typeof p.delta==='string'){
        const message=(messages.get(p.itemId)??'')+p.delta;
        messages.set(p.itemId,message);
        progress(message);
      }
      if(e.method==='item/completed'){
        const item=p.item;
        items.delete(item.id);
        finishActivity(ctx,item.id,item.status==='failed'||item.exitCode>0||item.error?'error':
          ['declined','cancelled','interrupted'].includes(item.status)?'cancelled':'returned');
        if(item.type==='agentMessage'){
          const text=item.text||messages.get(item.id);
          messages.delete(item.id);
          if(text)answer=text;
          if(item.phase==='commentary')say(ctx,text);
        }
      }
      if(e.method==='thread/tokenUsage/updated')usage=count(p.tokenUsage);
      if(e.method==='turn/completed'&&(!turn||turn===p.turn.id)){
        if(p.turn.status!=='completed')return io.fail(Error(publicText(p.turn.error?.message??'Codex · '+p.turn.status)));
        if(ctx.capabilityDetails.taskChannel){
          const state=ctx.capabilityDetails.taskChannel;
          if(ctx.taskTransports?.has('stdio'))state.stdioReady=true;
          if(ctx.taskTransports?.has('cli'))state.cliWritable=true;
        }
        ctx.report?.({phase:'nativeUsage',usage,permissionMs:Math.round(permissionMs),
          nativeTurnMs:Math.round(performance.now()-started),initialImages:ctx.images?.length??0});
        io.finish({answer,session:thread,usage});
      }
      if(e.method==='error'&&p.willRetry===false)io.fail(Error(publicText(p.error?.message??'Codex 会话中断')));
    });
    await io.setup('initialize',{clientInfo:{name:'vidbricks',title:'VidBricks',version:ctx.version}});
    io.notify('initialized',{});
    const mcp=ctx.mcpInjection;
    ctx.capabilityDetails={...ctx.capabilityDetails,mcp:mcp?.status==='configured',mcpInjection:mcp?.status??'unavailable',imageInput:true,audioInput:null,sessionResume:true,
      modelSelection:true,reasoningSelection:true,permissionRequests:true};
    if(ctx.inspect){
      if(ctx.inspect==='sessions'){
        const list=await io.setup('thread/list',{cwd:ctx.cwd,limit:50,...(ctx.cursor?{cursor:ctx.cursor}:{})});
        return {sessions:list.data.filter(t=>sameDirectory(t.cwd,ctx.cwd)).map(t=>({id:t.id,title:publicText(t.name||t.preview||t.id).slice(0,160)})),cursor:list.nextCursor};
      }
      const account=ctx.inspect==='catalog'?{}:await io.setup('account/read',{refreshToken:false});
      const models=[];
      let cursor;
      do{
        const page=await io.setup('model/list',{...(cursor?{cursor}:{})});
        models.push(...page.data.filter(m=>!m.hidden).map(normalizeModel));
        cursor=page.nextCursor;
      }while(cursor);
      return {status:!account.account&&account.requiresOpenaiAuth?'login':'ready',models,auth:account.account?'authenticated':'unknown'};
    }
    const permissions=permissionOverride(ctx);
    const threadOptions={...permissions,...(mcp?.config?{config:mcp.config}:{})};
    const native=ctx.session
      ?await io.request('thread/resume',{threadId:ctx.session,...threadOptions})
      :await io.request('thread/start',{cwd:ctx.cwd,ephemeral:false,...threadOptions,...ctx.developerInstructions?{developerInstructions:ctx.developerInstructions}:{}});
    thread=native.thread.id;
    if(ctx.session&&thread!==ctx.session)throw Error('返回的 Codex 会话不一致，未发送');
    for(const dir of [native.cwd,native.thread.cwd])if(dir&&!sameDirectory(dir,ctx.cwd))throw Error('Codex 会话工作目录不同，请在原工程连接');
    ctx.capabilityDetails.cwdVerified=native.cwd||native.thread.cwd?true:null;
    const policy=native.sandbox??native.sandboxPolicy;
    const type=typeof policy==='string'?policy:policy?.type;
    const mode=typeof type==='string'?type.replace(/[-_]/g,'').toLowerCase():null;
    const reviewer=native.approvalsReviewer;
    const protectedTurn=ctx.protectProject&&ctx.codexAccess!=='full';
    if(permissions){
      const matches=reviewer===permissions.approvalsReviewer||
        (ctx.codexAccess==='auto'&&reviewer==='guardian_subagent');
      if(mode!==permissions.sandbox.replaceAll('-','')||native.approvalPolicy!==permissions.approvalPolicy||
         (permissions.approvalsReviewer&&!matches)){
        throw Error('当前 Codex 未确认所选权限模式，未发送任务。请检查客户端支持和管理策略，或改用其他权限模式。');
      }
    }
    if(ctx.draftTicket){
      const readOnly=protectedTurn||mode==='readonly';
      ctx.capabilityDetails.taskChannel={
        preferred:mcp?.status==='configured'?'stdio':'auto',
        cliWritable:readOnly?false:null,stdioReady:ctx.taskTransports?.has('stdio')||null
      };
    }
    const full=mode==='dangerfullaccess';
    ctx.capabilityDetails.nativePermissions={
      ...(permissions?{accessMode:ctx.codexAccess,approvalsReviewer:reviewer??null}:{}),
      sandbox:protectedTurn?'readOnly':type??null,approvalPolicy:typeof native.approvalPolicy==='string'?native.approvalPolicy:null,
      workspaceWrite:protectedTurn||mode==='readonly'?false:mode==='workspacewrite'||full?true:null,
      network:protectedTurn?false:full?true:typeof policy?.networkAccess==='boolean'?policy.networkAccess:null
    };
    if((ctx.capabilityRequirements?.workspaceWrite||ctx.capabilityRequirements?.nativePermissions?.workspaceWrite)&&
      ctx.capabilityDetails.nativePermissions.workspaceWrite!==true)throw Error('原生工作区写入权限未确认，未发送任务');
    if(native.thread.status?.type==='active')throw Error('此 Codex 会话仍在执行任务，请稍后连接');
    ctx.bound(thread);
    announce(ctx,ctx.model||native.model,ctx.thinking||native.reasoningEffort,entry);
    const channel=ctx.capabilityDetails.taskChannel;
    const routing=channel?.preferred==='stdio'
      ?(channel.cliWritable===false?'本轮终端为只读。':'')+'VidBricks MCP '+(channel.stdioReady?'已与草稿通道连通':'已配置，可先发现并调用工具确认连接')+
        '，优先直接调用本轮工具读取媒体、制作和暂存候选。任务 CLI 可备用，无需手动申请提权。原生工具照常使用。':'';
    const prompt=routing?[ctx.prompt,routing].join('\n\n'):ctx.prompt;
    ctx.reportPrompt?.(prompt);
    const input=[{type:'text',text:prompt,text_elements:[]},...(ctx.images??[]).map(b=>({type:'image',url:'data:'+b.mimeType+';base64,'+b.data}))];
    io.interrupt(()=>{if(turn)io.notify('turn/interrupt',{threadId:thread,turnId:turn});});
    started=performance.now();
    const turnPermissions=permissions?{approvalPolicy:permissions.approvalPolicy,
      ...(permissions.approvalsReviewer?{approvalsReviewer:reviewer}:{}),
      ...(typeof policy==='object'?{sandboxPolicy:policy}:{})}:
      protectedTurn?{sandboxPolicy:{type:'readOnly',networkAccess:false}}:{};
    const created=await io.request('turn/start',{threadId:thread,input,...turnPermissions,...ctx.model?{model:ctx.model}:{},...ctx.thinking?{effort:ctx.thinking}:{}});
    turn=created.turn.id;
    io.interrupt(()=>{void io.request('turn/interrupt',{threadId:thread,turnId:turn}).catch(()=>{});});
    ctx.onSteer?.(message=>io.request('turn/steer',{threadId:thread,expectedTurnId:turn,input:[{type:'text',text:message,text_elements:[]}]}));
    return io.result;
  });
}
