import {ui} from '../../../src/language.mjs';
import {el,button} from './forms.mjs';
import {icon} from './icons.mjs';

export function chatSidebar({shell,lifetime,id,store,drafts,choose,remove,resetFolder,forget,locked,busy,format,preferences,sync}){
  const nav=el('nav','chatNav'),tree=el('div','chatTree'),search=el('input');
  const listStatus=el('output','chatListStatus',ui('列表更新失败，重试中','Retrying chat list…'));
  listStatus.hidden=true;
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
  nav.append(head,search,listStatus,tree);
  const back=button(ui('← 返回当前会话','← Back to chat'),()=>read(null));
  const jump=el('a','chatJump',ui('前往所属工程继续 ↗','Continue in project ↗'));
  jump.target='_blank';jump.rel='noopener noreferrer';
  const controls=el('div','chatActions'),notice=el('small','chatNotice'),sending=new Set();
  notice.role='status';
  const open=button(ui('打开原工程继续','Open project'),()=>operate(remote,'open'));
  reader.append(back,caption,jump,open,controls,body,notice);reader.hidden=true;
  shell.append(nav,reader);
  const folded=new Set(),archives=new Set(),blocked=new Set();
  const seen=(g,c)=>'vidbricks.seen.'+[g.project,c.composition,c.session].join('.');
  let groups=[],remote,stamp='',pending=false,again=false,revision=0,requestId=0;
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
    const returning=reader.contains(document.activeElement);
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
      caption.textContent=[selection.name,selection.composition,selection.title].join(' · ');
      notice.textContent='';
      open.hidden=!!selection.port;
      actions(selection);
      jump.hidden=!selection.port;
      if(selection.port)jump.href='http://127.0.0.1:'+selection.port+'/?'+new URLSearchParams({composition:selection.composition,chat:selection.session});
      body.replaceChildren();if(compact())show(false);
      void messages(remote);
    }else if(compact())show(true);
    render();
    if(remote)back.focus({preventScroll:true});
    else if(returning)(tree.querySelector('.chatRow[aria-current=true]')??search).focus();
  }
  function actions(t){
    const locked=t.running||sending.has(t.session);
    controls.replaceChildren();
    if(locked){controls.textContent=ui('生成中…','Working…');return;}
    controls.append(button(ui('重命名','Rename'),()=>{
      const name=window.prompt(ui('会话名称','Name'),t.title);
      if(name?.trim())void operate(t,'renameSession',name.trim());
    }),button(t.pinned?ui('取消置顶','Unpin'):ui('置顶','Pin'),()=>operate(t,'pinSession',!t.pinned)),
    button(t.archived?ui('取消归档','Unarchive'):ui('归档','Archive'),()=>operate(t,'archiveSession',!t.archived)),
    button(ui('删除会话','Delete chat'),()=>confirmDelete(t),'danger'));
  }
  function confirmDelete(t,local=false){
    const reason=t.temporary?ui('丢弃本窗口中未保存的回复和草稿？','Discard the unsaved replies and drafts in this tab?'):
      t.draft?ui('丢弃未发送的草稿？','Discard unsent draft?'):
      ui('本地消息和工作稿将移入回收文件。原生会话、工程和素材保留。','Recycle the local chat and working draft. Native sessions and projects remain intact.');
    if(!window.confirm(ui('删除「','Delete “')+t.title+ui('」？','”?')+'\n'+reason))return;
    if(t.draft){
      if(local&&t.session===store.id){store.deleted=true;choose(crypto.randomUUID(),true);}
      else{forget(t.session);render();}
      return;
    }
    if(local){remove(t.session);return;}
    void operate(remote&&remote.project===t.project&&remote.session===t.session&&remote.composition===t.composition?remote:t,'deleteSession');
  }
  async function operate(t,action,value){
    if(!t||sending.has(t.session))return;
    const pending=action==='open'?window.open('about:blank','_blank'):null;
    sending.add(t.session);actions(t);
    try{
      const result=await query(t,{action,value});
      if(action==='open'){
        if(pending)pending.location.replace(result.url);
        else location.assign(result.url);
        return;
      }
      sending.delete(t.session);
      stamp='';revision++;
      await refresh();
      if(action==='fork'){
        groups=(await query()).groups;
        render();
        if(t.composition===id&&groups.find(g=>g.project===t.project)?.current){read(null);choose(result.session);return;}
        const next=groups.find(g=>g.project===t.project)?.chats.find(c=>c.session===result.session);
        if(next)read({...t,...next});
      }else if(remote===t){
        if(action==='deleteSession')read(null);
        else{
          Object.assign(t,groups.find(g=>g.project===t.project)?.chats.find(c=>c.session===t.session&&c.composition===t.composition));
          read(t);
        }
      }
    }catch(e){pending?.close();if(remote===t)notice.textContent=e.message;else window.alert(e.message);}
    finally{sending.delete(t.session);if(remote===t)actions(t);}
  }
  async function query(selection,extra={}){
    const response=await fetch('/chats',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({selection:selection&&{project:selection.project,composition:selection.composition,session:selection.session},...extra}),signal:lifetime});
    if(!response.ok)throw Error((await response.text()).slice(0,300));
    const data=await response.json();
    for(const group of data.groups??[])for(const chat of group.chats)chat.title||=ui('图片消息','Image message');
    return data;
  }
  function reload(target,reason){
    notice.replaceChildren(button(reason,()=>messages(target),'chatReload'));
  }
  async function messages(target,skip=0,earlier,keyboard=false){
    const token=++requestId;
    if(earlier)earlier.disabled=true;
    try{
      const data=await query(target,{skip,revision:skip?body.firstElementChild.dataset.revision:undefined});
      if(target!==remote||token!==requestId||lifetime.aborted)return;
      if(data.changed){
        reload(target,ui('记录已更新，查看最新消息','Chat updated. Show latest messages'));
        return;
      }
      const rows=el('div');
      rows.dataset.revision=data.revision;
      if(data.more)rows.append(button(ui('加载更早消息','Earlier messages'),
        e=>messages(target,skip+data.messages.length,e.currentTarget,e.detail===0),'chatEarlier'));

      for(const [i,t] of data.messages.entries()){
        const item=el('article');
        item.append(el('p','chatQuestion',t.prompt.trim()?t.prompt:ui('图片消息','Image message')),format(t),el('small','',[t.model,new Date(t.at).toLocaleString()].filter(Boolean).join(' · ')));
        if(!t.running&&t.at!=null)item.append(button(ui('从这里分支','Branch here'),
          ()=>operate(target,'fork',{at:t.at,index:data.start+i,revision:data.revision}),'chatFork'));
        rows.append(item);
      }
      if(!rows.childElementCount)rows.textContent=ui('会话已删除或工程已关闭','Chat deleted or project closed');
      notice.replaceChildren();
      if(earlier){
        const anchor=earlier.nextElementSibling,top=anchor.getBoundingClientRect().top;
        const last=rows.lastElementChild;
        earlier.replaceWith(...rows.children);
        body.scrollTop+=anchor.getBoundingClientRect().top-top;
        if(keyboard&&document.activeElement===document.body){
          last.tabIndex=-1;last.focus({preventScroll:true});last.scrollIntoView({block:'nearest'});
        }
      }else{
        body.replaceChildren(rows);body.scrollTop=body.scrollHeight;
      }
    }catch{
      if(target!==remote||token!==requestId||lifetime.aborted)return;
      if(earlier){
        earlier.disabled=false;
        notice.textContent=ui('加载失败，请重试','Could not load earlier messages. Try again.');
        if(keyboard&&document.activeElement===document.body)earlier.focus();
      }else reload(target,ui('无法读取会话，重试','Unable to read chat. Retry'));
    }
  }
  async function manageFolder(g,list){
    if((g.current&&locked())||list.some(c=>c.running||sending.has(c.session))){
      window.alert(ui('请等待文件夹内的任务结束','Wait for running tasks to finish'));return;
    }
    const count=list.length,archived=list.filter(c=>c.archived).length;
    const question=g.open?ui(
      `清空「${g.name}」的全部 ${count} 条会话历史（含 ${archived} 条归档）？文件夹和工作区保留。\n所有合成的消息、生成进度和本地工作稿将移入回收文件，相关草稿会丢弃。工程和素材不受影响。`,
      `Clear all ${count} chats in “${g.name}” including ${archived} archived? The folder and workspace stay open.\nMessages, progress and local drafts across all compositions move to recovery files. Related drafts are discarded. Project files and media remain.`):ui(
      `删除会话文件夹「${g.name}」及全部 ${count} 条会话（含 ${archived} 条归档）？搜索和折叠不会限制删除范围。
已保存消息、生成进度和本地工作稿将移入回收文件，未发送的会话草稿会丢弃。工程目录和素材保留。`,
      `Delete “${g.name}” and all ${count} chats including ${archived} archived, even if filtered or collapsed?
Saved messages, checkpoints and local drafts move to recovery files. Drafts are discarded. Project folders and media stay intact.`);
    if(!window.confirm(question))return;
    try{
      await query(g,{action:g.open?'clearHistory':'deleteFolder',value:g.version});
      if(lifetime.aborted)return;
      if(g.open){folded.delete(g.project);search.value='';}
      if(remote?.project===g.project)read(null);
      for(const c of list){
        localStorage.removeItem(seen(g,c));
      }
      stamp='';revision++;
      if(g.current&&resetFolder(list.filter(c=>c.composition===id)))return;
      await refresh();
    }catch(error){window.alert(error.message);}
  }
  function render(){
    const q=search.value.trim().toLowerCase();
    const active=tree.contains(document.activeElement)?document.activeElement:null;
    const focused=active?.closest('[data-chat-key]')?.dataset.chatKey;
    let restore;
    // A polling update can reorder chats. Never move focus by row index or
    // session alone: two open projects can have the same native session ID.
    function add(line,...identity){
      line.dataset.chatKey=JSON.stringify(identity);
      tree.append(line);
      if(focused===line.dataset.chatKey){
        restore=line.matches('button')?line:[...line.children].find(b=>b.classList[0]===active.classList[0]);
        if(!restore||restore.disabled)restore=line.firstElementChild;
      }
    }
    tree.replaceChildren();
    for(const g of groups){
      const list=g.chats.slice();
      if(g.current)for(const draft of drafts()){
        const index=list.findIndex(c=>c.session===draft.session&&c.composition===id);
        if(index<0)list.push(draft);
        else if(draft.running)list[index]={...list[index],running:true,waiting:draft.waiting};
      }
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
        clear.ariaLabel=clear.textContent+' · '+g.name;
        header.append(clear);
      }else{
        const del=button('',()=>manageFolder(g,list),'chatDelete chatFolderDelete');
        del.title=del.ariaLabel=ui('删除会话文件夹','Delete chat folder')+' · '+g.name;
        del.innerHTML=icon('trash',14);
        header.append(del);
      }
      add(header,'folder',g.project);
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
          }else read({...c,name:g.name,project:g.project,port:g.port});
        },'chatRow');
        row.title=c.title+' · '+c.composition;
        row.dataset.session=c.session;row.setAttribute('aria-current',String(selected));
        const key=seen(g,c),last=localStorage.getItem(key);
        if((selected&&!c.running&&last!==String(c.at))||last===null)localStorage.setItem(key,String(c.running?0:c.at));
        if(!selected&&!c.running&&last!==null&&Number(last)<c.at)row.classList.add('unread');
        if(c.waiting)row.dataset.waiting='';
        const state=c.waiting?ui('待回复','Reply'):c.running?ui('进行中','Live'):c.temporary?ui('未保存','Unsaved'):c.draft?ui('草稿','Draft'):
          new Date(c.at).toLocaleDateString(undefined,{month:'numeric',day:'numeric'});
        row.append(el('span','',(c.archived?'▤ ':c.pinned?'↑ ':'')+c.title),el('small',c.running?'running':'',state));
        const line=el('div','chatLine');
        const more=button('···',()=>{
          if(local&&!busy()){
            read(null);
            if(store.id!==c.session)choose(c.session);
            requestAnimationFrame(()=>document.querySelector('#aiSheet #aiManage')?.click());
          }else read({...c,name:g.name,project:g.project,port:g.port});
        },'chatMore');
        more.title=more.ariaLabel=ui('管理会话','Manage chat')+' · '+c.title;
        line.append(row);if(!c.draft)line.append(more);
        if(!c.running&&!sending.has(c.session)){
          const del=button('',()=>{
            if(local&&locked()){window.alert(ui('请等待当前操作结束','Wait for the current task to finish'));return;}
            confirmDelete({...c,project:g.project},local);
          },'chatDelete');
          del.innerHTML=icon('trash',14);
          del.title=del.ariaLabel=(c.temporary?ui('丢弃未保存的回复和草稿','Discard unsaved replies and drafts'):
            c.draft?ui('丢弃草稿','Discard draft'):ui('删除会话','Delete chat'))+' · '+c.title;
          line.append(del);
        }
        add(line,'chat',g.project,c.composition,c.session);
      }
      if(count&&!q)add(button((archives.has(g.project)?'⌄ ':'› ')+ui('已归档','Archived')+' · '+count,()=>{
        if(archives.has(g.project))archives.delete(g.project);else archives.add(g.project);
        render();
      },'chatArchives'),'archives',g.project);
    }
    if(!tree.childElementCount)tree.append(el('small','chatEmpty',ui('无匹配会话','No matches')));
    if(focused&&!nav.hidden)(restore??search).focus({preventScroll:true});
  }
  async function refresh(){
    if(pending){again=true;return;}
    if(!shell.isConnected||document.hidden)return;
    if(nav.hidden&&!remote){sync(false);return;}
    pending=true;
    const before=revision;
    try{
      const data=await query(),key=JSON.stringify(data.groups);
      if(lifetime.aborted||before!==revision)return;
      listStatus.hidden=true;
      if(stamp!==key){
        const current=items=>items.find(g=>g.current)?.chats.find(c=>c.session===store.id&&c.composition===id);
        const changed=stamp&&JSON.stringify(current(groups))!==JSON.stringify(current(data.groups));
        groups=data.groups;stamp=key;render();
        sync(!!changed);
        if(remote){
          const owner=groups.find(g=>g.project===remote.project);
          open.hidden=!!owner?.port;
          jump.hidden=!owner?.port;
          if(owner?.port)jump.href='http://127.0.0.1:'+owner.port+'/?'+new URLSearchParams({composition:remote.composition,chat:remote.session});
          const updated=owner?.chats.find(c=>c.session===remote.session&&c.composition===remote.composition);
          const changed=!updated||updated.revision!==remote.revision;
          if(updated&&changed){
            Object.assign(remote,updated);actions(remote);
            caption.textContent=[remote.name,remote.composition,remote.title].join(' · ');
          }
          if(changed&&!sending.has(remote.session)&&body.firstElementChild?.dataset.revision!==updated?.revision){
            const reading=body.scrollHeight-body.scrollTop-body.clientHeight>32||body.contains(document.activeElement);
            if(updated&&reading)reload(remote,ui('记录已更新，查看最新消息','Chat updated. Show latest messages'));
            else await messages(remote);
          }
        }
      }else sync(false);
    }catch{
      // Retain focus and the previous revision for the next comparison.
      if(!lifetime.aborted&&before===revision){
        listStatus.hidden=false;
        sync(false);
      }
    }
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
  return {toggle,pause,resume,render,manage(){show(true);search.focus();},async fork(turns,index){
    const session=store.id;
    if(!turns[index]||sending.has(session))return;
    try{
      const bytes=new TextEncoder().encode(JSON.stringify(turns));
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      const revision=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      if(!groups.length)groups=(await query()).groups;
      const g=groups.find(g=>g.current);
      if(g&&store.id===session&&!remote&&!lifetime.aborted)
        await operate({session,composition:id,project:g.project},'fork',{at:turns[index].at,index,revision});
    }catch(e){if(!lifetime.aborted)window.alert(e.message);}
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
