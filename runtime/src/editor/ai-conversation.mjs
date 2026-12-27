import {assetUrl} from '../scene.mjs';
import {aiMessage} from './ai-message.mjs';
import {chatTitle} from './intent.mjs';
import {chatSidebar} from './chat-sidebar.mjs';
import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field} from './forms.mjs';
import {decorate} from './icons.mjs';
import {prose,exchange,questionRecord,appendActivity,snapshotActivity,pastActivity} from './agent-timeline.mjs';
import {designMessage,interaction} from './agent-controls.mjs';

const levels=[['off','关闭'],['minimal','最低'],['low','低'],['medium','中'],['high','高'],['xhigh','超高'],['max','最高']];
const strength=value=>ui(levels.find(([v])=>v===value)?.[1]??'默认',value||'Default');
const title=t=>t.status==='failed'?ui('失败','Failed'):t.status==='paused'?ui('已停止','Stopped'):
  t.action==='consult'?ui('回答','Answer'):t.action==='plan'?ui('制作视频','Create video'):t.action==='generate'?ui('成片预览','Video preview'):ui('修改建议','Proposal');
const summary=t=>Array.isArray(t.result)?t.result.join(' · '):String(t.result??'');
const group=t=>t.session??'legacy';

function elapsed(ms){
  const n=Math.floor(ms/1000),m=Math.floor(n/60);
  return (m?m+ui(' 分钟 ',' min '):'')+n%60+ui(' 秒',' s');
}
function diagnostic(text){
  try{
    const {object,field,frame,expression,reason,fix}=JSON.parse(text);
    if(reason)return [object,field,frame==null?'':ui('第 '+frame+' 帧','Frame '+frame),expression,reason,fix].filter(Boolean).join(' · ');
  }catch{}
  return text;
}
function deliveryLabel({status,attachments:a}){
  const label={
    not_sent:ui('正文未发送','Request not sent'),
    sent:ui('正文已发送，等待回执','Sent, awaiting receipt'),
    acknowledged:ui('客户端已接收正文','Request received by client'),
    receipt_unknown:ui('未确认客户端是否收到，请先核对会话再重试','Receipt unknown. Check the session before retrying.'),
    execution_failed:ui('正文已送达，执行失败','Request received, execution failed')
  }[status];
  if(!a||status==='not_sent')return label;
  const inline=a.handoff?ui('交接附图 '+a.handoff,'Images in handoff '+a.handoff):
    ui('随正文附图 '+a.inline+'/'+a.total,'Inline images '+a.inline+'/'+a.total);
  const fallback=a.inline===a.total||a.handoff?'':a.original==='available'?
    ui('可用 request 取原图','Originals available via request'):a.original==='unverified'?
    ui('可尝试用 request 取原图，连接待确认','Try request for originals. Connection unverified.'):
    ui('任务通道无法取回原图','Originals unavailable via task channel');
  const reason=a.handoff||a.imageInput?'':a.imageInput===false?
    ui('当前连接不支持附图','Inline images unsupported'):ui('附图能力未确认','Image input unconfirmed');
  return [label,inline,reason,a.invalid?ui(a.invalid+' 张附图格式无效',a.invalid+' invalid image(s)'):'',fallback].filter(Boolean).join(' · ');
}
function eventLabel(e){
    if(e.phase==='promptDelivery')return deliveryLabel(e.delivery);
    if(e.phase==='capabilityHandshake')return e.status==='pending'?ui('正在核对客户端能力','Checking client capabilities'):'';
    if(e.phase==='promptSent')return '';
    if(e.phase==='receiving'&&e.preview)return e.preview;
    if(e.phase==='toolFinished'||e.phase==='nativeToolEnd')return (e.tool??'')+' · '+(e.status==='returned'?ui('完成','Done'):e.status==='cancelled'?ui('已取消','Cancelled'):ui('失败','Failed'))+' · '+e.elapsedMs+' ms';
    if(e.phase==='mountUnavailable')return ui('工作副本未挂载 ','Skipped workspace file ')+e.path+' · '+e.issue;
    if(e.phase==='commentary')return e.text;
    if(e.phase==='reasoning')return ui('思考','Thinking');
    if(e.phase==='brief'){
      const {width,height,seconds,fps}=e.settings??{};
      if(![width,height,seconds,fps].every(Number.isFinite))return ui('已收到创作要求','Brief received');
      return ui(`我会按 ${width} × ${height}、${seconds} 秒、${fps} fps 制作这条视频。`,`I’ll use ${width} × ${height} at ${fps} fps for ${seconds} seconds.`)+
        (!e.references?'':e.samples?ui(`已收到 ${e.references} 份参考素材，附带 ${e.samples} 个视频采样帧。`,` Received ${e.references} references and ${e.samples} sampled frames.`):
          ui(`已绑定 ${e.references} 份参考素材，可自主查看原件与选帧。`,` ${e.references} references available for inspection and frame selection.`));
    }
    if(e.phase==='verified')return ui(`已抽检 ${e.frames} 帧。当前方案包含 ${e.layers} 个图层，其中 ${e.animated} 个含动画轨道。`,`Checked ${e.frames} frames across ${e.layers} layers, including ${e.animated} with animation tracks.`)+
      (e.assets?ui(`已绑定 ${e.assets} 份项目素材。`,` Linked ${e.assets} project assets.`):'');
    if(e.phase==='skill')return ui(`已读取 ${e.document||'VidBricks'} Skill`,`Read ${e.document||'VidBricks'} Skill`);
    if(e.phase==='assetUsage')return e.candidates&&!e.used?
      ui(`尚未发现匹配项目素材被写入，候选 ${e.candidates} 项仍可复核`,`No matching project media is in the draft yet. ${e.candidates} candidate(s) remain available for review`):
      ui(`工作稿已引用 ${e.used} 项项目素材`,`Draft references ${e.used} project media item(s)`);
    if(e.phase==='preview')return ui('已生成预览','Preview ready');
    if(e.phase==='inspect'&&e.samples){
      const frames=Array.isArray(e.frames)&&e.frames.length?ui(' · 帧 ',' · Frames ')+e.frames.slice(0,8).join(', ')+(e.frames.length>8?'…':''):'';
      return ui(`已返回 ${e.samples} 张画面`,`Returned ${e.samples} image(s)`)+frames;
    }
    if(e.phase==='retry'&&e.text)return ui('检查时发现以下问题，正在修正。','Correcting a problem found during review.')+' '+diagnostic(e.text);
    const text={
      reconnecting:ui('连接中断，正在重新获取进度','Reconnecting to task'),
      reasoning:ui('Agent 正在思考','Agent is reasoning'),
      externalLaunchFailed:ui('未知 Agent 启动失败','Unknown Agent failed to start'),
      externalExited:ui('未知 Agent 进程已退出','Unknown Agent process exited'),
      externalResult:ui('已自动取回未知 Agent 结果','Unknown Agent result collected'),
      externalResultMissing:ui('未收到自动结果，准备外部交接','No automatic result. Preparing handoff'),
      handoffRead:ui('原生会话已读取请求','Request retrieved by the native client'),
      agentProfile:ui('已核对工具与 Skill','Tools and Skill checked'),
      toolFinished:[e.tool,e.status==='returned'?ui('已返回','Returned'):e.status==='cancelled'?ui('已取消','Cancelled'):ui('失败','Failed'),e.elapsedMs+' ms'].join(' · '),
      steerDelivered:ui('客户端已收到补充要求','Update received by the client.'),
      newSession:ui('原生记忆不可恢复，使用当前工程继续','New session using current project'),
      mountUnavailable:ui('部分文件无法挂载','Some files could not be mounted'),
      toolFailed:ui('工具返回错误','Tool returned an error')+(e.tool?' · '+e.tool:''),
      draftChanged:ui('已更新工作稿','Draft updated'),
      draftDiscarded:ui('已放弃候选，保留工作文件','Discarded proposal. Work files kept.'),
      repeatObservation:ui('多次返回相同画面，任务仍在进行','Repeated frames returned. Task still active.'),
      checkpointUnavailable:ui('工作稿暂时无法备份','Draft backup unavailable'),
      preparing:ui('正在连接模型','Connecting'),request:ui('模型已就绪，等待输出','Model ready, awaiting output'),
      redirecting:ui('正在切换到新要求','Switching direction'),redirected:ui('正在按新要求生成','Applying your update'),
      tool:({read:ui('正在阅读工程源码','Reading source'),write:ui('正在编写组件和场景','Writing components and scenes'),
        edit:ui('正在修改源码','Editing source'),ls:ui('正在查看工程目录','Listing files'),find:ui('正在定位文件','Finding files'),grep:ui('正在搜索源码','Searching source'),
        studio_preview:ui('正在试改工作稿','Previewing edits'),studio_layers:ui('正在查询图层','Inspecting layers'),
        studio_selection:ui('正在读取选区','Reading selection'),studio_guide:ui('正在查阅编辑协议','Reading editing guide'),
        video_assets:ui('正在分析素材','Inspecting media'),video_guide:ui('正在查阅制作规范','Reading production guide'),
        video_read:ui('正在读取工程','Reading project'),video_list:ui('正在查看工程文件','Listing files'),
        video_run:ui('正在运行制作脚本','Running author script'),video_workspace:ui('正在使用工作文件','Working with task files'),
        video_stage_file:ui('正在从工作文件更新草稿','Staging a work file'),
        video_compute:ui('正在计算场景数据','Computing scene data'),video_append:ui('正在追加图层','Appending layers'),
        video_patch:ui('正在修改图层','Updating layers'),video_task:ui('正在核对任务','Checking task'),
        video_pick:ui('正在自主选帧','Reading selected frames'),video_frames:ui('正在读取画面','Reading frames'),
        video_verify:ui('正在验收整片','Checking full video'),video_image:ui('正在读取参考图片','Reading a reference image'),
        video_audio:ui('正在测量音频','Measuring audio'),video_write:ui('正在编排图层与动作','Building layers and motion'),video_check:ui('正在检查画面与可编辑性','Checking frames and editability')})[e.tool],
      assetsPreflight:ui(`已预读项目素材 ${e.total??0} 项，匹配候选 ${e.matches??0} 项`,`Pre-indexed ${e.total??0} project media item(s), ${e.matches??0} candidate(s)`),
      compare:ui('正在核对画面、素材与分层','Checking visuals, media and layers'),
      inspect:ui('正在抽帧验收并模拟编辑','Inspecting rendered frames and testing edits'),
      receiving:ui('正在接收方案','Receiving proposal'),validate:ui('正在校验方案','Validating'),
      retry:ui('校验未通过，正在自动修正','Validation failed, retrying'),invalid:aiMessage(e.reason),
      shot:ui('正在合成镜头 ','Building shot ')+e.index+' / '+e.total,render:ui('正在渲染预览','Rendering preview')
    };
    return text[e.phase]||(e.phase==='tool'?ui('正在调用工具','Using a tool')+(e.tool?' · '+e.tool:''):e.phase);
}
function appendEvent(container,e){
  appendActivity(container,e,eventLabel(e));
}
function response(t,reviews=[],showReplyImages,updateButton){

  const content=document.createDocumentFragment();
  for(const review of reviews){
    if(review.before?.length)content.append(pastActivity(review.before));
    if(review.kind==='message'&&updateButton)content.append(updateButton(review.reply));
    else content.append((review.kind?exchange:designMessage)(review).node);
  }
  const tail=reviews.at(-1)?.after;
  if(tail?.length)content.append(pastActivity(tail));
  if(!tail&&t.activity?.length){
    const trace=el('details','aiTrace'),events=el('div');
    for(const item of t.activity)appendEvent(events,item);
    trace.append(el('summary','',ui('用时 ','Worked for ')+elapsed(t.durationMs??0)),events);
    trace.open=!!events.querySelector('.aiComment,.agentError')||!!t.running;
    content.append(trace);
  }
  const result=t.status==='failed'||t.action==='refine'?aiMessage(summary(t)):summary(t);
  let answer=t.running?ui('正在生成…','Generating…'):t.answer||[title(t),result].filter(Boolean).join(' · ');
  if(!t.status&&t.action==='generate'&&t.settings){
    const {width,height,seconds,fps}=t.settings;
    const spec=width+' × '+height+' · '+seconds+' s · '+fps+' fps';
    answer=(t.answer||ui('已生成视频预览。','Video preview ready.'))+'\n\n'+spec+'\n'+ui('可对比修改前后的画面，原稿保持不变。','Compare the preview with the original. Your draft is unchanged.');
  }else if(!t.status&&t.action==='consult')answer=result;
  else if(!t.native&&!t.status&&t.action==='plan')answer=(t.interrupted||/^生成中断/.test(result)?ui('已保留方案，等待继续。','Plan saved. Resume when ready.'):ui('已生成整片方案。','Video ready.'))+'\n'+result;
  content.append(t.status==='failed'?el('div','failed',answer):prose(el('div','aiAnswer'),answer));
  if(typeof t.imageReply?.id==='string'&&Number.isSafeInteger(t.imageReply.count)&&t.imageReply.count>0){
    const count=t.imageReply.count;
    content.append((!t.branchCopy&&showReplyImages?.(t.imageReply))||el('span','replyInfo',
      ui('本条回复有 '+count+' 张图片，仅在原会话的接收页面保留。','Images in this reply ('+count+') were kept only in the original tab and chat.')));
  }
  if(t.branchCopy)content.append(el('small','aiUsage',ui('分支副本 · 仅供查看，未带入原生会话','Local copy · not included in the native session')));
  for(const delivery of t.deliveries??[]){
    if(delivery.attachments||delivery.status!=='acknowledged')
      content.append(el('small','aiUsage',deliveryLabel(delivery)));
  }
  if(t.attachmentImagesReturned)content.append(el('small','aiUsage',ui('request 工具已返回图片 ','Images returned by request ')+t.attachmentImagesReturned));
  if(t.native){
    const m=t.agentEvidence;
    if(m)content.append(el('small','aiUsage',[t.agent,ui('取帧 ','Frames ')+m.frameImages,
      ui('重复 ','Repeated ')+m.repeatFrames,ui('写入 ','Writes ')+m.writes,ui('工具错误 ','Tool errors ')+m.toolErrors].join(' · ')));
  }else if(t.metrics){
    const m=t.metrics;
    const detail=el('details','aiUsage');
    const fmt=v=>Number.isFinite(v)?v.toLocaleString():'—';
    detail.append(el('summary','',[t.stage?.ad?ui('广告 Skill','Ad Skill'):'',ui('模型用量','Model usage'),fmt(m.transport?.requests??m.calls)+(m.transport?ui(' 次模型请求准备',' provider inputs'):ui(' 次调用',' invocations'))].filter(Boolean).join(' · ')),
      el('small','',ui('输入 ','Input ')+fmt(m.input)+ui(' · 输出 ',' · Output ')+fmt(m.output)+ui(' · 缓存读取 ',' · Cached ')+fmt(m.cacheRead)+
        ui(' · 图片 ',' · Images ')+fmt(m.images)+ui(' · 工具 ',' · Tools ')+fmt(m.tools)+ui(' · 重试 ',' · Retries ')+fmt(m.retries)));
    if(m.transport)detail.append(el('p','',ui('请求图片 ','Images in requests ')+m.transport.images+ui(' · 释放历史图片 ',' · Deferred historical images ')+m.transport.deferred));
    const e=m.evidence;
    if(e)detail.append(el('p','',[
      ui('成功选帧 ','Frame requests succeeded ')+(e.frameRequests-e.frameErrors)+'/'+e.frameRequests,
      ui('不同帧 ','Distinct ')+e.uniqueFrames,ui('重读帧 ','Repeat ')+e.repeatFrames,
      ui('输入附件 ','Attachments ')+e.initialImages,ui('复看附件 ','Reopened ')+e.thumbnails,
      ui('检查拼图 ','Sheets ')+e.sheets,ui('音频测量 ','Measurements ')+e.measurements,
      ui('音频片段 ','Audio clips ')+e.clips,ui('试算 ','Calculations ')+e.calculations,ui('写入 ','Writes ')+e.writes,
      ui('工具出错 ','Tool errors ')+e.toolErrors,ui('重复错误 ','Repeated errors ')+e.repeatedErrors
    ].join(' · ')));
    for(const row of m.breakdown??[]){
      const labels={scene:'场景',audio:'声音',quality:'质量',repair:'修复',audit:'验收',publish:'保存'};
      detail.append(el('p','',ui(labels[row.stage],row.stage)+' · '+fmt(row.calls)+ui(' 次 · 输入 ',' requests · Input ')+fmt(row.input)+ui(' · 输出 ',' · Output ')+fmt(row.output)));
    }
    content.append(detail);
  }
  if(Array.isArray(t.images))for(const file of t.images.slice(0,8)){
    if(typeof file?.path!=='string'||!/^Media\/[^/]+\.(png|jpg|webp)$/i.test(file.path))continue;
    const link=el('a'),img=el('img');
    try{link.href=img.src=assetUrl(file.path);}catch{continue;}
    img.loading='lazy';img.alt=file.name;img.style.maxWidth='100%';
    link.download=file.name;link.title=ui('下载图片','Download image');
    link.append(img);content.append(link);
  }
  return content;
}

function unsavedNotice(turn){
  const reason=turn.reason==='limit'?ui('会话记录已达上限。','Chat storage is full. '):
    turn.reason==='disk'?ui('磁盘空间不足。','Disk space is low. '):ui('无法保存会话记录。','Could not save the chat. ');
  return localTextNotice(reason+ui('此回复仅在本窗口显示，刷新或关闭网页前请复制。','Copy this reply before reloading or closing this tab.'),
    turn.answer,ui('复制回复','Copy reply'),ui('回复原文','Original reply')).note;
}

function localTextNotice(message,value,action,description,preview=false){
  const note=el('div','aiUnsaved'),label=el('span','',message);
  label.role='status';
  const status=el('span');status.role='status';
  function show(){
    const text=note.querySelector('textarea')??el('textarea');
    text.readOnly=true;text.value=value;text.rows=3;text.ariaLabel=description;
    label.after(text);
    return text;
  }
  const copy=button(action,async()=>{
    try{
      await navigator.clipboard.writeText(value);
      if(!preview)note.querySelector('textarea')?.remove();
      status.textContent=ui('已复制','Copied');
    }catch{
      const text=show();text.focus();text.select();
      status.textContent=ui('已选中，请手动复制','Selected. Copy manually.');
    }
  });
  note.append(label,copy,status);
  if(preview)show();
  return {note,status};
}

// The stored brief joins the initial message and acknowledged updates with
// one newline. Only split it when all available records agree byte for byte.
function requestParts({prompt,updates,temporary},exchanges){
  const whole={original:prompt,updates:[],inline:false};
  if(!updates&&!temporary)return whole;
  const live=exchanges.filter(r=>r.kind==='message');
  if(temporary&&updates==null)updates=live.map(r=>r.reply);
  if(!Array.isArray(updates)||!updates.length||updates.some(t=>typeof t!=='string'||!t.trim()))return whole;
  if(live.length&&(live.length!==updates.length||live.some((r,i)=>r.reply!==updates[i])))return whole;
  const suffix='\n'+updates.join('\n');
  if(!prompt.endsWith(suffix))return whole;
  return {original:prompt.slice(0,-suffix.length),updates,inline:!!live.length};
}

export function aiConversation({api,id,store,switchChat,forget,drafts,model,prompt,footer,lifetime,warn,change,reuse,syncSteer,restoreUpdate,clearDraft,onFinish,onActivity,onHistory,showReplyImages}){

  const box=el('div','aiSessions'),bar=el('div','aiSessionBar'),picker=el('strong');
  picker.id='aiSession';picker.setAttribute('aria-label',ui('历史会话','Chat history'));
  const fresh=button(ui('新会话','New chat'),()=>choose(crypto.randomUUID(),true));
  fresh.ariaLabel=fresh.title=fresh.textContent;fresh.id='aiNewChat';bar.append(picker,fresh);
  const tools=el('div','aiSessionTools');
  const manage=button('···',()=>list().length?menu(tools.hidden?'options':''):sidebar.manage());
  manage.id='aiManage';manage.disabled=true;
  manage.title=ui('管理会话','Manage chat');manage.setAttribute('aria-label',manage.title);
  bar.append(manage);
  const current=el('div','aiPending');current.hidden=true;
  const designs=el('div','aiDesigns'),pendingExchanges=[];
  const exchangeHistory=store.exchangeHistory??=new Map();
  let turnRef,priorRows=0;
  const exchangeKey=(turn,index)=>turn.turnRef??('local:'+index+':'+turn.at);
  function continueAfter(record,node){
    record.before=snapshotActivity(events);
    if(record.before.length)node.before(pastActivity(record.before));
    events.replaceChildren();streaming.textContent='';
    designs.append(trace);
    trace.open=true;
    reasoning=false;
    phase=ui('等待 Agent 继续处理','Waiting for the agent to continue');
    tick();
    meta.scrollIntoView({block:'nearest'});
  }
  function userMessage(reply){
    const record={kind:'message',reply,shown:Date.now()};
    const {node}=exchange(record);
    pendingExchanges.push(record);
    designs.append(node);
    continueAfter(record,node);
  }
  function presentQuestion(q,signal,relay){
    if(!active||signal.aborted||lifetime.aborted)return null;
    const stop=AbortSignal.any([signal,lifetime]);
    const {images,detail,choices,kind}=q;
    const inline=kind==='confirm'||kind==='text'||choices?.length&&!['confirm','handoff'].includes(kind);
    const record=q.design?{images,detail}:inline?questionRecord(q):{kind};
    record.shown=Date.now();
    pendingExchanges.push(record);
    let node,answer;
    if(q.design||inline){
      ({node,answer}=(q.design?designMessage:exchange)(record,stop));
    }else{
      record.title=ui('外部会话交接','Session handoff');
      node=el('section','agentExchange',record.title);
      answer=interaction(q,stop,relay).then(value=>{
        record.reply=value==null?ui('已取消','Cancelled'):ui('已取回','Collected');
        node.replaceChildren(...exchange(record).node.childNodes);
        return value;
      });
    }
    waiting=node;
    onActivity?.();
    tick();
    designs.append(node);
    node.scrollIntoView({block:'start'});
    return answer.then(value=>{
      if(waiting===node){waiting=null;onActivity?.();}
      if(active&&!stop.aborted&&node.isConnected)continueAfter(record,node);
      return value;
    });
  }
  function revealQuestion(){
    if(!waiting?.isConnected)return false;
    waiting.scrollIntoView({block:'nearest'});
    // Reopening the panel must never turn Enter into a permission grant.
    const field=waiting.querySelector('input:not(:disabled),textarea:not(:disabled),select:not(:disabled)');
    waiting.tabIndex=-1;
    (field??waiting).focus({preventScroll:true});
    return true;
  }
  const questions={reviewDesign:presentQuestion,interaction:presentQuestion,bindTurn:ref=>{turnRef=ref;}};
  const history=el('section','aiLog'),rows=el('div');
  const historyWarning=el('output','warning',ui('暂时无法读取会话记录。已保存的预览不受影响。','Chat history unavailable. Saved previews are unaffected.'));
  historyWarning.hidden=true;
  history.append(rows);box.append(bar,tools,history,historyWarning);
  const body=footer.parentElement.querySelector('.dialogBody');
  const following=()=>body.scrollHeight-body.clientHeight-body.scrollTop<80;
  const jump=el('div','aiJump'),endMarker=el('div','aiLogEnd');
  const latest=button(ui('回到最新','Jump to latest'),()=>{
    if(!revealQuestion()){
      body.scrollTop=body.scrollHeight;
      body.focus({preventScroll:true});
    }
  });
  latest.id='aiLatest';latest.hidden=true;
  decorate(latest,'down');
  body.tabIndex=-1;body.ariaLabel=ui('会话内容','Conversation');
  // Reserve space outside the scroller. The jump action must never cover a
  // design approval, tool permission, or editable field under the pointer.
  jump.append(latest);body.after(jump);body.append(endMarker);
  const observer=new IntersectionObserver(([entry])=>{
    if(lifetime.aborted||!body.isConnected)return;
    if(entry.isIntersecting&&document.activeElement===latest)body.focus({preventScroll:true});
    latest.hidden=entry.isIntersecting;
  },{root:body,rootMargin:'0px 0px 64px 0px'});
  observer.observe(endMarker);
  lifetime.addEventListener('abort',()=>observer.disconnect());
  const thinking=dropdown([['',ui('默认','Default')],...levels.map(([v])=>[v,strength(v)])]);
  thinking.id='aiThinking';thinking.value=store.thinking||'';
  thinking.onchange=()=>{store.thinking=thinking.value;syncModel();};

  function syncModel(){
    const data=model.models;
    const current=model.value?data?.models.find(m=>(data.protocol==='pi'?m.provider+'/'+m.id:m.id)===model.value):data?.selected;
    if(data?.identity!==store.agentIdentity){store.agentIdentity=data?.identity;store.thinking='';}
    for(const option of thinking.options)option.disabled=!!(option.value&&current?.efforts&&!current.efforts.includes(option.value));
    const acpThinking= data?.protocol==='acp'&&Array.isArray(data.configOptions)&&
      data.configOptions.some(option=>option?.category==='thought_level'||/reason|think|effort/i.test(`${option?.id??''} ${option?.name??''}`));
    thinking.disabled=current?.reasoning===false||data?.protocol==='external'||!data?.protocol||
      (data?.protocol==='acp'&&!acpThinking);
    thinking.value=thinking.disabled||current?.efforts&&!current.efforts.includes(store.thinking)?'':store.thinking||'';
    const name=model.value||(current?current.provider+'/'+current.id:'');
    thinking.title=thinking.disabled?ui('不支持调整推理强度','Fixed effort'):ui('推理强度','Reasoning effort')+' · '+strength(thinking.value||data?.thinking);
    model.title=name;
  }
  model.addEventListener('modelsready',syncModel);model.addEventListener('change',syncModel);syncModel();
  const level=field('thinking',ui('推理强度','Reasoning effort'),thinking);
  let turns=[],seq=0,active=false;
  const list=()=>turns.filter(t=>group(t)===store.id);
  // Display temporary replies in order without including them in persisted
  // branch cursors, chat management or reconstructed native input.
  const temporary=store.unsavedTurns??=[];
  function keepUnsaved(turn){
    if(!turn||turn.session!==store.id||turn.composition!==id||typeof turn.answer!=='string'||typeof turn.prompt!=='string')return;
    temporary.push({...turn,native:true,result:turn.answer,temporary:true,position:list().filter(t=>!t.running).length+temporary.length});
  }
  let saving=false;
  function menu(view){
    tools.replaceChildren();tools.hidden=!view;
    manage.setAttribute('aria-expanded',String(!!view));
    if(!view)return;
    const row=el('div','aiSessionBar');
    const cancel=button(ui('取消','Cancel'),()=>{menu('');manage.focus();});
    if(view==='options'){
      const rename=button(ui('重命名','Rename'),()=>menu('name'));
      const remove=button(ui('删除会话','Delete chat'),()=>menu('delete'),'danger');
      const {pinned,archived}=list()[0]??{};
      const pin=button(pinned?ui('取消置顶','Unpin'):ui('置顶','Pin'),()=>update('pinSession',undefined,!pinned));
      const archive=button(archived?ui('取消归档','Unarchive'):ui('归档','Archive'),()=>update('archiveSession',undefined,!archived));
      pin.id='aiPin';archive.id='aiArchive';
      rename.id='aiRename';remove.id='aiDelete';row.append(rename,pin,archive,remove,cancel);
    }else if(view==='name'){
      const field=el('input'),save=button(ui('保存','Save'),()=>update('renameSession',field.value));
      field.maxLength=80;field.id='aiChatTitle';field.setAttribute('aria-label',ui('会话标题','Chat title'));
      field.value=list()[0]?.sessionTitle||picker.title.slice(0,80);
      field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();save.click();}};
      row.append(field,save,cancel);
    }else{
      tools.append(el('p','',ui('将本地消息和工作稿移入回收文件？原生会话、工程和素材保留。','Recycle this local chat and its draft? The native session and project remain intact.')));
      const remove=button(ui('确认删除','Confirm deletion'),()=>update('deleteSession'),'danger');
      remove.id='aiConfirmDelete';row.append(remove,cancel);
    }
    tools.append(row);
    const input=row.querySelector('input');
    if(input){input.focus();input.select();}else if(view==='delete')cancel.focus();
  }
  tools.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();menu('');manage.focus();}};
  menu('');
  async function update(action,title,enabled,session=store.id){
    if(saving||active)return;
    saving=true;box.inert=true;warn('');
    try{
      const result=await api({action,id,session,title,enabled},lifetime);
      if(lifetime.aborted)return;
      menu('');
      if(action==='deleteSession'){
        if(session!==store.id){forget(session);await reload();return;}
        change();store.unsent='';store.deleted=true;
        turns=turns.filter(t=>group(t)!==session);
        switchChat(result?.nextSession??crypto.randomUUID());
        return;
      }
      await reload();
    }catch(error){if(!lifetime.aborted)warn(error);}
    finally{saving=false;box.inert=active;}
  }
  const copy=text=>{if(!active)reuse(text);};
  function message(text,update=false){
    const empty=!text.trim();
    const use=button(empty?ui('图片消息','Image message'):text,()=>copy(text),update?'chatUpdate':'');
    use.disabled=empty;
    use.title=empty?ui('图片未保存到聊天记录','Images are not saved in chat history'):
      update?ui('复用这条补充','Reuse this update'):ui('点击复用文字要求','Reuse text');
    return use;
  }
  const updateButton=text=>message(text,true);
  function messageRow(t,exchanges=[]){
    const row=el('article'),stamp=new Date(t.at).toLocaleString();
    const {original,updates,inline}=requestParts(t,exchanges);
    const details=[stamp,t.model,t.thinking&&strength(t.thinking),t.retried&&ui('已自动重试','Retried'),
      !t.activity?.length&&t.durationMs!=null&&elapsed(t.durationMs)];
    row.append(el('small','',details.filter(Boolean).join(' · ')),message(original));
    if(!inline)for(const text of updates)row.append(updateButton(text));
    row.append(response(t,exchanges,showReplyImages,inline?updateButton:undefined));
    let actions=row;
    if(updates.length){
      actions=el('div','chatTurnActions');
      actions.append(button(ui('复用本轮全部文字','Reuse full request'),()=>copy(t.prompt),'chatReuseAll'));
      row.append(actions);
    }
    if(t.temporary){
      row.dataset.temporary='';
      row.append(unsavedNotice(t));
    }else if(t.at!=null&&!t.running)actions.append(button(ui('从这里分支','Branch here'),()=>{
      if(!active)return sidebar.fork(list(),[...rows.children].filter(n=>!n.hasAttribute('data-temporary')).indexOf(row));
    },'chatFork'));
    return row;
  }
  // Keep the DOM, selection and nested disclosure state of unchanged turns.
  // Timestamps alone are not unique, particularly for imported histories.
  let rendered=new Map();
  function display(){
    const follow=following();
    const latest=turns.findLast(t=>!t.archived);
    picker.value=store.id??=latest?group(latest):crypto.randomUUID();
    const messages=list(),saved=messages.length;
    for(const t of temporary)messages.splice(t.position,0,t);
    const first=messages[0];
    picker.textContent=picker.title=first?.sessionTitle||(first?chatTitle(first.prompt)||ui('图片消息','Image message'):ui('新会话','New chat'));
    const grip=footer.closest('#aiSheet')?.querySelector('header strong');
    if(grip)grip.textContent=picker.title;
    sidebar.update();
    // Older services provide no turn reference. Only match new rows, and
    // distinguish separate entries even if their timestamps are identical.
    if(!active&&pendingExchanges.length){
      for(const record of pendingExchanges.splice(0)){
        const index=messages.findIndex((t,i)=>i>=priorRows&&!t.running&&t.at>=record.shown);
        if(index<0)continue;
        const key=exchangeKey(messages[index],index);
        if(!exchangeHistory.has(key))exchangeHistory.set(key,[]);
        exchangeHistory.get(key).push(record);
      }
      designs.replaceChildren();
    }
    if(Boolean(messages.length)!==Boolean(rendered.size))onHistory?.();
    history.hidden=!messages.length;manage.disabled=active;
    manage.title=manage.ariaLabel=saved?ui('管理会话','Manage chat'):ui('查找和管理历史会话','Find and manage chats');
    history.ariaLabel=ui('会话消息','Messages');
    const previous=rendered,ordered=[];
    rendered=new Map();
    for(const [index,t] of messages.entries()){
      const exchanges=exchangeHistory.get(exchangeKey(t,index));
      const {sessionTitle,pinned,archived,...message}=t;
      const key=JSON.stringify([message,exchanges?.length]);
      const row=previous.get(key)?.shift()??messageRow(t,exchanges);
      if(!rendered.has(key))rendered.set(key,[]);
      rendered.get(key).push(row);
      ordered.push(row);
    }
    for(const stale of previous.values())for(const row of stale)row.remove();
    let cursor=rows.firstElementChild;
    for(const row of ordered){
      if(row===cursor)cursor=cursor.nextElementSibling;
      else if(row.parentNode===rows&&rows.moveBefore)rows.moveBefore(row,cursor);
      else rows.insertBefore(row,cursor);
    }
    if(follow&&!active&&messages.length)body.scrollTop=body.scrollHeight;
  }
  function choose(key,newChat=false){
    if(!key||saving)return;
    store.id??=crypto.randomUUID();
    menu('');
    switchChat(key,newChat);
  }
  function resetFolder(rows){
    for(const c of rows)if(c.session!==store.id)forget(c.session);
    if(!rows.some(c=>c.session===store.id))return false;
    change();store.unsent='';store.deleted=true;
    turns=[];switchChat(crypto.randomUUID());
    return true;
  }
  // The chat index and the transcript are independent reads. The index
  // may already be current when the transcript temporarily fails.
  let retryAt=0,retryDelay=1000;
  const sidebar=chatSidebar({resetFolder,shell:footer.parentElement,lifetime,id,store,drafts,choose,remove:key=>update('deleteSession',undefined,undefined,key),forget,locked:()=>active||saving,busy:()=>saving,
    sync:changed=>{
      if(!active&&!saving&&(changed||retryAt&&performance.now()>=retryAt))void reload();
    },preferences:()=>({model:model.value,thinking:thinking.value}),
    format:t=>response({...t,images:undefined})});
  bar.prepend(sidebar.toggle);
  sidebar.place(fresh);
  async function reload(){
    const token=++seq;
    retryAt=0;
    try{
      const data=await api({action:'history',id,session:store.id});
      if(lifetime.aborted||seq!==token)return;
      store.hasAgentDraft=!!data.hasAgentDraft;
      const rows=data.turns.filter(t=>t.composition===id&&typeof t.prompt==='string');
      historyWarning.hidden=!data.historyUnavailable;
      turns=data.historyUnavailable?[...turns.filter(t=>!t.running),...rows.filter(t=>t.running)]:rows;
    }catch{
      if(lifetime.aborted||seq!==token)return;
      historyWarning.hidden=false;
    }
    if(historyWarning.hidden)retryDelay=1000;
    else{
      retryAt=performance.now()+retryDelay;
      retryDelay=Math.min(retryDelay*2,30000);
    }
    display();
  }
  if(store.id)picker.value=store.id;
  const loaded=reload();
  const live=el('div','aiActivity'),status=el('summary'),meta=el('small');
  const trace=el('details','aiTrace'),events=el('div');
  const streaming=el('div','aiComment agentStreaming');
  trace.append(status,events,streaming,meta);trace.hidden=true;
  live.hidden=true;status.setAttribute('role','status');
  const sent=el('div','aiSent');
  live.append(sent);footer.prepend(live);
  // No receipt means the native client may already have acted. Keep the
  // original separate from the next turn, even if the composer is empty.
  const recovery=el('div','aiReturned'),returned=store.returnedUpdates??=[];
  function showUpdate(item){
    const reason=item.unsent?ui('任务已结束，补充未发送。','Task ended. Update not sent. '):
      ui('收件未确认，请核对会话。','No receipt. Check the native chat first. ');
    const {note,status}=localTextNotice(reason+ui('刷新后此处清空。','This copy clears on reload.'),
      item.text,ui('复制','Copy'),ui('补充原文','Original update'),true);
    function remove(){
      const index=returned.indexOf(item);
      if(index<0)return;
      returned.splice(index,1);
      note.remove();sidebar.render();onHistory?.();prompt.focus();
    }
    status.before(button(ui('放回输入框','Move to input'),()=>{
      if(restoreUpdate(item.text))remove();
      else status.textContent=ui('请先处理输入框里的草稿或附件。','Finish your current draft or remove its attachments first.');
    },'restoreUpdate'),button(ui('移除','Dismiss'),()=>{
      if(window.confirm(ui('从本窗口移除这条补充？','Discard this local copy?')))remove();
    },'dismissUpdate'));
    recovery.append(note);
  }
  returned.forEach(showUpdate);
  function recover(text,unsent=false){
    const follow=following(),item={text,unsent};
    returned.push(item);showUpdate(item);sidebar.render();onActivity?.();
    if(follow)body.scrollTop=body.scrollHeight;
  }
  async function steer(text){
    if(!active||lifetime.aborted||!text.trim())return;
    if(!canSteer()){warn(ui('当前无法立即补充，请排队发送。','Queue this message instead.'));return;}
    const token=task,origin=round;
    task=null;
    if(prompt.value===text){prompt.value='';prompt.dispatchEvent(new Event('input'));}
    prompt.focus();warn('');
    sent.textContent=ui('等待客户端确认 · ','Awaiting client acknowledgement · ')+text;
    syncSteer?.();
    sending=api({action:'steer',id,session:store.id,task:token,message:text},lifetime).then(response=>{
      if(lifetime.aborted)return;
      if(!response?.accepted)recover(text,response?.settled===true);
      else if(active&&origin===round)userMessage(text);
    },error=>{
      if(lifetime.aborted)return;
      recover(text);
      if(origin===round)warn(error);
    }).finally(()=>{sending=null;sent.textContent='';syncSteer?.();});
    return sending;
  }
  let task,sending,mode='turn',round=0;
  function canSteer(){return !!(active&&task&&!waiting&&!sending);}
  // Never turn a late update into a second model call without user intent.
  async function follow(result){
    task=null;
    if(sending)await sending;
    return result;
  }
  let timer,start,actual,phase,attempt,waiting,reasoning;
  const tick=()=>{
    syncSteer?.();
    const state=waiting?ui('等待你的回复','Waiting for your reply'):reasoning?ui('正在思考','Thinking'):ui('进行中','Working');
    status.textContent=state+' · '+elapsed(Date.now()-start);
    const last=events.lastElementChild;
    const shown=last?.matches('.agentTools')?last.firstChild.textContent.includes(phase):last?.textContent===phase;
    meta.textContent=[actual,attempt,waiting||shown?'':phase].filter(Boolean).join(' · ');
  };
  function report(e){
    if(lifetime.aborted)return;
    if(e.phase==='interactive'){task=e.task;mode=e.mode??'turn';syncSteer?.();return;}
    if(['validate','shot','render','redirecting','retry'].includes(e.phase))task=null;
    if(e.model)actual=e.model+' · '+strength(e.thinking);
    if(e.attempt>1)attempt=ui('第 '+e.attempt+' 次尝试','Attempt '+e.attempt);
    if(e.phase==='nativeUsage')return;
    const label=eventLabel(e);
    if(!label)return;
    reasoning=e.phase==='reasoning';
    if(label!==phase||['tool','toolFinished','nativeToolEnd'].includes(e.phase)){
      const follow=following();
      streaming.textContent=e.phase==='receiving'?e.preview||'':'';
      appendEvent(events,e);
      if(!waiting&&follow&&trace.open)(streaming.textContent?streaming:events.lastElementChild)?.scrollIntoView({block:'nearest'});
    }
    phase=streaming.textContent?'':label;
    tick();
  }
  let placeholder;
  function begin(text,entry){
    round++;
    turnRef=undefined;
    priorRows=list().filter(t=>!t.running).length+temporary.length;
    waiting=null;reasoning=false;
    events.replaceChildren();streaming.textContent='';phase='';trace.hidden=false;trace.open=true;
    const run=footer.querySelector('#aiRequest');
    run.textContent='■';run.title=run.ariaLabel=ui('停止','Stop');
    // Keep an immutable submitted brief and reserve the normal composer for the next turn.
    entry.handled=true;placeholder=prompt.placeholder;
    const count=(entry.chatImages?.length??0)+(entry.attachment?1:0);
    current.textContent=[entry.text,count&&ui(count+' 张附图',count+' attached image(s)')].filter(Boolean).join('\n')||text;
    current.hidden=false;
    prompt.disabled=false;
    prompt.placeholder=ui('输入下一条消息，回车排队…','Enter to queue a follow-up…');
    if(!entry.preserve)clearDraft();
    current.scrollIntoView({block:'nearest'});
    active=true;manage.disabled=true;level.inert=true;live.hidden=false;
    menu('');task=null;mode='turn';sent.textContent='';start=entry.started??Date.now();actual=model.title;attempt='';
    report({phase:entry.started?ui('正在恢复任务进度','Restoring task progress'):text});timer=setInterval(tick,1000);
  }
  function end(completed=false){
    prompt.placeholder=placeholder;
    const run=footer.querySelector('#aiRequest');
    run.textContent='↑';run.title=run.ariaLabel=ui('发送','Send');
    current.hidden=true;
    if(trace.parentNode===designs){
      pendingExchanges.at(-1).after=snapshotActivity(events);
      current.after(trace);
    }
    // Save cards only in the originating chat's memory, before attempting
    // to reload history. A delayed read must not move them to the next turn.
    if(turnRef&&pendingExchanges.length){
      exchangeHistory.set(turnRef,pendingExchanges.splice(0));
      designs.replaceChildren();
    }
    trace.open=false;trace.hidden=true;
    task=null;
    clearInterval(timer);active=false;fresh.disabled=false;box.inert=false;level.inert=false;live.hidden=true;
    if(!lifetime.aborted){
      const key=store.id;
      sidebar.update(key);
      void reload().then(()=>{
        if(lifetime.aborted||active||key!==store.id)return;
        onFinish(completed);
      });
    }
  }
  lifetime.addEventListener('abort',()=>clearInterval(timer));
  return {box,history,current,trace,designs,recovery,questions,level,report,loaded,begin,end,follow,following,steer,canSteer,steerMode:()=>task&&mode,pause:sidebar.pause,resume(){sidebar.resume();sidebar.update();void reload();},busy:()=>saving,
    keepUnsaved,recorded:()=>!!(temporary.length||returned.length||list().length),awaitingReceipt:()=>!!sending,waiting:()=>!!waiting,revealQuestion,updateList:sidebar.render,
    hasVideo:()=>list().some(t=>['generate','plan'].includes(t.action)&&!t.status),
    session:()=>store.id,params:()=>({session:store.id,thinking:thinking.value||undefined,
      includeReplyImages:true,language:document.documentElement.lang})};
}
