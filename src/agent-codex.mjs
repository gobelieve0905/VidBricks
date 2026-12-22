import {activity,announce,askUser,publicText,say,useConnection} from './agent-connection.mjs';
import {sameDirectory} from './agent-sessions.mjs';
import {workspacePermissionAllowed,filesystemPermissionRequest} from './agent-permissions.mjs';

// Native app-server v2 over stdio. VidBricks supplies only the default Skill,
// the current context and explicitly registered task tools. Provider,
// sandbox, approvals and model defaults remain owned by the native client.
function dynamicTools(ctx){
  const catalog=ctx.toolCatalog;
  if(!catalog||typeof catalog!=='object')return;
  const tools=Object.entries(catalog).filter(([,spec])=>spec&&typeof spec.description==='string'&&spec.inputSchema)
    .map(([name,spec])=>({type:'function',name,description:spec.description,inputSchema:spec.inputSchema}));
  return tools.length?[{type:'namespace',name:'vidbricks',description:'VidBricks project and draft tools for the current bound task.',tools}]:undefined;
}
function dynamicReply(result){
  if(result?.isError)return {success:false,errorMessage:result.content?.filter(b=>b.type==='text').map(b=>b.text).join('\n')||'VidBricks 工具执行失败'};
  const contentItems=(result?.content??[]).flatMap(block=>{
    if(block.type==='text')return [{type:'inputText',text:block.text??''}];
    if(block.type==='image'&&block.data)return [{type:'inputImage',imageUrl:`data:${block.mimeType||'image/png'};base64,${block.data}`}];
    if(block.type==='audio'&&block.data)return [{type:'inputAudio',audioUrl:`data:${block.mimeType||'audio/wav'};base64,${block.data}`}];
    return [];
  });
  return {success:true,contentItems};
}
async function dynamicTool(io,ctx,id,params){
  const raw=String(params.tool??'');
  const name=raw.startsWith('vidbricks.')?raw.slice('vidbricks.'.length):raw;
  if(!ctx.toolCatalog||!Object.hasOwn(ctx.toolCatalog,name)||typeof ctx.toolExecute!=='function')
    return io.reply(id,{success:false,errorMessage:'VidBricks 动态工具不可用'});
  activity(ctx,'vidbricks.'+name);
  try{
    let args=params.arguments??{};
    if(typeof args==='string')args=JSON.parse(args);
    if(!args||typeof args!=='object'||Array.isArray(args))throw Error('VidBricks 工具参数必须是 JSON 对象');
    const result=await ctx.toolExecute(name,args,ctx.signal);
    return io.reply(id,dynamicReply(result));
  }catch(error){
    return io.reply(id,{success:false,errorMessage:publicText(error?.message??error)});
  }
}
async function question(io,ctx,{id,method,params:q},items){
  const prompt=(title,detail)=>askUser(ctx,{kind:'confirm',title,detail:publicText(detail)});
  if(method==='item/tool/call')return dynamicTool(io,ctx,id,q);
  if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
    const item=items.get(q.itemId);
    const action=q.command||item?.command||item?.changes?.map(c=>[c.path,c.diff].join('\n')).join('\n')||
      (q.grantRoot?'Write access to '+q.grantRoot:null);
    const allowed=workspacePermissionAllowed(ctx.cwd,{cwd:q.cwd??item?.cwd,
      command:method.includes('commandExecution')?action:undefined,
      paths:method.includes('fileChange')?[q.grantRoot,item?.changes?.map(c=>c.path)]:undefined});
    if(allowed)return io.reply(id,{decision:'accept'});
    const grant=action&&await prompt(method.includes('commandExecution')?'Codex · 运行命令':'Codex · 写入文件',
      [q.cwd,q.reason,action].filter(Boolean).join('\n'));
    return io.reply(id,{decision:grant===true?'accept':'decline'});
  }
  if(method==='item/permissions/requestApproval'){
    if(filesystemPermissionRequest(q.permissions)&&workspacePermissionAllowed(ctx.cwd,{cwd:q.cwd,permissions:q.permissions}))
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
  if(method==='mcpServer/elicitation/request')return io.reply(id,{action:'decline',content:null,_meta:null});
  io.unsupported(id);
}

function normalizeModel(m){
  return {id:m.model||m.id,name:m.displayName,provider:'codex',imageInput:m.inputModalities?.includes('image'),
    reasoning:!!m.supportedReasoningEfforts?.length,efforts:m.supportedReasoningEfforts?.map(x=>x.reasoningEffort)};
}
export function codexClient(entry,ctx){
  return useConnection(entry,['app-server'],ctx,async io=>{
    const items=new Map();
    let thread,turn,answer='',usage;
    io.on(async e=>{
      const p=e.params??{};
      if('id' in e&&e.method){
        if(p.threadId&&thread&&thread!==p.threadId)return io.unsupported(e.id);
        return question(io,ctx,e,items);
      }
      if(!thread||p.threadId!==thread||turn&&p.turnId&&p.turnId!==turn)return;
      if(e.method==='turn/started')turn=p.turn.id;
      if(e.method==='item/started'){
        const item=p.item;
        if(['commandExecution','fileChange'].includes(item.type))items.set(item.id,item);
        if(!['userMessage','agentMessage','reasoning','plan'].includes(item.type))activity(ctx,item.tool||item.type);
      }
      if(e.method==='item/completed'){
        const item=p.item;
        items.delete(item.id);
        if(item.type==='agentMessage'&&item.text){
          answer=item.text;
          if(item.phase==='commentary')say(ctx,item.text);
        }
      }
      if(e.method==='thread/tokenUsage/updated')usage=p.tokenUsage?.last;
      if(e.method==='turn/completed'&&(!turn||turn===p.turn.id)){
        if(p.turn.status!=='completed')return io.fail(Error(publicText(p.turn.error?.message??'Codex · '+p.turn.status)));
        io.finish({answer,session:thread,usage});
      }
      if(e.method==='error'&&p.willRetry===false)io.fail(Error(publicText(p.error?.message??'Codex 会话中断')));
    });
    await io.setup('initialize',{clientInfo:{name:'vidbricks',title:'VidBricks',version:ctx.version}});
    io.notify('initialized',{});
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
    const tools=dynamicTools(ctx);
    const instructions=ctx.agentInstructions;
    let native;
    if(ctx.session){
      const resume={threadId:ctx.session,...instructions?{developerInstructions:instructions}:{},...tools?{dynamicTools:tools}:{}};
      try{native=await io.request('thread/resume',resume);}
      catch(error){
        if(!tools||!/(dynamic|unknown|unrecognized|invalid)/i.test(error?.message??''))throw error;
        native=await io.request('thread/resume',{threadId:ctx.session,...instructions?{developerInstructions:instructions}:{}});
      }
    }else{
      const start={cwd:ctx.cwd,ephemeral:false,...instructions?{developerInstructions:instructions}:{},...tools?{dynamicTools:tools}:{}};
      try{native=await io.request('thread/start',start);}
      catch(error){
        // Older app-server builds reject dynamicTools. Keep the native thread
        // usable with the same project-local vb.mjs fallback.
        if(!tools||!/(dynamic|unknown|unrecognized|invalid)/i.test(error?.message??''))throw error;
        native=await io.request('thread/start',{cwd:ctx.cwd,ephemeral:false,...instructions?{developerInstructions:instructions}:{} });
      }
    }
    thread=native.thread.id;
    if(ctx.session&&thread!==ctx.session)throw Error('返回的 Codex 会话不一致，未发送');
    for(const dir of [native.cwd,native.thread.cwd])if(dir&&!sameDirectory(dir,ctx.cwd))throw Error('Codex 会话工作目录不同，请在原工程连接');
    if(native.thread.status?.type==='active')throw Error('此 Codex 会话仍在执行任务，请稍后连接');
    ctx.bound(thread);
    // Use only the original brief. Do not expose tool credentials or change
    // the name of a conversation that belongs to the user.
    if(!ctx.session&&!native.thread.name&&ctx.threadTitle){
      const name=publicText(ctx.threadTitle).trim().replace(/\s+/g,' ').slice(0,72);
      if(name)await io.request('thread/name/set',{threadId:thread,name},2500).catch(()=>{});
      ctx.signal.throwIfAborted();
    }
    announce(ctx,ctx.model||native.model,ctx.thinking||native.reasoningEffort,entry);
    const input=[{type:'text',text:ctx.prompt,text_elements:[]},...(ctx.images??[]).map(b=>({type:'image',url:'data:'+b.mimeType+';base64,'+b.data}))];
    io.interrupt(()=>{if(turn)io.notify('turn/interrupt',{threadId:thread,turnId:turn});});
    const created=await io.request('turn/start',{threadId:thread,input,...ctx.model?{model:ctx.model}:{},...ctx.thinking?{effort:ctx.thinking}:{}});
    turn=created.turn.id;
    io.interrupt(()=>{void io.request('turn/interrupt',{threadId:thread,turnId:turn}).catch(()=>{});});
    ctx.onSteer?.(message=>io.request('turn/steer',{threadId:thread,expectedTurnId:turn,input:[{type:'text',text:message,text_elements:[]}]}));
    return io.result;
  });
}
