import {ui} from '../../../src/language.mjs';
import {el,button} from './forms.mjs';
import {icon} from './icons.mjs';

export function chatSidebar({shell,lifetime,id,store,drafts,choose,busy,format}){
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
  reader.append(back,caption,jump,body);reader.hidden=true;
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
      caption.textContent=selection.name+' · '+selection.composition+' · '+ui('只读','Read only');
      jump.hidden=!selection.port;
      if(selection.port)jump.href='http://127.0.0.1:'+selection.port+'/?'+new URLSearchParams({composition:selection.composition,chat:selection.session});
      body.replaceChildren();if(compact())show(false);
      void messages(remote);
    }else if(compact())show(true);
    render();
  }
  async function query(selection){
    const response=await fetch('/chats',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({selection}),signal:lifetime});
    if(!response.ok)throw Error();
    return response.json();
  }
  async function messages(target){
    try{
      const data=await query(target);
      if(target!==remote)return;
      const rows=el('div');
      for(const t of data.messages){
        const item=el('article');
        item.append(el('p','chatQuestion',t.prompt),el('div','',format(t)),el('small','',[t.model,new Date(t.at).toLocaleString()].filter(Boolean).join(' · ')));
        rows.append(item);
      }
      if(!rows.childElementCount)rows.textContent=ui('会话已删除或工程已关闭','Chat deleted or project closed');
      body.replaceChildren(rows);
    }catch{if(target===remote)body.textContent=ui('无法读取会话','Unable to read chat');}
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
      folder.append(el('span','',g.name),el('small','',g.current?ui('当前','Here'):String(matches.length)));
      folder.title=g.name;folder.ariaExpanded=String(!folded.has(g.project)||!!q);
      tree.append(folder);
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
        if((selected&&!c.running)||last===null)localStorage.setItem(key,String(c.running?0:c.at));
        if(!selected&&!c.running&&last!==null&&Number(last)<c.at)row.classList.add('unread');
        row.append(el('span','',(c.archived?'▤ ':c.pinned?'↑ ':'')+c.title),el('small',c.running?'running':'',c.running?ui('进行中','Live'):c.draft?ui('草稿','Draft'):new Date(c.at).toLocaleDateString(undefined,{month:'numeric',day:'numeric'})));
        tree.append(row);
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
        groups=data.groups;stamp=key;render();
        if(remote){
          const owner=groups.find(g=>g.project===remote.project);
          jump.hidden=!owner?.port||owner.port!==remote.port;
          await messages(remote);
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
  return {toggle,pause,resume,place(node){fresh=node;if(!nav.hidden)head.after(fresh);},update(ended){
    if(ended){
      revision++;
      const chat=groups.find(g=>g.current)?.chats.find(c=>c.session===ended&&c.composition===id);
      if(chat)chat.running=false;
      stamp='';
    }
    render();void refresh();
  }};
}
