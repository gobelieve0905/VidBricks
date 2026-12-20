import {ui} from '../../../src/language.mjs';
import {el,button} from './forms.mjs';
import {icon} from './icons.mjs';

export function chatSidebar({shell,lifetime,id,store,nativeDrafts,drafts,choose,remove,resetFolder,forget,locked,busy,format,preferences,sync}){
  const nav=el('nav','chatNav'),tree=el('div','chatTree'),search=el('input');
  const reader=el('section','chatReader'),body=el('div','aiLog'),caption=el('strong');
  const toggle=button('',()=>show(nav.hidden),'chatToggle');
  toggle.innerHTML=icon('folder',16);
  toggle.title=nav.ariaLabel=ui('会话列表','Chats');
  toggle.ariaLabel=toggle.title;
  search.type='search';search.placeholder=ui('搜索工程或会话','Search projects or chats');
  search.ariaLabel=search.placeholder;
  const head=el('div','chatNavHead');
  const collapse=button('‹',()=>show(false));
  collapse.ariaLabel=ui('收起会话列表','Hide chats');
  head.append(el('strong','',nav.ariaLabel),collapse);
  nav.append(head,search,tree);
  const back=button(ui('← 返回当前会话','← Back to chat'),()=>read(null));
  const jump=el('a','chatJump',ui('前往所属工程继续 ↗','Continue in project ↗'));
  jump.target='_blank';jump.rel='noopener noreferrer';
  const controls=el('div','chatActions'),compose=el('div','piCompose'),input=el('textarea');
  const notice=el('small','chatNotice'),draftsByThread=nativeDrafts??new Map(),sending=new Set();
  const open=button(ui('打开原工程继续','Open project'),()=>operate(remote,'open'));
  const send=button(ui('发送','Send'),()=>operate(remote,'send',input.value));
  input.placeholder=ui('继续 Pi 会话，回车发送','Continue in Pi');
  input.rows=3;input.maxLength=8000;
  input.oninput=()=>draftsByThread.set(remote.session,input.value);
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send.click();}
  };
  compose.append(el('small','',ui('仅在原 Pi 会话中对话，不读取当前工程或执行工具','Pi chat only · no tools or current project')),input,send);
  reader.append(back,caption,jump,open,controls,body,notice,compose);reader.hidden=true;
  shell.append(nav,reader);
  const folded=new Set(),archives=new Set(),blocked=new Set();
  const seen=(g,c)=>'vidbricks.seen.'+[g.project,c.composition,c.session].join('.');
  let groups=[],remote,stamp='',pending=false,again=false,revision=0;
  const compact=()=>shell.clientWidth<510;
  let fresh;
  function show(on){
    nav.hidden=!on;toggle.ariaExpanded=String(on);

    if(fresh){
      if(on)head.after(fresh);
      else toggle.after(fresh);
    }
    shell.classList.toggle('withChats',on);
    if(!compact())store.collapsed=!on;
    if(on)void refresh();
  }
  function read(selection){
    if(!selection&&!remote)return;
    remote=selection;reader.hidden=!remote;
    fresh.hidden=!!remote;
    toggle.parentElement.querySelector('#aiManage').hidden=!!remote;
    if(remote){
      for(const child of shell.children)if(child!==nav&&child!==reader&&!child.inert){
        child.inert=true;blocked.add(child);
      }
    }else{
      for(const child of blocked)child.inert=false;
      blocked.clear();
    }
    if(remote){
      caption.textContent=selection.name+' · '+selection.title;
      notice.textContent='';
      compose.hidden=!selection.native;
      input.value=draftsByThread.get(selection.session)??'';
      open.hidden=!!selection.port||!!selection.native;
      actions(selection);
      jump.hidden=!selection.port;
      if(selection.port)jump.href='http://127.0.0.1:'+selection.port+'/?'+new URLSearchParams({composition:selection.composition,chat:selection.session});
      body.replaceChildren();if(compact())show(false);
      void messages(remote);
    }else if(compact())show(true);
    render();
  }
  function actions(t){
    const locked=t.running||sending.has(t.session);
    controls.replaceChildren();
    send.disabled=input.disabled=locked;
    if(locked){controls.textContent=ui('生成中…','Working…');return;}
    if(t.canBind)controls.append(button(ui('在当前合成继续','Continue in this composition'),()=>operate(t,'bind',id)));
    if(t.native)controls.append(button(ui('压缩上下文','Compact'),()=>{
      if(window.confirm(ui('Pi 将调用模型生成摘要并消耗额度，保留原消息。继续吗？','Use model credits to compact this session?')))void operate(t,'compact');
    }));
    controls.append(button(ui('重命名','Rename'),()=>{
      const name=window.prompt(ui('会话名称','Name'),t.title);
      if(name?.trim())void operate(t,'renameSession',name.trim());
    }),button(t.pinned?ui('取消置顶','Unpin'):ui('置顶','Pin'),()=>operate(t,'pinSession',!t.pinned)),
    button(t.archived?ui('取消归档','Unarchive'):ui('归档','Archive'),()=>operate(t,'archiveSession',!t.archived)),
    button(ui('删除会话','Delete chat'),()=>confirmDelete(t),'danger'));
  }
  function confirmDelete(t,local=false){
    const reason=t.draft?ui('丢弃未发送的草稿？','Discard unsent draft?'):t.native?
      ui('Pi 原会话将移入本地回收文件，两端列表均会移除。','Move the original Pi session to a recovery file and remove it from both lists?'):
      ui('消息、生成进度和关联的 Pi 会话将移入本地回收文件。工程、素材和快照保留。','Move messages, progress and linked Pi session to recovery files? Project files, media and snapshots remain.');
    if(!window.confirm(ui('删除「','Delete “')+t.title+ui('」？','”?')+'\n'+reason))return;
    if(t.draft){forget(t.session);render();return;}
    if(local){remove(t.session);return;}
    void operate(remote&&remote.project===t.project&&remote.session===t.session&&remote.composition===t.composition?remote:t,'deleteSession');
  }
  async function operate(t,action,value){
    if(!t||sending.has(t.session)||action==='send'&&!value.trim())return;
    const pending=action==='open'?window.open('about:blank','_blank'):null;
    if(action==='send'||action==='compact'){sending.add(t.session);actions(t);}
    try{
      const result=await query(t,{action,value,...(['send','compact'].includes(action)?preferences():{})});
      if(action==='open'){
        if(pending)pending.location.replace(result.url);
        else location.assign(result.url);
        return;
      }
      if(action==='send'||action==='deleteSession')draftsByThread.delete(t.session);
      sending.delete(t.session);
      stamp='';revision++;
      await refresh();
      if(action==='bind'){read(null);choose(result.session);return;}
      if(action==='fork'){
        groups=(await query()).groups;
        render();
        if(!t.native&&t.composition===id&&groups.find(g=>g.project===t.project)?.current){read(null);choose(result.session);return;}
        const next=groups.find(g=>g.project===t.project)?.chats.find(c=>c.session===result.session);
        if(next)read({...t,...next});
      }else if(remote===t){
        if(action==='deleteSession')read(null);
        else{
          if(action==='send')input.value='';
          Object.assign(t,groups.find(g=>g.project===t.project)?.chats.find(c=>c.session===t.session&&c.composition===t.composition));
          read(t);
          if(action==='compact')notice.textContent=ui('上下文已压缩，原消息保留','Context compacted');
        }
      }
    }catch(e){pending?.close();if(remote===t)notice.textContent=e.message;else window.alert(e.message);}
    finally{sending.delete(t.session);if(remote===t)actions(t);}
  }
  async function query(selection,extra={}){
    const response=await fetch('/chats',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({selection:selection&&{project:selection.project,composition:selection.composition,session:selection.session,native:selection.native},...extra}),signal:lifetime});
    if(!response.ok)throw Error((await response.text()).slice(0,300));
    return response.json();
  }
  async function messages(target,skip=0){
    try{
      const data=await query(target,{skip});
      if(target!==remote)return;
      const rows=el('div');
      if(data.more)rows.append(button(ui('加载更早消息','Earlier messages'),()=>messages(target,skip+data.messages.length)));

      for(const t of data.messages){
        const item=el('article');
        item.append(el('p','chatQuestion',t.prompt),format(t),el('small','',[t.model,new Date(t.at).toLocaleString()].filter(Boolean).join(' · ')));
        if(!t.running&&(target.native?t.entry:t.at))item.append(button(ui('从这里分支','Branch here'),()=>operate(target,'fork',target.native?t.entry:t.at),'chatFork'));
        rows.append(item);
      }
      if(!rows.childElementCount)rows.textContent=ui('会话已删除或工程已关闭','Chat deleted or project closed');
      if(skip){body.firstElementChild?.querySelector('button:not(.chatFork)')?.remove();body.firstElementChild?.prepend(...rows.children);}
      else {body.replaceChildren(rows);body.scrollTop=body.scrollHeight;}
    }catch{if(target===remote)body.textContent=ui('无法读取会话','Unable to read chat');}
  }
  async function manageFolder(g,list){
    if((g.current&&locked())||list.some(c=>c.running||sending.has(c.session))){
      window.alert(ui('请等待文件夹内的任务结束','Wait for running tasks to finish'));return;
    }
    const count=list.length,archived=list.filter(c=>c.archived).length;
    const question=g.open?ui(
      `清空「${g.name}」的全部 ${count} 条会话历史（含 ${archived} 条归档）？文件夹和工作区保留。\n所有合成的消息、生成进度和关联 Pi 会话将移入回收文件，相关草稿会丢弃。工程和素材不受影响。`,
      `Clear all ${count} chats in “${g.name}” including ${archived} archived? The folder and workspace stay open.\nMessages, progress and linked Pi chats across all compositions move to recovery files. Related drafts are discarded. Project files and media remain.`):ui(
      `删除会话文件夹「${g.name}」及全部 ${count} 条会话（含 ${archived} 条归档）？搜索和折叠不会限制删除范围。
已保存消息、生成进度和关联 Pi 会话将移入回收文件，未发送的会话草稿会丢弃。工程目录和素材保留。`,
      `Delete “${g.name}” and all ${count} chats including ${archived} archived, even if filtered or collapsed?
Saved messages, checkpoints and linked Pi chats move to recovery files. Drafts are discarded. Project folders and media stay intact.`);
    if(!window.confirm(question))return;
    try{
      await query(g,{action:g.open?'clearHistory':'deleteFolder',value:g.version});
      if(lifetime.aborted)return;
      if(g.open){folded.delete(g.project);search.value='';}
      if(remote?.project===g.project)read(null);
      for(const c of list){
        draftsByThread.delete(c.session);
        localStorage.removeItem(seen(g,c));
      }
      stamp='';revision++;
      if(g.current&&resetFolder(list.filter(c=>c.composition===id)))return;
      await refresh();
    }catch(error){window.alert(error.message);}
  }
  function render(){
    const q=search.value.trim().toLowerCase();
    tree.replaceChildren();
    for(const g of groups){
      const list=g.chats.slice();
      if(g.current)for(const draft of drafts())
        if(!list.some(c=>c.session===draft.session&&c.composition===id))list.push(draft);
      const matches=list.filter(c=>[g.name,c.composition,c.title].join(' ').toLowerCase().includes(q));
      if(!matches.length&&q)continue;
      const folder=button('',()=>{
        if(folded.has(g.project))folded.delete(g.project);else folded.add(g.project);
        render();
      },'chatFolder');
      folder.innerHTML=icon('folder',15);
      folder.append(el('span','',g.name),el('small','',g.current?ui('当前','Here'):g.open?ui('已打开','Open'):String(matches.length)));
      folder.title=g.name;folder.ariaExpanded=String(!folded.has(g.project)||!!q);
      const header=el('div','chatLine chatFolderLine');
      header.append(folder);
      if(g.open){
        const clear=button(ui('清空历史','Clear'),()=>manageFolder(g,list),'chatClearHistory');
        clear.disabled=!list.length;
        clear.title=ui('清空会话历史，保留工程文件夹','Clear history and keep the project folder');
        header.append(clear);
      }else{
        const del=button('',()=>manageFolder(g,list),'chatDelete chatFolderDelete');
        del.title=del.ariaLabel=ui('删除会话文件夹','Delete chat folder');
        del.innerHTML=icon('trash',14);
        header.append(del);
      }
      tree.append(header);
      if(!q&&folded.has(g.project))continue;
      if(!matches.length)tree.append(el('small','chatEmpty',ui('暂无会话','No chats yet')));
      const count=matches.filter(c=>c.archived).length;
      const items=matches.filter(c=>!c.archived||q||archives.has(g.project));
      items.sort((a,b)=>Number(!!a.archived)-Number(!!b.archived)||Number(!!b.pinned)-Number(!!a.pinned)||b.at-a.at);
      for(const c of items){
        const local=g.current&&id===c.composition;
        const selected=remote?remote.project===g.project&&remote.session===c.session&&remote.composition===c.composition:local&&store.id===c.session;
        const row=button('',()=>{
          if(local&&!busy()){
            read(null);
            if(store.id!==c.session)choose(c.session);
            if(shell.isConnected&&compact())show(false);
          }else read({...c,native:g.native,name:g.name,project:g.project,port:g.port});
        },'chatRow');
        row.title=c.title+' · '+c.composition;
        row.dataset.session=c.session;row.setAttribute('aria-current',String(selected));
        const key=seen(g,c),last=localStorage.getItem(key);
        if((selected&&!c.running)||last===null)localStorage.setItem(key,String(c.running?0:c.at));
        if(!selected&&!c.running&&last!==null&&Number(last)<c.at)row.classList.add('unread');
        row.append(el('span','',(c.archived?'▤ ':c.pinned?'↑ ':'')+c.title),el('small',c.running?'running':'',c.running?ui('进行中','Live'):c.draft?ui('草稿','Draft'):new Date(c.at).toLocaleDateString(undefined,{month:'numeric',day:'numeric'})));
        const line=el('div','chatLine');
        const more=button('···',()=>{
          if(local&&!busy()){
            read(null);
            if(store.id!==c.session)choose(c.session);
            requestAnimationFrame(()=>document.querySelector('#aiSheet #aiManage')?.click());
          }else read({...c,native:g.native,name:g.name,project:g.project,port:g.port});
        },'chatMore');
        more.title=more.ariaLabel=ui('管理会话','Manage chat');
        line.append(row);if(!c.draft)line.append(more);
        if(!c.running&&!sending.has(c.session)){
          const del=button('',()=>{
            if(local&&locked()){window.alert(ui('请等待当前操作结束','Wait for the current task to finish'));return;}
            confirmDelete({...c,native:g.native,project:g.project},local);
          },'chatDelete');
          del.innerHTML=icon('trash',14);
          del.title=del.ariaLabel=ui('删除会话','Delete chat');
          line.append(del);
        }
        tree.append(line);
      }
      if(count&&!q)tree.append(button((archives.has(g.project)?'⌄ ':'› ')+ui('已归档','Archived')+' · '+count,()=>{
        if(archives.has(g.project))archives.delete(g.project);else archives.add(g.project);
        render();
      },'chatArchives'));
    }
    if(!tree.childElementCount)tree.append(el('small','chatEmpty',ui('无匹配会话','No matches')));
  }
  async function refresh(){
    if(pending){again=true;return;}
    if(!shell.isConnected||document.hidden||(nav.hidden&&!remote))return;
    pending=true;
    const before=revision;
    try{
      const data=await query(),key=JSON.stringify(data.groups);
      if(lifetime.aborted||before!==revision)return;
      if(stamp!==key){
        const current=items=>items.find(g=>g.current)?.chats.find(c=>c.session===store.id&&c.composition===id);
        const changed=stamp&&JSON.stringify(current(groups))!==JSON.stringify(current(data.groups));
        groups=data.groups;stamp=key;render();
        if(changed)sync();
        if(remote){
          const owner=groups.find(g=>g.project===remote.project);
          open.hidden=!!remote.native||!!owner?.port;
          jump.hidden=!owner?.port;
          if(owner?.port)jump.href='http://127.0.0.1:'+owner.port+'/?'+new URLSearchParams({composition:remote.composition,chat:remote.session});
          const updated=owner?.chats.find(c=>c.session===remote.session&&c.composition===remote.composition);
          if(updated){Object.assign(remote,updated);actions(remote);}
          if(!sending.has(remote.session))await messages(remote);
        }
      }
    }catch{stamp='';tree.textContent=ui('无法加载会话，正在重试','Retrying chat list');}
    finally{pending=false;if(again){again=false;void refresh();}}
  }
  document.addEventListener('visibilitychange',refresh,{signal:lifetime});
  search.oninput=render;
  show(!compact()&&!store.collapsed);
  const resize=new ResizeObserver(()=>{if(shell.isConnected&&compact()!==narrow){narrow=compact();show(!narrow&&!store.collapsed);}});
  let narrow=compact();resize.observe(shell);
  let timer=setInterval(refresh,2000);
  function pause(){clearInterval(timer);}
  function resume(){pause();timer=setInterval(refresh,2000);}
  lifetime.addEventListener('abort',()=>{clearInterval(timer);resize.disconnect();shell.classList.remove('withChats');});
  return {toggle,pause,resume,manage(){show(true);search.focus();},async fork(t){
    if(!groups.length)groups=(await query()).groups;
    const g=groups.find(g=>g.current);
    if(g)await operate({session:store.id,composition:id,project:g.project},'fork',t.at);
  },place(node){fresh=node;if(!nav.hidden)head.after(fresh);},update(ended){
    if(ended){
      revision++;
      const chat=groups.find(g=>g.current)?.chats.find(c=>c.session===ended&&c.composition===id);
      if(chat)chat.running=false;
      stamp='';
    }
    render();void refresh();
  }};
}
