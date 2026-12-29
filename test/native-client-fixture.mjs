// Offline protocol peer. No SDKs, model endpoints, shell, or credentials.
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const [protocol,log,...flags]=process.argv.slice(2);
const send=data=>console.log(JSON.stringify(data));
const write=data=>fs.appendFileSync(log,JSON.stringify(data)+'\n');
process.on('uncaughtException',error=>{write({failure:error.message});process.exitCode=1;process.stdin.destroy();});
write({flags,cwd:process.cwd(),protocol,hostWorkspace:process.env.VIDBRICKS_AGENT_HOST_WORKSPACE,
  runSpec:!!process.env.VIDBRICKS_AGENT_HOST_RUN_SPEC,bridge:!!process.env.VIDBRICKS_AGENT_HOST_BRIDGE_TOKEN});
const session=flags.some(x=>['--session','--resume'].includes(x))?
  flags[flags.findIndex(x=>['--session','--resume'].includes(x))+1]:randomUUID();
let active=session,draining=false;
const approvals=[];
let acpReply,steering,firstId;
const v2=flags.includes('--v2');
const pictures=flags.includes('--reply-images')?JSON.parse(fs.readFileSync(log+'.images','utf8')):[];
function launcherFrom(text){
  const row=text.split('\n').find(s=>s.startsWith('VidBricks · '));
  return row.split("' list")[0].slice('VidBricks · '.length)+"'";
}
function perform(prompt){
  write({prompt,active});
  if(flags.includes('--images-only'))return '';
  if(flags.includes('--edit-copy')){
    if(!path.dirname(process.cwd()).endsWith('.native'))throw Error('Expected isolated working copy');
    fs.copyFileSync(log+'.refine','vidbricks-refine.json');
    return '已修改工作副本';
  }
  if(flags.includes('--capture-only')||!prompt.includes('VidBricks · '))return '本地响应';
  const row=prompt.split('\n').findLast(s=>s.includes("vb.mjs' list"));
  const file=row?.slice(0,row.indexOf("' list")).split(" '").at(-1).replaceAll("'\\''","'").replaceAll("''","'");
  if(!file||!path.isAbsolute(file)||!path.basename(path.dirname(file)).startsWith('vidbricks-turn-'))throw Error('Missing tool link');
  const run=(name,args)=>execFileSync(process.execPath,[file,name,'-'],{input:JSON.stringify(args??{}),encoding:'utf8',timeout:30000,maxBuffer:24*1024*1024,stdio:['pipe','pipe','pipe']}).trim();
  if(flags.includes('--read-attachments')){
    const result=JSON.parse(execFileSync(process.execPath,[file,'--files','request'],{encoding:'utf8',timeout:10000}));
    const images=result.content.filter(block=>block.type==='image');
    write({originals:images.map(block=>fs.readFileSync(block.file).toString('base64'))});
    return '附件已取回';
  }
  if(prompt.startsWith('observe'))return run('studio_selection');
  const context=JSON.parse(run('studio_selection'));
  const revise=value=>run('studio_preview',{revision:context.revision,
    operations:[{op:'layer',id:'cards:a:tile',value:{opacity:value}}]});
  const brief=prompt.split('\n',1)[0];
  if(['把选中的标题改成第一版','接着改成第二版'].includes(brief)){
    if(context.selection.join(',')!=='scene:title')throw Error('The clicked component is missing');
    const title=brief==='接着改成第二版'?'第二版':'第一版';
    const path='work/design.json';
    // Show the proposed title in context and in close-up.
    const projected={width:640,height:360,fps:30,seconds:2,soundtrack:false,objects:[
      {id:'card',kind:'rectangle',size:[640,360],pivot:[320,180],color:'#182946'},
      {id:'shelf',kind:'rectangle',pivot:[320,245],size:[510,26],color:'#47688a',to:30},
      ...[[160,'#713e46','#fc876e','#ffc45e'],[470,'#26486c','#78b9f2','#7fead8']].flatMap(([x,bg,left,right],i)=>[
        {id:'panel'+i,kind:'rectangle',pivot:[x,160],size:[162,100],color:bg,to:30},
        {id:'disc'+i,kind:'ellipse',pivot:[x-34,160],size:[48,48],color:left,to:30},
        {id:'tile'+i,kind:'rectangle',pivot:[x+34,160],size:[52,46],color:right,to:30}
      ]),
      {id:'art',kind:'image',path:'artwork/sunrise.svg',size:[110,84],pivot:[320,139],to:30},
      {id:'headline',kind:'text',text:title,pivot:[320,50],size:[470,50],fontSize:32,
        keys:[{f:0},{f:55,scale:260,y:130}]}
    ]};
    run('video_workspace',{action:'write',path,content:JSON.stringify(projected)});
    const ask=run('video_workspace',{action:'present',path,frames:[0,55],maxEdge:640,outcomes:[{goal:'标题改为「'+title+'」，保留原有布局'}]});
    if(JSON.parse(ask.split('\n')[0]).status!=='approved')return '等待设计稿确认';
    run('studio_preview',{revision:context.revision,operations:[{id:'scene:title',op:'text',value:title}]});
    const view=run('video_frames',{frames:[26],maxEdge:240});
    const {revision}=JSON.parse(view.split('\n')[0]);
    const receipt=run('video_verify',{review:{revision,pass:true,outcomes:[{frames:[26],finding:'已显示'+title,pass:true}]}});
    if(JSON.parse(receipt.split('\n')[0]).delivery.status!=='passed')throw Error('Missing delivery evidence');
  }else if(prompt.startsWith('selection')){
    const data=JSON.parse(run('studio_layers',{selectedOnly:true}));
    if(data.rows.length!==1||data.rows[0].id!=='cards:a:tile')throw Error('Wrong scope');
    revise(0.4);
    if(prompt.includes('render')){
      const image=run('video_pick',{source:'draft',frames:[25]}).split('\n').map(line=>JSON.parse(line)).find(r=>r.type==='image');
      if(!image?.file||fs.statSync(image.file).size<80)throw Error('Picture missing');
    }
    revise(0.8);
  }else if(prompt.startsWith('audio-change')){
    run('video_write',{path:'scene.json',content:JSON.stringify({objects:[
      {id:'screen',kind:'rectangle',size:['w','h']},
      {id:'chime',kind:'audio',sound:{kind:'sfx',tracks:[{wave:'sine',notes:[[0,.25,44,.3,75]]}]}}
    ]})});
  }else if(prompt.startsWith('full')){
    const code='const objects=Array.from({length:3},(_,i)=>({id:"o"+i,kind:"rectangle",color:"#3b73f5",size:[96,72],pivot:[100+i*160,118],keys:[{f:0,x:0},{f:59,x:45}]}));await vb.writeText("work/from-agent.json",JSON.stringify({objects,soundtrack:"auto"}));';
    write({compute:run('video_run',{language:'javascript',source:code})});
    write({staged:run('video_stage_file',{path:'work/from-agent.json',target:'scene.json'})});
  }
  return '已使用原生工具';
}
for await(const line of createInterface({input:process.stdin})){
  const m=JSON.parse(line),p=m.params??{};
  const captured=flags.includes('--capture-input')&&['user','prompt'].includes(m.type);
  write({method:m.method||m.type,params:captured?{message:m.message,images:m.images}:m.params});
  if(m.method==='session/prompt'){
    if(flags.includes('--disconnect-prompt'))process.exit(0);
    if(flags.includes('--reject-prompt')){
      send({jsonrpc:'2.0',id:m.id,error:{code:-32602,message:'请求被拒绝'}});continue;
    }
  }
  const reply=result=>send({jsonrpc:'2.0',id:m.id,result});
  const event=(method,params)=>send({jsonrpc:'2.0',method,params});
  if(protocol==='pi'){
    const ok=data=>send({type:'response',command:m.type,id:m.id,success:true,data});
    if(m.type==='get_state'){
      ok({sessionId:session,isStreaming:draining,pendingMessageCount:0,model:{id:'test',provider:'offline',
        ...flags.includes('--image-model')&&{input:['text','image']}},thinkingLevel:'high'});
      draining=false;
    }
    if(m.type==='get_available_models')ok({models:[{id:'test',provider:'offline'}]});
    if(m.type==='extension_ui_response'){
      send({type:'message_end',message:{role:'assistant',content:[{type:'text',text:JSON.stringify(m)}],stopReason:'stop'}});
      send({type:'agent_end'});send({type:'agent_settled'});
    }
    if(m.type==='prompt'){
      draining=m.message==='old-rpc-draining';
      const legacy=draining||m.message==='old-rpc';
      ok(legacy?{}:{disposition:'started'});
      if(m.message==='edit-caption'){
        send({type:'extension_ui_request',method:'editor',id:'line',title:'字幕',prefill:'北海道\n第四天'});
        continue;
      }
      if(m.message==='native-retry'){
        send({type:'message_end',message:{role:'assistant',content:[],stopReason:'error',errorMessage:'transient'}});
        send({type:'agent_end'});
        send({type:'auto_retry_start'});
        await new Promise(done=>setTimeout(done,50));
        send({type:'auto_retry_end',success:true});
        send({type:'agent_start'});
      }
      if(m.message==='activity-stream'){
        send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'PRIVATE'}});
        send({type:'tool_execution_start',toolName:'read',toolCallId:'call'});
        send({type:'tool_execution_end',toolName:'read',toolCallId:'call',result:'PRIVATE'});
      }
      const text=perform(m.message);
      if(pictures.length)send({type:'message_end',message:{role:'toolResult',content:pictures}});
      send({type:'message_end',message:{role:'assistant',content:[{type:'text',text},...pictures],stopReason:'stop'}});
      send({type:'agent_end'});if(!legacy)send({type:'agent_settled'});
    }
  }else if(protocol==='claude'){
    if(m.type==='control_response'&&m.response.request_id==='topic'){
      const topic=m.response.response.updatedInput.answers['选择主题'];
      send({type:'control_request',request_id:'details',request:{subtype:'can_use_tool',tool_name:'AskUserQuestion',input:{
        questions:[{header:'细节',question:'为'+topic+'选择细节',multiSelect:true,options:[{label:'近景'},{label:'远景'}]}]}}});
      continue;
    }
    if(m.type==='control_response'){
      send({type:'result',subtype:'success',result:JSON.stringify(m.response.response),session_id:session});
      continue;
    }
    if(m.type!=='user')continue;
    const text=m.message.content[0].text;
    if(steering){
      if(m.session_id!==session||!m.uuid||m.origin?.kind!=='human')throw Error('Missing Claude session or message identity');
      if(steering==='split'){
        send({type:'result',subtype:'success',session_id:session,result:'第一条回复',user_message_uuids:[firstId],queued_turn_count:1});
        send({type:'assistant',session_id:session,user_message_uuids:[m.uuid],message:{content:[]}});
      }
      send({type:'result',subtype:'success',session_id:session,user_message_uuids:steering==='split'?[m.uuid]:[firstId,m.uuid],result:text});
      continue;
    }
    send({type:'system',subtype:'init',session_id:session,model:'offline'});
    if(text.startsWith('stream-')){
      steering=text.startsWith('stream-split')?'split':'combined';firstId=m.uuid;
      send({type:'assistant',session_id:session,user_message_uuids:[firstId],message:{content:[{type:'text',text:'准备继续'}]}});
      continue;
    }
    if(text==='dynamic-claude'){
      send({type:'control_request',request_id:'topic',request:{subtype:'can_use_tool',tool_name:'AskUserQuestion',input:{
        questions:[{header:'选题',question:'选择主题',options:[{label:'山林'},{label:'城市'}]}]}}});
      continue;
    }
    if(text.startsWith('claude-permission')){
      send({type:'control_request',request_id:'permission',request:{subtype:'can_use_tool',tool_name:'Read',
        input:{file_path:'guide.md'},permission_suggestions:['session','localSettings'].map(destination=>({
          type:'addRules',behavior:'allow',destination,rules:[{toolName:'Read',ruleContent:'guide.md'}]
        }))}});
      continue;
    }
    if(text.startsWith('claude-form')){
      send({type:'control_request',request_id:'fields',request:{subtype:'elicitation',mode:'form',mcp_server_name:'Test',message:'配色',
        requested_schema:{type:'object',properties:{colors:{type:'array',items:{type:'string',enum:['红','绿']}}}}}});
      continue;
    }
    if(m.message.content[0].text.startsWith('choose-shots')){
      send({type:'control_request',request_id:'shots',request:{subtype:'can_use_tool',tool_name:'AskUserQuestion',input:{
        questions:[{header:'片头',question:'先拍哪里？',options:[{label:'海边',description:'远景'},{label:'林间'}]},
          {header:'收音',question:'保留哪些声音？',multiSelect:true,options:[{label:'海浪'},{label:'脚步'}]}]}}});
      continue;
    }
    if(m.message.content[0].text==='activity-stream'){
      send({type:'assistant',message:{content:[{type:'thinking',thinking:'PRIVATE'},{type:'tool_use',id:'call',name:'read'}]}});
      send({type:'user',message:{content:[{type:'tool_result',tool_use_id:'call',content:'PRIVATE'}]}});
    }
    if(pictures.length){
      const content=pictures.map(b=>({type:'image',source:{type:'base64',media_type:b.mimeType,data:b.data}}));
      for(const extra of [{parent_tool_use_id:'nested'},{isReplay:true},{}])
        send({type:'assistant',session_id:session,message:{role:'assistant',content,stop_reason:'end_turn'},...extra});
    }
    send({type:'result',subtype:'success',result:perform(m.message.content[0].text),session_id:session});
  }else if(protocol==='acp'){
    const configOptions=[
      {id:'model',name:'Model',category:'model',type:'select',currentValue:'local',options:[{value:'local',name:'Offline'}]},
      {id:'reasoning',name:'Reasoning',category:'thought_level',type:'select',currentValue:'high',options:[{value:'low',name:'Low'},{value:'high',name:'High'}]}
    ];
    if(v2){
      const update=u=>event('session/update',{sessionId:active,update:u});
      if(m.method==='initialize'){
        if(p.protocolVersion!==2||!p.info)throw Error('Missing ACP v2 negotiation');
        reply({protocolVersion:2,info:{name:'test',version:'2'},capabilities:{session:{prompt:{image:{}},options:{}}}});
      }
      const available=configOptions.map(({id,...rest})=>({...rest,configId:id}));
      if(m.method==='session/options')reply({configOptions:available});
      if(m.method==='session/new'||m.method==='session/resume'){
        active=p.sessionId??active;reply({sessionId:active,configOptions:available});
      }
      if(m.id===501&&m.result){
        update({sessionUpdate:'agent_message',messageId:'result',content:[{type:'text',text:JSON.stringify(m.result)}]});
        update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
      }
      if(m.method==='session/prompt'){
        const text=p.prompt[0].text;
        if(text==='permission-v2'){
          reply({messageId:'input'});
          update({sessionUpdate:'state_update',state:'requires_action'});
          send({jsonrpc:'2.0',id:501,method:'session/request_permission',params:{sessionId:active,title:'读取文档',
            description:'制作片头字幕',subject:{type:'tool_call',toolCall:{toolCallId:'read',rawInput:{path:'intro.md'}}},
            options:[{optionId:'no',kind:'reject_once',name:'这次拒绝'}]}});
          continue;
        }
        if(p.sessionId!==active)throw Error('Wrong ACP session');
        const messageId=randomUUID();
        if(steering)update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
        update({sessionUpdate:'state_update',state:'running'});
        update({sessionUpdate:'user_message',messageId,content:p.prompt});
        if(text.startsWith('stream-')){
          steering=true;reply({messageId});continue;
        }
        update({sessionUpdate:'agent_message_chunk',messageId:'response',content:{type:'text',text:'草稿'}});
        if(pictures.length)update({sessionUpdate:'agent_message_chunk',messageId:'response',content:pictures[0]});
        update({sessionUpdate:'agent_message',messageId:'response',content:[{type:'text',text},...pictures]});
        update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
        reply({messageId});
      }
      continue;
    }
    if(m.method==='initialize')reply({protocolVersion:1,agentCapabilities:{loadSession:true,sessionCapabilities:{list:{},options:{}}}});
    if(m.method==='session/options')reply({configOptions});
    if(m.method==='session/new'){write({sessionNew:p});write({configOptions:p.configOptions});reply({sessionId:active,configOptions});}
    if(m.method==='session/list')reply({sessions:[{sessionId:active,cwd:process.cwd(),title:'本地测试'}]});
    if(m.method==='session/load'){active=p.sessionId;reply({configOptions});}
    if(m.id>=200&&m.id<=202&&m.result?.outcome){
      approvals[m.id-200]=m.result.outcome.optionId;
      if(approvals.filter(Boolean).length===3){
        event('session/update',{sessionId:active,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:approvals.join(',')}}});
        acpReply({stopReason:'end_turn'});
      }
    }
    if(m.id===400&&m.result){
      event('session/update',{sessionId:active,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(m.result)}}});
      acpReply({stopReason:'end_turn'});
    }
    if(m.method==='session/prompt'){
      if(p.prompt[0].text==='withdraw-form'){
        acpReply=reply;
        send({jsonrpc:'2.0',id:400,method:'elicitation/create',params:{sessionId:active,mode:'form',message:'撤回',
          requestedSchema:{type:'object',properties:{title:{type:'string'}}}}});
        event('$/cancel_request',{requestId:400});
        continue;
      }
      if(p.prompt[0].text==='permission-options'){
        acpReply=reply;
        send({jsonrpc:'2.0',id:400,method:'session/request_permission',params:{sessionId:active,toolCall:{kind:'other',title:'查询'},
          options:[{kind:'allow_always',optionId:'remember',name:'始终允许查询'},{kind:'reject_always',optionId:'never',name:'不再允许查询'}]}});
        continue;
      }
      if(p.prompt[0].text.startsWith('product-form')){
        acpReply=reply;
        send({jsonrpc:'2.0',id:400,method:'elicitation/create',params:{sessionId:active,mode:'form',message:'商品展示',
          requestedSchema:{type:'object',properties:{count:{title:'镜头数量',type:'integer',minimum:1},style:{title:'拍摄时段',type:'string',enum:['day','night'],enumNames:['白天','夜晚']}},required:['count']}}});
        continue;
      }
      if(p.prompt[0].text.startsWith('bridge-approvals')){
        acpReply=reply;
        const launcher=launcherFrom(p.prompt[0].text);
        for(const [i,tool] of ['context','--json studio_selection','profile'].entries()){
          const rawInput={command:launcher+' '+tool,cwd:process.cwd()};
          if(i===2)rawInput.env={extra:true};
          send({jsonrpc:'2.0',method:'session/request_permission',id:200+i,params:{sessionId:active,
            options:[{kind:'allow_once',optionId:'ok'},{kind:'reject_once',optionId:'no'}],
            toolCall:{toolCallId:'request'+i,kind:'execute',title:'task',rawInput}}});
        }
        continue;
      }
      if(p.prompt[0].text==='activity-stream'){
        for(const update of [{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'PRIVATE'}},
          {sessionUpdate:'tool_call',toolCallId:'call',title:'read'},
          {sessionUpdate:'tool_call_update',toolCallId:'call',status:'completed',rawOutput:'PRIVATE'}])
          event('session/update',{sessionId:active,update});
      }
      const text=perform(p.prompt[0].text);
      event('session/update',{sessionId:active,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
      for(const content of pictures){
        event('session/update',{sessionId:'other',update:{sessionUpdate:'agent_message_chunk',content}});
        event('session/update',{sessionId:active,update:{sessionUpdate:'agent_thought_chunk',content}});
        event('session/update',{sessionId:active,update:{sessionUpdate:'agent_message_chunk',content}});
      }
      reply({stopReason:'end_turn'});
    }
  }else if(protocol==='codex'){
    if(m.method==='initialize')reply({});
    if(m.method==='account/read')reply({account:{type:'apiKey'}});
    if(m.method==='model/list')reply({data:[{id:'local',displayName:'Offline',inputModalities:flags.includes('--text-model')?['text']:['text','image'],supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]}]});
    if(m.method==='thread/list')reply({data:[{id:session,cwd:process.cwd()}]});
    if(['thread/start','thread/resume'].includes(m.method)){
      active=p.threadId??session;
      const sandbox=p.sandbox==='danger-full-access'?{type:'dangerFullAccess'}:
        p.sandbox==='workspace-write'?{type:'workspaceWrite',writableRoots:[],networkAccess:false,excludeTmpdirEnvVar:false,excludeSlashTmp:false}:
          {type:'readOnly',networkAccess:false};
      reply({thread:{id:active},cwd:process.cwd(),model:'offline',sandbox,
        approvalsReviewer:flags.includes('--manual-only')?'user':p.approvalsReviewer??'user',approvalPolicy:p.approvalPolicy??'on-request'});
    }
    if(m.method==='turn/steer'){
      if(p.threadId!==active||p.expectedTurnId!=='t')throw Error('Wrong Codex turn');
      reply({turnId:steering==='wrong'?'stale':'t'});
      event('item/completed',{threadId:active,turnId:'t',item:{type:'agentMessage',text:p.input[0].text}});
      event('turn/completed',{threadId:active,turn:{id:'t',status:'completed'}});
    }
    if(m.method==='turn/start'){
      const turn={id:'t'},text=p.input[0].text;
      reply({turn});event('turn/started',{threadId:active,turn});
      if(text.startsWith('stream-')){steering=text.startsWith('stream-wrong')?'wrong':'correct';continue;}
      if(text.startsWith('native-network')){
        send({jsonrpc:'2.0',id:13,method:'item/commandExecution/requestApproval',params:{threadId:active,itemId:'net',
          networkApprovalContext:{protocol:'https',host:'example.invalid'},availableDecisions:['decline','acceptForSession','cancel']}});
        continue;
      }
      if(text.startsWith('native-form')){
        send({jsonrpc:'2.0',id:13,method:'mcpServer/elicitation/request',params:{threadId:active,serverName:'test',mode:'form',
          message:'选择音轨',requestedSchema:{type:'object',properties:{tracks:{type:'array',items:{type:'string',enum:['left','right']}}}}}});
        continue;
      }
      if(text==='activity-stream'){
        const item={type:'mcpToolCall',id:'call',tool:'read'};
        event('item/started',{threadId:active,turnId:turn.id,item:{type:'reasoning',summary:['PRIVATE']}});
        event('item/started',{threadId:active,turnId:turn.id,item});
        event('item/completed',{threadId:active,turnId:turn.id,item:{...item,status:'completed',result:'PRIVATE'}});
      }
      if(text.startsWith('stop'))continue;
      if(text.startsWith('offline-usage')){
        for(const totalTokens of [35,35,55]){
          event('thread/tokenUsage/updated',{threadId:active,turnId:turn.id,tokenUsage:{
            total:{totalTokens,inputTokens:totalTokens-10,cachedInputTokens:10,outputTokens:10},
            last:{totalTokens:totalTokens===35?35:20}}});
        }
      }
      if(text.startsWith('bridge-approvals')){
        const launcher=launcherFrom(text);
        const relative=path.relative(process.cwd(),launcher.split(" '").at(-1).slice(0,-1));
        const first=process.platform==='win32'?launcher:process.execPath+' '+relative;
        const body=first+" video_begin '"+JSON.stringify({prompt:'A | B; C',settings:{seconds:6}})+"'";
        for(const [i,command] of [
          process.platform==='win32'?body:'/bin/zsh -lc '+JSON.stringify(body),
          launcher+" --files studio_selection '{}'",launcher+' help video_begin',
          launcher+' probe',launcher+' probe; echo extra',launcher+' context'
        ].entries()){
          const params={threadId:active,turnId:turn.id,itemId:'call'+i,cwd:process.cwd(),command};
          if(i===3)params.additionalPermissions={network:{enabled:true}};
          if(i===5)params.kind='writeStdin';
          event('item/started',{threadId:active,turnId:turn.id,item:{id:params.itemId,type:'commandExecution',command,cwd:params.cwd}});
          send({jsonrpc:'2.0',id:200+i,method:'item/commandExecution/requestApproval',params});
        }
        continue;
      }
      if(text==='choose-canvas'){
        send({jsonrpc:'2.0',id:13,method:'item/tool/requestUserInput',params:{threadId:active,turnId:'t',
          questions:[{id:'format',header:'尺寸',question:'选择画幅',isOther:true,options:[{label:'横版',description:'16:9'},{label:'竖版',description:'9:16'}]}]}});
        continue;
      }
      if(text.startsWith('approve-outside')){
        send({jsonrpc:'2.0',id:13,method:'item/commandExecution/requestApproval',params:{threadId:active,itemId:'1',command:'cat /tmp/vidbricks-approval-outside'}});
        continue;
      }
      if(text.startsWith('approve')){
        send({jsonrpc:'2.0',id:13,method:'item/commandExecution/requestApproval',params:{threadId:active,itemId:'1',command:'echo hello'}});
        continue;
      }
      if(text.startsWith('elicitation-form')){
        send({jsonrpc:'2.0',id:13,method:'mcpServer/elicitation/request',params:{threadId:active,serverName:'offline-mcp',request:{mode:'form',message:'填写离线测试字段',requestedSchema:{type:'object',properties:{answer:{type:'string'}}}}}});
        continue;
      }
      for(const [i,b] of pictures.entries()){
        const item={type:'imageGeneration',id:randomUUID(),status:'completed',result:b.data};
        event('item/completed',{threadId:active,turnId:'other',item:{...item,id:randomUUID()}});
        event('item/completed',{threadId:active,turnId:'t',item:{...item,id:randomUUID(),status:'failed'}});
        for(let copy=0;copy<2;copy++)event('item/completed',{threadId:active,turnId:'t',item:{...item,
          result:i?'data:'+b.mimeType+';base64,'+b.data:b.data}});
      }
      event('item/completed',{threadId:active,turnId:'t',item:{type:'agentMessage',text:perform(text)}});
      event('turn/completed',{threadId:active,turn:{...turn,status:'completed'}});
    }
    if(m.id>=200&&m.id<=205&&m.result?.decision){
      approvals[m.id-200]=m.result.decision;
      if(approvals.filter(Boolean).length===6){
        event('item/completed',{threadId:active,turnId:'t',item:{type:'agentMessage',text:approvals.join(',')}});
        event('turn/completed',{threadId:active,turn:{id:'t',status:'completed'}});
      }
    }
    if(m.id===13){
      if(m.result?.answers)m.result.decision=JSON.stringify(m.result.answers);
      if(m.result?.action){write({elicitation:m.result});event('item/completed',{threadId:active,turnId:'t',item:{type:'agentMessage',text:m.result.action}});event('turn/completed',{threadId:active,turn:{id:'t',status:'completed'}});continue;
      }
      event('item/completed',{threadId:active,turnId:'t',item:{type:'agentMessage',text:m.result.decision}});
      event('turn/completed',{threadId:active,turn:{id:'t',status:'completed'}});
    }
    if(m.method==='turn/interrupt')reply({});
  }else throw Error('unexpected protocol');
}
