import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field,input,modal} from './forms.mjs';

export const nativeActions=new Set(['plan','refine','rebuild','consult','suggest','organize','extractEffect','translate','framing','variants','generateVariants','variation']);
// Mirror the native client's own reads and writes while the handoff dialog
// covers the canvas. Do not request another frame or infer a creative verdict.
function handoffProgress(target,relay){
  const box=el('div','handoffProgress'),status=el('strong','',ui('等待原生会话读取','Waiting for the native client'));
  const title=el('span'),stats=el('small'),copy=el('div'),frame=el('figure'),image=el('img'),caption=el('figcaption');
  const {names=[],composition,frame:at}=target??{};
  const selected=names.slice(0,3).join(' · ')+(names.length>3?' +'+(names.length-3):'');
  title.textContent=[selected||composition,Number.isInteger(at)?ui('第 '+at+' 帧','Frame '+at):''].filter(Boolean).join(' · ');
  title.title=title.textContent;
  status.setAttribute('role','status');
  image.alt=ui('原生会话最近取回的画面','Last image returned to the native client');
  frame.append(image,caption);frame.hidden=true;
  copy.append(title,status,stats);box.append(copy,frame);
  relay.report=event=>{
    const {phase,counts,tool}=event;
    if(counts)stats.textContent=[ui('取帧 ','Frames ')+counts.frameImages,ui('写入 ','Writes ')+counts.writes,
      ui('工具错误 ','Tool errors ')+counts.toolErrors].join(' · ');
    if(phase==='handoffRead')status.textContent=ui('原生会话已读取请求','Request retrieved');
    if(phase==='tool')status.textContent=ui('最近调用 · ','Last call · ')+tool;
    if(phase==='toolFailed')status.textContent=ui('工具返回错误 · ','Tool error · ')+tool;
    if(phase==='draftChanged')status.textContent=ui('工作稿已更新，可继续修改','Draft updated. You can keep editing.');
    if(phase==='draftDiscarded')status.textContent=ui('已放弃候选，保留工作文件','Proposal discarded. Work files kept.');
    if(phase==='repeatObservation')status.textContent=ui('多次返回相同画面','Repeated image returned');
    if(phase==='stagePreview'&&event.image&&['image/png','image/jpeg','image/webp'].includes(event.mimeType)){
      image.src='data:'+event.mimeType+';base64,'+event.image;
      status.textContent=ui('已返回画面','Image returned');
      caption.textContent=ui('最近返回 ','Last returned ')+(event.frames?.at(-1)??'')+'f';
      frame.hidden=false;
    }
  };
  return box;
}
// The conversation owns this message. Replaying it from history only restores
// the images and status. Only the live request has a response channel.
export function designMessage(record,signal){
  const node=el('section','designReview'),gallery=el('div','designGallery');
  const images=record.images;
  const status=el('output','designStatus');
  status.setAttribute('aria-live','polite');
  node.append(el('strong','',ui('设计稿','Designs')));
  if(record.detail)node.append(el('div','designDetail',record.detail));
  node.append(gallery,status);
  let approve,answer,feedback;
  let remaining=Array.isArray(images)&&images.length>0?images.length:Infinity;
  const showStatus=()=>{
    status.textContent=record.approved===true?ui('已确认','Approved'):record.approved===false?
      ui('已退回修改','Changes requested'):ui('未确认','Not approved');
    if(typeof record.approved==='boolean'){
      status.classList.add('designReply');
      if(record.feedback)status.append(el('div','',record.feedback));
    }
  };
  if(signal){
    answer=new Promise(resolve=>{
      const actions=el('div','designActions');
      feedback=el('input','designFeedback');
      feedback.placeholder=ui('退回时可写修改意见','Optional feedback for changes');
      feedback.setAttribute('aria-label',feedback.placeholder);
      feedback.addEventListener('keydown',event=>{
        event.stopPropagation();
        if(event.key==='Enter'&&!event.isComposing&&feedback.value.trim()){
          event.preventDefault();finish(false);
        }
      });
      feedback.oninput=()=>{if(approve)approve.disabled=remaining!==0||!!feedback.value.trim();};
      const cancel=()=>finish(null);
      const finish=value=>{
        if(!approve)return;
        signal.removeEventListener('abort',cancel);
        approve.disabled=decline.disabled=true;
        approve=null;
        actions.remove();
        record.approved=value;
        if(value===false)record.feedback=feedback.value.trim();
        showStatus();
        resolve(record.feedback?{approved:false,feedback:record.feedback}:value);
      };
      approve=button(ui('确认设计稿','Approve designs'),()=>finish(true),'primary designApprove');
      approve.disabled=true;
      const decline=button(ui('退回修改','Request changes'),()=>finish(false),'designDecline');
      actions.append(feedback,decline,approve);
      node.append(actions);
      status.textContent=ui('正在加载设计稿…','Loading designs…');
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted)cancel();
    });
  }else showStatus();
  const failed=()=>{
    if(approve&&approve.disabled&&!signal.aborted)
      status.textContent=ui('设计稿未能完整显示，请退回重做。','Some images could not be displayed. Request changes.');
  };
  if(!Array.isArray(images)||!images.length){
    failed();
    return {node,answer};
  }
  const ready=()=>{
    if(--remaining===0&&approve&&!signal.aborted){
      status.textContent='';
      approve.disabled=!!feedback.value.trim();
    }
  };
  for(const [i,file] of images.entries()){
    if(file?.type==='audio'&&file.mimeType==='audio/wav'&&file.data){
      const audio=el('audio');
      audio.controls=true;
      audio.preload='auto';
      audio.setAttribute('aria-label',ui(`试听稿 ${i+1}`,`Audio preview ${i+1}`));
      audio.addEventListener('loadeddata',ready,{once:true});
      audio.onerror=failed;
      audio.src='data:audio/wav;base64,'+file.data;
      gallery.append(audio);
      continue;
    }
    if(file?.type!=='image'||!['image/png','image/jpeg','image/webp'].includes(file.mimeType)||!file.data){
      failed();continue;
    }
    const item=el('figure'),img=el('img');
    const label=ui(`设计稿 ${i+1}`,`Design ${i+1}`);
    const zoom=button('',()=>{
      const large=item.classList.toggle('expanded');
      zoom.setAttribute('aria-pressed',String(large));
      zoom.scrollIntoView({block:'nearest'});
    });
    img.alt=label;
    zoom.title=ui('切换大图','Toggle larger view');
    zoom.setAttribute('aria-pressed','false');
    zoom.append(img);
    item.append(zoom,el('figcaption','',label));
    gallery.append(item);
    if(!signal)img.loading='lazy';
    img.onerror=failed;
    img.onload=()=>{
      if(!img.naturalWidth||!img.naturalHeight)return failed();
      ready();
    };
    img.src='data:'+file.mimeType+';base64,'+file.data;
  }
  return {node,answer};
}
export function interaction(q,signal,relay={}){
  if(signal?.aborted||q.design===true)return Promise.resolve(null);
  const handoff=q.kind==='handoff',confirm=q.kind==='confirm';
  const autoStarted=q.target?.transport?.autoStarted===true;
  const box=modal('agentQuestion',handoff?(autoStarted?ui('外部 Agent 已启动','External Agent started'):ui('交给原生会话','Hand off to your session')):q.title||'Agent');
  return new Promise(resolve=>{
    let answer=null;
    const finish=value=>{answer=value;box.dialog.close();};
    const cancel=()=>finish(null);
    box.dialog.addEventListener('close',()=>{
      signal?.removeEventListener('abort',cancel);
      resolve(answer);
    },{once:true});
    if(handoff){
      const body=el('textarea'),details=el('details','handoffText');
      body.value=q.detail;body.readOnly=true;body.rows=6;
      const transport=q.target?.transport;
      if(transport?.schema==='vidbricks.agent-transport.v1'){
        const runtime=el('small','handoffRuntime');
        runtime.textContent=ui(
          `${transport.autoStarted?'已自动启动未知 Agent · ':'已准备 Agent Host Runtime · '}工作区 ${transport.workspaceRoot} · ${transport.launchable?'可启动':'等待外部会话读取'}`,
          `${transport.autoStarted?'Unknown Agent started automatically · ':'Agent Host Runtime ready · '}workspace ${transport.workspaceRoot} · ${transport.launchable?'launchable':'waiting for external session'}`
        );
        box.main.append(runtime);
      }
      const copied=el('small');copied.setAttribute('role','status');
      const copy=button(ui('复制要求和选区','Copy request and context'),box.safe(()=>write(q.detail,copy)));
      async function write(value,control){
        try{await navigator.clipboard.writeText(value);}
        catch{details.open=true;body.value=value;body.select();box.warn(ui('内容已选中，请手动复制。','Selected. Copy manually.'));return;}
        body.value=q.detail;
        box.warn('');
        copied.textContent=control===copy?ui('已复制要求和选区','Request and context copied'):ui('已复制 MCP 短指令','MCP invitation copied');
      }
      const actions=el('div','agentActions');
      actions.append(copy);
      if(q.ticket){
        const short=ui('请用 VidBricks MCP 的 studio_task 读取并处理本轮请求。','Use VidBricks MCP studio_task for this request. ')+
          JSON.stringify({ticket:q.ticket,tool:'request'})+ui(' 后续用同一 ticket 调用本轮工具，工作稿由我在 VidBricks 确认。',' Keep the ticket for subsequent calls. I will review in VidBricks.');
        const invite=button(ui('复制 MCP 短指令','Copy MCP invitation'),box.safe(()=>write(short,invite)));
        invite.id='copyAgentTask';actions.append(invite);
      }
      if(q.ticket)box.main.append(handoffProgress(q.target,relay));
      details.append(el('summary','',ui('查看交接内容','View full request')),body);
      box.main.append(el('p','',autoStarted?
        ui('外部 Agent 已在工程工作区启动。可在已打开的终端或 APP 中继续操作，也可以使用 MCP 短指令读取本轮请求。完成后取回工作稿，本轮 Runtime 随即关闭。',
          'The external Agent has started in the project workspace. Continue in the opened terminal or app, or use the MCP invitation to read this request. Collecting the result closes this Runtime.'):
        ui('粘贴到你信任的终端或 Agent APP。已连接 VidBricks MCP 时可复制短指令。完成后取回工作稿，本轮连接随即失效。',
          'Paste into your trusted terminal or app. Use the shorter invitation with VidBricks MCP. Collecting the result closes this connection.')),actions,copied,details);
      for(const b of q.images??[]){
        if(!['image/png','image/jpeg','image/webp'].includes(b.mimeType))continue;
        const download=el('a','',ui('下载附图并一同发送','Download attachment to send with request'));
        download.href='data:'+b.mimeType+';base64,'+b.data;download.download='VidBricks.'+b.mimeType.split('/')[1];
        box.main.append(download);
      }
    }else box.main.append(el('pre','',q.detail??''));
    const structured=handoff&&q.target?.structuredReply;
    const reply=q.choices?.length?dropdown(q.choices):el('textarea');
    if(!confirm){
      if(structured)box.main.append(el('small','',ui('请粘贴原生会话返回的 JSON 结果，再点「完成并取回」。','Paste the JSON from your client, then collect the result.')));
      reply.placeholder=structured?ui('粘贴 JSON 结果','Paste the JSON result'):handoff?ui('可粘贴回复，接收工作稿时可留空','Paste the reply or leave blank for a proposal'):ui('回复','Answer');
      box.main.append(reply);
    }
    const decline=button(handoff?ui('取消交接','Cancel'):ui('拒绝','Decline'),()=>finish(confirm?false:null));
    box.footer.append(decline,button(handoff?ui('完成并取回','Collect result'):confirm?ui('允许本次','Allow once'):ui('回复','Reply'),()=>{
      if(structured&&!reply.value.trim()){
        box.warn(ui('请粘贴结果','Paste a result'));reply.focus();return;
      }
      finish(confirm?true:reply.value);
    },'primary'));
    signal?.addEventListener('abort',cancel,{once:true});
    box.show();decline.focus();
  });
}

export const modelKey=(m,protocol)=>protocol==='pi'?m.provider+'/'+m.id:m.id;
// Remember explicit selections while the same chat is mounted/reopened.
// Never serialize permission grants into a project, transcript or localStorage.
const chatAccess=new WeakMap();
export function modelPicker(api,warn,compact=false,chat={},owner=chat){
  const defaultLabel=ui('沿用原生模型','Native model');
  const model=dropdown([['',defaultLabel]]);
  model.id=document.getElementById('aiModel')?'editionModel':'aiModel';
  const panel=el('details','agentConnection'),summary=el('summary');
  const agent=dropdown([]),manual=input(),state=el('small'),path=el('small'),actions=el('div','agentActions');
  agent.id=compact?'agentPicker':'utilityAgent';
  const filter=input();
  filter.type='search';filter.placeholder=ui('按名称或路径查找','Find by name or path');
  filter.setAttribute('aria-label',filter.placeholder);filter.hidden=true;
  const session=dropdown([['',ui('新会话','New session')]]);
  const prompt=ui('输入原生会话 ID','Native session ID');
  manual.placeholder=prompt;manual.setAttribute('aria-label',prompt);
  let current,saved,epoch=0,nextPage,preference,explicit,needsConnection;
  function value(){
    if(!current?.available)throw Error(ui('请先选择可用的 Agent','Select an available agent first'));
    return {agent:current.id,agentIdentity:current.identity,
      ...compact&&manual.value.trim()?{nativeSession:manual.value.trim()}:{}};
  }
  // Choosing a client for one conversation must not silently change the
  // default in another project, in CLI commands, or in a separate window.
  const prefer=button('',async()=>{
    const row=current,turn=epoch;
    if(!row?.available||explicit)return;
    prefer.disabled=true;
    try{
      const clear=preference===row.id;
      const data=await api({action:'chooseAgent',agent:clear?'':row.id,agentIdentity:clear?undefined:row.identity});
      if(turn===epoch){preference=data.preferred;preferenceButton();}
    }catch(e){warn(e);}finally{prefer.disabled=false;}
  });
  prefer.className='agentPreference';
  const launcher=button(ui('配置工程 Launcher','Configure project launcher'),async()=>{
    const row=current;
    if(row?.protocol!=='external')return;
    const protocol=window.prompt(ui('协议（acp、claude、codex、pi 或 terminal）','Protocol (acp, claude, codex, pi or terminal)'),row.launcher?.protocol||'acp')?.trim();
    if(!protocol)return;
    const command=window.prompt(ui('PATH 命令或工程内相对入口','PATH command or workspace-relative entry'),row.launcher?.command||'codex')?.trim();
    if(!command)return;
    const initial=Array.isArray(row.launcher?.args)?JSON.stringify(row.launcher.args):'[]';
    const text=window.prompt(ui('启动参数（JSON 数组）','Launcher arguments (JSON array)'),initial);
    if(text===null)return;
    let args;
    try{args=JSON.parse(text);if(!Array.isArray(args)||!args.every(value=>typeof value==='string'))throw Error();}
    catch{warn(Error(ui('启动参数必须是字符串数组','Arguments must be a string array')));return;}
    launcher.disabled=true;
    try{await api({action:'configureExternalLauncher',launcher:{protocol,command,args}});await model.refreshConnection();}
    catch(e){warn(e);}finally{launcher.disabled=false;}
  });
  const clearLauncher=button(ui('移除工程 Launcher','Remove project launcher'),async()=>{
    clearLauncher.disabled=true;
    try{await api({action:'configureExternalLauncher',clear:true});await model.refreshConnection();}
    catch(e){warn(e);}finally{clearLauncher.disabled=false;}
  });
  function preferenceButton(){
    prefer.hidden=!!explicit||!current?.available;
    prefer.textContent=preference&&current?.id===preference?ui('取消首选','Clear default'):ui('设为首选','Set as default');
  }
  const check=button(ui('检查连接','Check connection'),()=>model.reloadModels());
  const list=button(ui('读取会话','List sessions'),async()=>{
    const turn=epoch;
    list.disabled=true;
    try{
      const result=await api({action:'agentSessions',...value(),cursor:nextPage});
      if(epoch!==turn)return;
      if(!nextPage)session.length=1;
      for(const row of result.sessions)session.add(new Option(row.title||row.id,row.id));
      nextPage=result.cursor;
      session.hidden=session.length===1;
      list.textContent=nextPage?ui('更多会话','More sessions'):ui('读取会话','List sessions');
      if(session.hidden)state.textContent=ui('此工程暂未列出会话，可输入 ID','No sessions listed. Enter an ID.');
    }catch(e){warn(e);}finally{list.disabled=false;}
  });
  session.onchange=()=>{manual.value=session.value;chatAccess.delete(owner);accessMode='';displayAccess();};
  manual.oninput=()=>{session.value=manual.value;chatAccess.delete(owner);accessMode='';displayAccess();};
  const missing=ui('本机只有对话记录。请连接原会话 ID，交给原生客户端，或新建对话。','Only history is available here. Link the original session ID, hand off, or start a new chat.');
  const refresh=button(ui('重新检测','Rescan'),()=>model.refreshConnection());
  const info=el('small');
  const selectLabel=ui('选择 Agent','Choose agent');
  const scope=el('div','agentSession');
  const accessBox=el('div','agentAccess');
  const access=dropdown([['',ui('沿用原生设置','Client defaults')],
    ['auto',ui('帮我批准权限','Auto-review approvals')],
    ['full',ui('完全访问权限','Full access')],
    ['manual',ui('手动批准权限','Manual approvals')]]);
  const accessHint=el('small');
  access.id=compact?'agentAccess':'utilityAccess';
  accessHint.id=access.id+'Hint';
  access.setAttribute('aria-describedby',accessHint.id);
  accessBox.append(field('agentAccess',ui('Codex 权限','Codex permissions'),access),accessHint);
  let accessMode='',baseSummary='';
  function displayAccess(){
    access.value=accessMode;
    summary.textContent=baseSummary+(accessMode?' · '+access.selectedOptions[0].text:'');
    accessBox.dataset.mode=accessMode;
    accessHint.textContent=({
      auto:ui('Codex 自动审查需要授权的操作，可拒绝高风险请求。','Codex reviews permission requests and may deny risky operations.'),
      full:ui('可直接运行命令、联网和修改工程外文件。原生操作无法通过撤销草稿恢复。','Commands, network and files outside the project are accessible. Draft undo cannot revert native operations.'),
      manual:ui('终端只读。需要额外权限时由你决定。','Read-only terminal. You decide on additional permissions.')
    })[accessMode]??ui('使用原生权限设置。本次选择仅在当前对话中生效。','Use the native settings. Changes apply only to this chat.');
  }
  access.onchange=()=>{
    if(access.value==='full'&&accessMode!=='full'&&!window.confirm(ui(
      '为当前对话开启完全访问权限？\nCodex 可直接执行命令、联网、读取和修改工程外文件，无需逐次确认。撤销草稿无法恢复这些改动。仅在信任此工程和任务时开启。',
      'Allow full access in this chat?\nCodex can run commands, use the network, and read or change files outside the project without asking each time. Draft undo cannot restore them. Only enable this for trusted work.'))){
      access.value=accessMode;return;
    }
    accessMode=access.value;
    if(accessMode)chatAccess.set(owner,{mode:accessMode,session:chat.session,identity:current.identity});
    else chatAccess.delete(owner);
    displayAccess();
  };
  const codex=el('a','nativeThread',ui('在 Codex 中打开','Open in Codex'));
  codex.rel='noreferrer noopener';
  let pending;
  function modelMenu(){
    const protocol=current?.protocol;
    if(!current?.available||!['codex','pi','claude','acp'].includes(protocol))return;
    function action(label,key){
      const option=new Option(label,'');
      option.dataset.action=key;
      model.add(option);
    }
    if(protocol!=='claude')action(ui('重新读取模型…','Reload models…'),'load');
    action(ui('输入模型 ID…','Enter model ID…'),'custom');
  }
  let chosen='';
  model.addEventListener('change',()=>{
    const action=model.selectedOptions[0]?.dataset.action;
    if(action){
      model.value=chosen;
      if(action==='load'){void model.reloadModels();return;}
      const hint=current.protocol==='pi'?'provider/model':ui('原生模型 ID','Native model ID');
      const id=window.prompt(hint,chosen)?.trim();
      if(!id)return;
      if(![...model.options].some(o=>o.value===id))model.add(new Option(id,id),model.options[1]);
      model.value=id;
    }
    chosen=model.value;
  });
  scope.append(list,session,manual,codex);
  function show(row,preserve=false){
    const same=!!row?.identity&&row.identity===current?.identity&&row.available;
    const keep=preserve&&same;
    epoch++;
    pending?.abort();
    pending=undefined;
    check.disabled=false;
    current=row;
    preferenceButton();
    const external=row?.protocol==='external';
    const available=row?.available;
    agent.value=row?.id??'';
    agent.disabled=!!saved;
    accessBox.hidden=!available||row?.protocol!=='codex';
    const remembered=chatAccess.get(owner);
    if(accessBox.hidden||!remembered||remembered.identity!==row.identity||remembered.session!==chat.session){
      chatAccess.delete(owner);
      accessMode='';
    }else accessMode=remembered.mode;
    baseSummary=row?row.name+(saved?.session?ui(' · 已关联',' · Linked'):external&&row.launcher?.status!=='missing'?ui(' · 工程 Launcher',' · Project launcher'):external?ui(' · 复制到会话',' · Handoff'):ui(' · 客户端协议',' · Client protocol')):ui('连接你的 Agent','Connect your agent');
    displayAccess();
    path.textContent=[row?.wsl,row?.location,row?.launcher?.command].filter(Boolean).join(' · ');
    path.title=path.textContent;
    state.textContent=!row?ui('选择已安装的客户端，或交给正在使用的终端或 APP。','Select a client or hand off to an existing terminal or app.'):!available?ui('启动器不可用，请重新检测','Launcher unavailable. Rescan.'):external&&row.launcher?.status==='missing'?
      ui('工程 Launcher 已配置，但当前电脑未找到它。可安装对应 Agent，或继续手工交接。','The project launcher is configured but missing on this computer. Install the Agent or use handoff.'):
      external&&row.launcher?
      ui('工程 Launcher 已解析，将在工作区内启动完整 Runtime。','Project launcher resolved. Full Runtime will start inside the workspace.'):
      external?ui('发送时复制上下文，继续使用原来的终端或 APP。','Copy context at send time and stay in your existing terminal or app.'):
      saved?.resume===false?ui('下次发送将从当前工程新开原生会话，不继承客户端记忆。','The next message starts a new native session with the current project and no client memory.'):
      saved?ui('此对话已关联。可从当前稿新开会话以更换 Agent。','Linked chat. Start from this draft to switch agents.'):
      ui('由原客户端管理登录、模型和权限。部分 APP 功能仅在原窗口可用。','Your client manages sign-in, models and permissions. Some app features require the original window.');
    check.hidden=!available||external;
    launcher.hidden=!external;
    clearLauncher.hidden=!external||!row?.launcher;
    scope.hidden=!compact||external||!available;
    session.hidden=true;session.length=1;nextPage=undefined;
    list.hidden=!!saved||!['codex','acp'].includes(row?.protocol);
    manual.value=saved?.session??(keep&&!saved?manual.value:'');manual.readOnly=!!saved;
    codex.hidden=row?.protocol!=='codex'||!!row.wsl||!(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(saved?.session));
    if(!codex.hidden)codex.href='codex://threads/'+saved.session;
    else codex.removeAttribute('href');
    if(!keep||model.getAttribute('aria-busy')==='true'){
      chosen='';
      model.removeAttribute('aria-busy');
      model.replaceChildren(new Option(defaultLabel,''));
      modelMenu();
      model.models={models:[],protocol:row?.protocol,identity:row?.identity};
    }
    model.dispatchEvent(new Event('modelsready'));
    if(!available||needsConnection&&!external)panel.open=true;
  }
  async function load(preserve=false){
    const turn=++epoch;
    try{
      const data=await api({action:'agents',...chat});
      if(turn!==epoch)return;
      saved=data.binding;
      needsConnection=!!data.needsConnection;
      model.hasAgentDraft=!!data.hasAgentDraft;
      model.hasPendingDraft=!!data.hasPendingDraft;
      model.dispatchEvent(new Event('draftstate'));
      preference=data.preferred;
      explicit=data.explicit;
      const prior=saved??(preserve?current:undefined);
      const id=saved?.agent??(preserve?current?.id:undefined)??preference;
      agent.replaceChildren(new Option(selectLabel,''));
      for(const row of data.agents){
        if(!row.available&&!row.custom&&id!==row.id)continue;
        const option=new Option(row.name+(row.available?'':ui(' · 不可用',' · Unavailable')),row.id);
        option.disabled=!row.available;option.title=row.location||row.name;
        agent.add(option);
      }
      const row=data.agents.find(a=>a.id===id);
      show(prior&&row?.identity!==prior.identity?{...row,id,name:row?.name??id,available:false}:row,preserve);
      filter.value='';filter.hidden=!!saved||agent.length<=6;
      filter.oninput=()=>{
        const query=filter.value.toLowerCase().trim();
        for(const option of agent.options)option.hidden=!!option.value&&!option.selected&&
          ![option.text,option.title,option.value].join(' ').toLowerCase().includes(query);
      };
      if(data.missingPreference&&!saved)state.textContent=ui('上次选择的启动路径已变化，请重新选择。','Launcher changed. Select again.');
      info.textContent=(needsConnection?missing+' ':'')+(data.apps.length?ui('检测到桌面应用 ','Desktop apps ')+data.apps.join(' · ')+'. ':'')+
        ui('自定义连接可用 vidbricks agents link 添加，工程 Launcher 可在此配置。','Add a launcher with vidbricks agents link, or configure the project launcher here.');
      agent.onchange=()=>{
        const row=data.agents.find(a=>a.id===agent.value);
        show(row);
        if(row?.available&&['codex','pi','acp'].includes(row.protocol))void model.reloadModels(true);
        filter.value='';filter.oninput();
        if(row&&(!needsConnection||row.protocol==='external'))panel.open=false;
      };
    }catch(e){warn(e);panel.open=true;}
  }
  model.reloadModels=async(catalogOnly=false)=>{
    if(pending)return;
    const turn=epoch;
    pending=new AbortController();
    check.disabled=true;
    model.setAttribute('aria-busy','true');
    model.options[0].text=ui('正在读取模型…','Loading models…');
    try{
      const data=await api({action:catalogOnly?'models':'inspectAgent',...value()},pending.signal);
      if(turn!==epoch)return;
      let selected=model.value;
      model.replaceChildren(new Option(defaultLabel+(data.selected?' · '+data.selected.id:''),''));
      for(const m of data.models){
        const name=modelKey(m,current.protocol);
        const option=new Option(m.name||name,name);option.title=name;model.add(option);
      }
      const fallback=data.selected?.id??(data.models[0] ? modelKey(data.models[0],current.protocol) : undefined);
      if(!selected)selected=fallback??'';
      if(selected&&![...model.options].some(o=>o.value===selected))model.add(new Option(selected,selected));
      model.value=chosen=selected;
      modelMenu();
      model.models={...data,protocol:current.protocol,identity:current.identity};
      model.dispatchEvent(new Event('modelsready'));
      state.textContent=data.status==='login'?ui('请先在原生客户端登录','Sign in using your client'):
        data.status==='ready'?ui('已连接','Connected'):ui('请在客户端确认状态','Check your client');
      if(!data.models.length&&data.status!=='login'&&['codex','pi','claude','acp'].includes(current.protocol)){
        state.textContent+=' · '+ui('客户端未列出模型。可输入模型 ID 或沿用原生设置。','No models listed. Enter a model ID or keep client defaults.');
        panel.open=true;
      }
    }catch(e){
      if(turn!==epoch)return;
      model.options[0].text=defaultLabel;
      state.textContent=String(e.message??e);panel.open=true;
    }finally{
      if(turn===epoch){pending=undefined;check.disabled=false;model.removeAttribute('aria-busy');}
    }
  };
  actions.append(refresh,check,prefer,launcher,clearLauncher);
  agent.setAttribute('aria-label',selectLabel);
  panel.append(summary,filter,agent,accessBox,path,state,scope,actions,info);
  model.connection=panel;
  let ready;
  model.optionsForAgent=async()=>{
    await ready;
    const options=value();
    if(!accessBox.hidden&&accessMode)options.codexAccess=accessMode;
    if(needsConnection&&options.agent!=='external'&&!options.nativeSession)throw Error(missing);
    return options;
  };
  api.connection??=new Map();
  const register=()=>api.connection.set(chat.session??'',model.optionsForAgent);
  model.linkChat=session=>{
    if(chat.session===session&&ready)return ready;
    accessMode='';
    displayAccess();
    if(api.connection.get(chat.session??'')===model.optionsForAgent)api.connection.delete(chat.session??'');
    chat.session=session;
    register();
    return ready=load();
  };
  if(!compact||chat.session)model.linkChat(chat.session);
  model.refreshConnection=()=>ready=load(true);
  if(!compact)queueMicrotask(()=>model.closest('label')?.after(panel));
  return model;
}
