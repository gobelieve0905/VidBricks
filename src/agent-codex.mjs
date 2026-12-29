import {askPages,choiceQuestion,formAnswer} from './agent-questions.mjs';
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

// Keep the native decision object on the server. A boolean can authorize
// one operation only, never a session or a permanent policy change.
function commandChoices(q){
  const supplied=q.availableDecisions;
  const choices=supplied??['accept','acceptForSession',
    ...(q.proposedExecpolicyAmendment?[{acceptWithExecpolicyAmendment:{execpolicy_amendment:q.proposedExecpolicyAmendment}}]:[]),
    ...(Array.isArray(q.proposedNetworkPolicyAmendments)?q.proposedNetworkPolicyAmendments.map(rule=>({applyNetworkPolicyAmendment:{network_policy_amendment:rule}})):[]),
    'decline','cancel'];
  if(!Array.isArray(choices))return [];
  const kinds={accept:'allow_once',acceptForSession:'allow_session',decline:'reject_once',cancel:'stop_turn'};
  const rows=[];
  for(const value of choices){
    let kind,label;
    if(typeof value==='string'&&Object.hasOwn(kinds,value))kind=kinds[value];
    else if(value&&typeof value==='object'&&Object.keys(value).length===1){
      const rule=value.acceptWithExecpolicyAmendment?.execpolicy_amendment;
      const network=value.applyNetworkPolicyAmendment?.network_policy_amendment;
      if(Array.isArray(rule)&&rule.length&&rule.every(s=>typeof s==='string'&&s.trim())){
        kind='allow_always';label=publicText(JSON.stringify(rule));
      }else if(network?.host&&['allow','deny'].includes(network.action)){
        kind=network.action==='allow'?'allow_always':'reject_always';
        label=publicText(network.host);
      }
    }
    if(kind)rows.push({id:'decision-'+rows.length,kind,label,value});
  }
  return rows;
}
async function decide(ctx,title,detail,rows){
  if(!rows.length)return;
  const value=await askUser(ctx,{kind:'confirm',title,detail:publicText(detail),
    decisions:rows.map(({kind,label,id})=>({kind,label,id}))});
  return rows.find(r=>typeof value==='boolean'?(value?['allow_once','allow_turn'].includes(r.kind):r.kind==='reject_once'):r.id===value)?.value;
}

// The native client owns execution and policy enforcement. VidBricks
// supplies a per-chat override only when selected by the user.
async function question(io,ctx,{id,method,params:q},items){
  if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
    const item=items.get(q.itemId);
    const action=q.command||item?.command||item?.changes?.map(c=>[c.path,c.diff].join('\n')).join('\n')||
      (q.grantRoot?'Write access to '+q.grantRoot:null);
    const cwd=q.cwd??item?.cwd;
    const command=method==='item/commandExecution/requestApproval';
    // A one-shot approval only for the live editor bridge, including on a
    // read-only terminal. The host enforces the same draft scope as MCP.
    const rows=commandChoices(q);
    const once=rows.some(r=>r.kind==='allow_once');
    const extra=(q.kind!=null&&q.kind!=='command')||q.environmentId||q.additionalPermissions||
      q.networkApprovalContext||q.proposedNetworkPolicyAmendments?.length||q.permissions||q.grantRoot;
    if(once&&ctx.codexAccess!=='manual'&&command&&!extra&&ctx.allowsTaskCommand?.(action,cwd)&&
       (!item?.command||JSON.stringify(item.command)===JSON.stringify(action))&&
       (!item?.cwd||sameDirectory(item.cwd,cwd)))
      return io.reply(id,{decision:'accept'});
    const allowed=!(command&&extra)&&workspacePermissionAllowed(ctx.cwd,{cwd,
      command:method.includes('commandExecution')?action:undefined,
      paths:method.includes('fileChange')?[q.grantRoot,item?.changes?.map(c=>c.path)]:undefined});
    if(once&&ctx.codexAccess!=='manual'&&!ctx.protectProject&&allowed)return io.reply(id,{decision:'accept'});
    const network=q.networkApprovalContext;
    const title=network?'Codex · 网络访问 · '+publicText(network.host):command?'Codex · 运行命令':'Codex · 写入文件';
    const detail=[network&&'访问 '+publicText(network.host)+'（'+publicText(network.protocol).toUpperCase()+'）',q.environmentId,cwd,q.reason,action,
      q.additionalPermissions&&JSON.stringify(q.additionalPermissions,null,2)].filter(Boolean).join('\n');
    const decision=(action||network?.host)?await decide(ctx,title,detail,rows):undefined;
    return io.reply(id,{decision:decision??(rows.some(r=>r.value==='cancel')&&!rows.some(r=>r.value==='decline')?'cancel':'decline')});
  }
  if(method==='item/permissions/requestApproval'){
    if(ctx.codexAccess!=='manual'&&!ctx.protectProject&&filesystemPermissionRequest(q.permissions)&&workspacePermissionAllowed(ctx.cwd,{cwd:q.cwd,permissions:q.permissions}))
      return io.reply(id,{permissions:q.permissions,scope:'turn'});
    const scope=await decide(ctx,'Codex · 请求权限',[q.reason,JSON.stringify(q.permissions,null,2)].filter(Boolean).join('\n'),[
      {id:'turn',kind:'allow_turn',value:'turn'},{id:'session',kind:'allow_session',value:'session'},
      {id:'decline',kind:'reject_once'}]);
    return io.reply(id,{permissions:scope?q.permissions:{},scope:scope??'turn'});
  }
  if(method==='item/tool/requestUserInput'){
    const answers=Object.create(null),pages=[],keys=[];
    for(const item of q.questions??[]){
      if(!item||item.isSecret||!item.id)continue;
      if(Object.hasOwn(answers,item.id))return io.reply(id,{answers:{}});
      const request=choiceQuestion(item,{allowOther:item.isOther===true});
      answers[item.id]={answers:[]};
      if(request){keys.push(item.id);pages.push(request);}
    }
    const values=await askPages(ctx,pages);
    if(ctx.requestSignal.aborted)return;
    values?.forEach((v,i)=>{if(typeof v==='string')answers[keys[i]].answers=[v];});
    return io.reply(id,{answers});
  }
  if(method==='mcpServer/elicitation/request'){
    const request=q.request??q;
    const mode=request.mode;
    const form=['form','openai/form','openaiForm'].includes(mode)||!!request.requestedSchema;
    const meta=q._meta??request._meta??null;
    if(form){
      const result=await formAnswer(ctx,publicText(q.serverName||'Codex')+' · MCP',request.message,request.requestedSchema);
      return io.reply(id,{content:null,...result,_meta:meta});
    }
    const detail=[q.serverName&&'MCP '+q.serverName,request.message,request.url].filter(Boolean).join('\n');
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
  return useConnection(entry,['app-server'],ctx,async(io,questions)=>{
    const items=new Map(),messages=new Map(),progress=publicProgress(ctx),generations=new Set();
    let thread,turn,answer='',usage,started,permissionMs=0,waiting=0,waitStart;
    let completed=false;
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
        try{return await questions.run(e.id,request=>question({
          ...io,reply:(...args)=>!request.requestSignal.aborted&&io.reply(...args)
        },request,e,items));}
        finally{
          if(approval&&--waiting===0)permissionMs+=performance.now()-waitStart;
        }
      }
      if(!thread||p.threadId!==thread||turn&&p.turnId&&p.turnId!==turn)return;
      if(e.method==='serverRequest/resolved')return questions.cancel(p.requestId);
      if(e.method==='turn/started'&&!turn){turn=p.turn.id;ctx.delivery.acknowledged();}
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
        if(ctx.replyImages&&started&&turn&&p.turnId===turn&&!completed&&item.type==='imageGeneration'&&
          item.status==='completed'&&!item.failure&&item.id&&!generations.has(item.id)){
          generations.add(item.id);
          ctx.replyImages.add([{type:'image',data:item.result}]);
        }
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
        completed=true;ctx.onSteer?.(null);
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
    ctx.capabilityDetails={...ctx.capabilityDetails,mcp:mcp?.status==='configured',mcpInjection:mcp?.status??'unavailable',imageInput:null,audioInput:null,sessionResume:true,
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
    // A model can explicitly decline images even though the wire protocol
    // accepts image blocks. A missing catalog does not remove optional input.
    ctx.imageTransport=true;
    const selected=ctx.model||native.model;
    if(selected&&(ctx.images?.length||ctx.capabilityRequirements?.imageInput)){
      let cursor;
      const seen=new Set();
      try{
        do{
          seen.add(cursor);
          const page=await io.setup('model/list',cursor?{cursor}:{});
          const match=page.data.find(m=>m.id===selected||m.model===selected);
          if(match){
            if(Array.isArray(match.inputModalities))ctx.capabilityDetails.imageInput=match.inputModalities.includes('image');
            break;
          }
          cursor=page.nextCursor;
        }while(cursor&&!seen.has(cursor));
      }catch{ctx.signal.throwIfAborted();}
    }
    if(native.thread.status?.type==='active')throw Error('此 Codex 会话仍在执行任务，请稍后连接');
    ctx.preparePrompt();
    ctx.bound(thread);
    announce(ctx,ctx.model||native.model,ctx.thinking||native.reasoningEffort,entry);
    const channel=ctx.capabilityDetails.taskChannel;
    const routing=channel?.preferred==='stdio'
      ?(channel.cliWritable===false?'本轮终端为只读。':'')+'VidBricks MCP '+(channel.stdioReady?'已与草稿通道连通':'已配置，可先发现并调用工具确认连接')+
        '。请按当前任务范围使用本轮工具，具体能力见 video_task。'+
        (channel.cliWritable===false?'任务 CLI 可读 context 和 skill，队列操作请用本轮 MCP。':'任务 CLI 可备用。')+'原生工具照常使用。':
        channel?.cliWritable===false?'任务 CLI 只读，可读 context 和 skill。本轮未注入 MCP，仍可使用已授权的原生工具。':'';
    const prompt=routing?[ctx.prompt,routing].join('\n\n'):ctx.prompt;
    ctx.reportPrompt?.(prompt);
    const input=[{type:'text',text:prompt,text_elements:[]},...(ctx.images??[]).map(b=>({type:'image',url:'data:'+b.mimeType+';base64,'+b.data}))];
    io.interrupt(()=>{if(turn)io.notify('turn/interrupt',{threadId:thread,turnId:turn});});
    started=performance.now();
    const turnPermissions=permissions?{approvalPolicy:permissions.approvalPolicy,
      ...(permissions.approvalsReviewer?{approvalsReviewer:reviewer}:{}),
      ...(typeof policy==='object'?{sandboxPolicy:policy}:{})}:
      protectedTurn?{sandboxPolicy:{type:'readOnly',networkAccess:false}}:{};
    const created=await io.submit('turn/start',{threadId:thread,input,...turnPermissions,...ctx.model?{model:ctx.model}:{},...ctx.thinking?{effort:ctx.thinking}:{}});
    if(turn&&turn!==created.turn.id)throw Error('Codex 返回的轮次不一致');
    turn=created.turn.id;
    io.interrupt(()=>{void io.request('turn/interrupt',{threadId:thread,turnId:turn}).catch(()=>{});});
    if(!completed)ctx.onSteer?.(async message=>{
      if(completed)throw Error('Codex 本轮已结束，未发送追加消息');
      const receipt=await io.request('turn/steer',{threadId:thread,expectedTurnId:turn,input:[{type:'text',text:message,text_elements:[]}]});
      if(receipt?.turnId!==turn)throw Error('Codex 未确认本轮追加，请核对原生会话');
      return receipt;
    });
    return io.result;
  });
}
