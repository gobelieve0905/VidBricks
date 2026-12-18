import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field} from './forms.mjs';

const levels=[['off','关闭'],['minimal','最低'],['low','低'],['medium','中'],['high','高'],['xhigh','超高'],['max','最高']];
const strength=value=>ui(levels.find(([v])=>v===value)?.[1]??'默认',value||'Default');
const title=t=>t.status==='failed'?ui('失败','Failed'):t.status==='paused'?ui('已停止','Stopped'):
  t.action==='plan'?ui('分镜','Plan'):t.action==='generate'?ui('成片预览','Video preview'):ui('修改建议','Proposal');
const summary=t=>Array.isArray(t.result)?t.result.join(' · '):String(t.result??'');
const group=t=>t.session??'legacy';

export function aiConversation({api,id,store,model,prompt,footer,lifetime,warn,change,reuse}){
  const drafts=store.drafts??=new Map();
  const box=el('div','aiSessions'),bar=el('div','aiSessionBar'),picker=dropdown([]);
  picker.disabled=true;picker.id='aiSession';picker.setAttribute('aria-label',ui('历史会话','Chat history'));
  const fresh=button(ui('新会话','New chat'),()=>choose(crypto.randomUUID()));
  fresh.id='aiNewChat';bar.append(picker,fresh);
  const tools=el('div','aiSessionTools');
  const manage=button('···',()=>menu(tools.hidden?'options':''));
  manage.id='aiManage';manage.disabled=true;
  manage.title=ui('管理会话','Manage chat');manage.setAttribute('aria-label',manage.title);
  bar.append(manage);
  const current=el('div','aiPending');current.hidden=true;
  const history=el('details','aiLog'),heading=el('summary'),rows=el('div');
  history.append(heading,rows);box.append(bar,tools,history);
  const thinking=dropdown([['',ui('跟随模型','Model default')],...levels.map(([v])=>[v,strength(v)])]);
  thinking.id='aiThinking';thinking.value=store.thinking||'';
  thinking.onchange=()=>{store.thinking=thinking.value;};
  const info=el('small','aiModelInfo');
  function syncModel(){
    const data=model.models;
    const current=model.value?data?.models.find(m=>m.provider+'/'+m.id===model.value):data?.selected;
    thinking.disabled=current?.reasoning===false;
    thinking.value=thinking.disabled?'':store.thinking||'';
    const name=model.value||(current?current.provider+'/'+current.id:'');
    info.textContent=name+(thinking.disabled?ui(' · 无推理选项',' · No reasoning control'):
      !model.value&&data?.thinking?ui(' · 默认强度 ',' · Default effort ')+strength(data.thinking):'');
    info.hidden=!info.textContent;model.title=name;
  }
  model.addEventListener('modelsready',syncModel);model.addEventListener('change',syncModel);syncModel();
  const level=field('thinking',ui('推理强度','Reasoning effort'),thinking);
  let turns=[],seq=0,active=false;
  const list=()=>turns.filter(t=>group(t)===store.id);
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
      rename.id='aiRename';remove.id='aiDelete';row.append(rename,remove,cancel);
    }else if(view==='name'){
      const field=el('input'),save=button(ui('保存','Save'),()=>update('renameSession',field.value));
      field.maxLength=80;field.id='aiChatTitle';field.setAttribute('aria-label',ui('会话标题','Chat title'));
      field.value=list()[0]?.sessionTitle||picker.title.slice(0,80);
      field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();save.click();}};
      row.append(field,save,cancel);
    }else{
      tools.append(el('p','',ui('永久删除此会话的消息和生成进度？工程、素材和恢复快照会保留。','Permanently delete this chat and its generation progress? Project files, media and snapshots will remain.')));
      const remove=button(ui('确认删除','Delete permanently'),()=>update('deleteSession'),'danger');
      remove.id='aiConfirmDelete';row.append(remove,cancel);
    }
    tools.append(row);
    const input=row.querySelector('input');
    if(input){input.focus();input.select();}else if(view==='delete')cancel.focus();
  }
  tools.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();menu('');manage.focus();}};
  menu('');
  async function update(action,title){
    if(saving||active)return;
    const session=store.id;
    saving=true;box.inert=true;warn('');
    try{
      await api({action,id,session,title},lifetime);
      if(lifetime.aborted)return;
      menu('');
      if(action==='deleteSession'){
        change();drafts.delete(session);store.unsent='';
        turns=turns.filter(t=>group(t)!==session);
        store.id=turns.length?group(turns.at(-1)):crypto.randomUUID();
        store.baseline=context();display();
        reuse(drafts.get(store.id)||'',true);
      }
      await reload();
    }catch(error){if(!lifetime.aborted)warn(error);}
    finally{saving=false;box.inert=active;}
  }
  function display(){
    const sessions=new Map();
    for(const t of turns){
      const key=group(t),first=sessions.get(key);
      sessions.delete(key);sessions.set(key,first&&!first.status?first:t);
    }
    const selected=store.id??=group(turns.at(-1)??{});
    if(!sessions.has(selected))sessions.set(selected,null);
    picker.disabled=false;picker.replaceChildren();
    for(const [key,t] of [...sessions].reverse()){
      const name=t?.sessionTitle||(t?new Date(t.at).toLocaleString(undefined,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' · '+t.prompt.slice(0,38):ui('当前会话','Current chat'));
      const option=new Option(name,key);option.title=t?.sessionTitle||t?.prompt||name;picker.add(option);
    }
    picker.value=selected;picker.title=picker.selectedOptions[0]?.title||'';
    const messages=list();
    if(history.hidden||!heading.textContent)history.open=true;
    history.hidden=manage.disabled=!messages.length;
    heading.textContent=ui('会话记录','Messages')+' · '+messages.length+(messages.length?' · '+title(messages.at(-1)):'');
    rows.replaceChildren();
    for(const t of messages){
      const row=el('article'),stamp=new Date(t.at).toLocaleString();
      const use=button(t.prompt,()=>{if(!active)reuse(t.prompt);});
      use.title=ui('点击复用要求','Reuse brief');
      const details=[stamp,t.model,t.thinking&&strength(t.thinking),t.retried&&ui('已自动重试','Retried'),
        t.characters&&t.characters+ui(' 字符',' characters'),t.durationMs!=null&&(t.durationMs/1000).toFixed(1)+'s'];
      row.append(el('small','',details.filter(Boolean).join(' · ')),use,
        el('div',t.status==='failed'?'failed':'',[title(t),summary(t)].filter(Boolean).join(' · ')));
      rows.append(row);
    }
    if(history.open&&messages.length&&!active&&messages.length>1&&rows.closest('.dialogBody')?.scrollTop===0)
      rows.lastElementChild.scrollIntoView({block:'nearest'});
  }
  function choose(key){
    if(!key||saving||active||!change()){picker.value=store.id;return;}
    menu('');store.unsent='';
    if(prompt.value)drafts.set(store.id,prompt.value);else drafts.delete(store.id);
    store.id=key;display();store.baseline=context();history.open=!!list().length;
    rows.scrollTop=rows.scrollHeight;
    reuse(drafts.get(key)||'',true);
  }
  picker.onchange=()=>choose(picker.value);
  async function reload(){
    const token=++seq;
    try{
      const data=await api({action:'history'});
      if(lifetime.aborted||seq!==token)return;
      turns=data.turns.filter(t=>t.composition===id&&typeof t.prompt==='string');
    }catch(error){warn(error);}
    if(!lifetime.aborted&&seq===token)display();
  }
  const context=()=>list().filter(t=>!t.status).slice(-8).map(t=>({prompt:t.prompt.slice(0,2000),result:summary(t).slice(0,1800),status:'preview'}));
  const loaded=reload().then(()=>{store.baseline??=context();});
  const live=el('div','aiActivity'),status=el('div'),meta=el('small'),note=el('input');
  live.hidden=true;status.setAttribute('role','status');
  note.placeholder=ui('补充本轮要求…','Add instructions…');
  note.maxLength=2000;
  const sent=el('div','aiSent');
  const edit=button(ui('发送','Send'),()=>{
    const text=note.value.trim();
    if(!active||!text)return;
    if(queued.join('\n').length+text.length>2000){warn(ui('补充消息最多 2000 字','Up to 2,000 characters'));return;}
    queued.push(text);note.value='';note.focus();warn('');
    sent.textContent=ui('待处理 · ','Pending · ')+queued.join(' · ');
    flush();
  });
  edit.id='aiSend';
  note.setAttribute('aria-label',ui('发送补充消息','Send an update'));
  note.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();edit.click();}};
  const line=el('div','aiSessionBar');line.append(note,edit);
  live.append(status,meta,sent,line);footer.prepend(live);
  let task,sending,queued=[];
  function flush(){
    if(!task||!queued.length||sending||!active)return;
    const message=queued.join('\n'),token=task;
    queued=[];task=null;
    sent.textContent=ui('正在发送 · ','Sending · ')+message;
    sending=api({action:'steer',id,session:store.id,task:token,message},lifetime).then(response=>{
      if(response.settled){
        queued.unshift(message);sent.textContent=ui('等待预览 · ','Awaiting preview · ')+message;return;
      }
      if(!queued.length)sent.textContent=ui('已发送 · ','Sent · ')+message;
    }).catch(error=>{
      if(lifetime.aborted)return;
      note.value=message;sent.textContent=ui('消息未发送，请重试','Message not sent. Try again.');warn(error);
    }).finally(()=>{sending=null;flush();});
  }
  // Once the model has settled, a local preview can still be rendering.
  // Apply late messages as refinements of that preview, never re-plan the video.
  async function follow(result,params,signal){
    task=null;
    while(result.next&&!signal.aborted){
      if(sending)await sending;
      if(!queued.length)break;
      const message=queued.join('\n');queued=[];
      sent.textContent=ui('正在调整预览 · ','Refining preview · ')+message;
      const history=[...(params.conversation||[]),{prompt:result.updatedBrief||params.prompt,result:'preview',status:'preview'}];
      let next;
      try{
        next=await api({action:'refine',model:model.value,id,session:store.id,thinking:thinking.value||undefined,
          doc:result.next,frame:params.frame??0,scope:params.scope??{kind:'all'},conversation:history.slice(-8),prompt:message},signal,report);
        if(!next.next)throw Error(next.conflicts?.join(' / ')||next.outside?.join(' / ')||'');
      }catch(error){
        signal.throwIfAborted();
        return {...result,updateError:ui('补充要求未应用，已保留预览。','Update not applied. Preview retained. ')+error.message};
      }
      result={...result,...next,changes:[...(result.changes??[]),...(next.changes??[])],
        updatedBrief:[result.updatedBrief||params.prompt,next.updatedBrief||message].join('\n')};
      task=null;
    }
    return result;
  }
  let timer,start,actual,phase,attempt;
  const tick=()=>{meta.textContent=[actual,attempt,Math.floor((Date.now()-start)/1000)+'s'].filter(Boolean).join(' · ');};
  function report(e){
    if(lifetime.aborted)return;
    if(e.phase==='interactive'){task=e.task;flush();return;}
    if(['validate','shot','render','redirecting','retry'].includes(e.phase))task=null;
    if(e.model)actual=e.model+' · '+strength(e.thinking);
    if(e.attempt>1)attempt=ui('第 '+e.attempt+' 次尝试','Attempt '+e.attempt);
    const text={
      preparing:ui('正在连接模型','Connecting'),request:ui('模型已就绪，等待输出','Model ready, awaiting output'),
      redirecting:ui('正在切换到新要求','Switching direction'),redirected:ui('正在按新要求生成','Applying your update'),
      tool:({read:ui('正在阅读工程源码','Reading source'),write:ui('正在编写组件和场景','Writing components and scenes'),
        edit:ui('正在修改源码','Editing source'),ls:ui('正在查看工程目录','Listing files'),find:ui('正在定位文件','Finding files'),grep:ui('正在搜索源码','Searching source'),
        video_assets:ui('正在分析素材','Inspecting media'),video_guide:ui('正在查阅制作规范','Reading production guide'),
        video_read:ui('正在读取工程','Reading project'),video_list:ui('正在查看工程文件','Listing files'),
        video_write:ui('正在编排图层与动作','Building layers and motion'),video_check:ui('正在检查画面与可编辑性','Checking frames and editability')})[e.tool],
      compare:ui('正在对照参考画面验收','Comparing with reference images'),
      inspect:ui('正在抽帧验收并模拟编辑','Inspecting rendered frames and testing edits'),
      receiving:ui('正在接收方案','Receiving proposal'),validate:ui('正在校验方案','Validating'),
      retry:ui('校验未通过，正在自动修正','Validation failed, retrying'),invalid:e.reason,
      shot:ui('正在合成镜头 ','Building shot ')+e.index+' / '+e.total,render:ui('正在渲染预览','Rendering preview')
    };
    phase=text[e.phase]||e.phase;
    status.textContent=phase+(e.characters?' · '+e.characters+ui(' 字符',' characters'):'');
    tick();
  }
  function begin(text){
    current.textContent=prompt.value.trim()||text;current.hidden=false;
    current.scrollIntoView({block:'nearest'});
    active=true;box.inert=true;level.inert=true;live.hidden=false;
    menu('');task=null;queued=[];sent.textContent='';note.value=store.unsent||'';store.unsent='';start=Date.now();actual=model.title;attempt='';
    report({phase:text});timer=setInterval(tick,1000);
  }
  function end(generated=false){
    current.hidden=true;
    store.unsent=[...queued,note.value].filter(Boolean).join('\n');task=null;
    clearInterval(timer);active=false;box.inert=false;level.inert=false;live.hidden=true;
    if(!lifetime.aborted){
      const key=store.id;
      void reload().then(()=>{if(generated&&key===store.id)store.baseline=context();});
    }
  }
  lifetime.addEventListener('abort',()=>clearInterval(timer));
  return {box,history,current,level,info,report,loaded,begin,end,follow,busy:()=>saving,
    hasVideo:()=>list().some(t=>['generate','plan'].includes(t.action)&&!t.status),
    session:()=>store.id,params:()=>({session:store.id,thinking:thinking.value||undefined}),
    context:local=>local?[...store.baseline,...local].slice(-8):context()};
}
