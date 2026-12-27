import {chatTitle} from './src/editor/intent.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import {recycleChat} from './chat-store.mjs';
import {activityLog,manageSession} from './assistant-history.mjs';
import {activeChats,creationLocks,creationFile,readLocal,saveLocal} from './trial.mjs';
import {stateDir,projects as registry,daemonEndpoint,liveDaemon,daemonFile} from '../src/state.mjs';

const pageSize=30;
const chatRevision=messages=>hash(JSON.stringify(messages));

// Editors may run in separate processes and on different ports. Only live
// editors register roots. Never resolve a path supplied by the browser.
export function openChats(directory,port){
  const bindings=new Map();
  const dir=path.join(stateDir,'open-chats');
  const root=fs.realpathSync(directory),file=path.join(dir,randomUUID()+'.json');
  const tasks=new Map();
  let closed=false;
  function publish(){
    if(closed)return;
    try{saveJson(file,{pid:process.pid,root,port,tasks:[...tasks.values()]});}
    catch{/* A read-only profile must not prevent local editing. */}
  }
  publish();
  function close(){
    closed=true;
    process.off('exit',close);
    try{fs.rmSync(file,{force:true});}catch{/* Expired entries are ignored. */}
  }
  process.once('exit',close);
  function track({action,id,session,prompt,model,thinking}){
    if(action==='createShot')prompt='…';
    if(!['plan','refine','rebuild','consult','createShot'].includes(action)||typeof prompt!=='string'||typeof id!=='string')return ()=>{};
    const key=randomUUID();
    const log=activityLog();
    const task={composition:id,session:session??'legacy',prompt:chatTitle(prompt),model,thinking,at:Date.now(),running:true,activity:log.rows};
    tasks.set(key,task);
    publish();
    const finish=()=>{tasks.delete(key);publish();};
    // Detached requests can outlive the browser stream. Keep a small, safe
    // progress trace in the shared open-chats record so another editor window
    // can replay the current work instead of showing the last stale history.
    finish.update=event=>{
      if(!log.append(event))return;
      task.at=Date.now();
      publish();
    };
    return finish;
  }
  function list(selection){
    const ports=new Map([[root,port]]);
    const projects=new Map([[root,[]]]);
    let names=[];
    try{names=fs.readdirSync(dir);}catch{/* Local history still works. */}
    for(const name of names){
      if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
      const record=path.join(dir,name);
      try{
        const data=readLocal(record);
        if(!Number.isSafeInteger(data.pid)||data.pid<=0||!path.isAbsolute(data.root))continue;
        process.kill(data.pid,0);
        if(Number.isInteger(data.port)&&data.port>=1024&&data.port<=65535)ports.set(data.root,data.port);
        if(!projects.has(data.root))projects.set(data.root,[]);
        projects.get(data.root).push(...data.tasks);
      }catch(e){if(e.code==='ESRCH')fs.rmSync(record,{force:true});}
    }
    const opened=new Set(projects.keys());
    const registered=Object.values(registry()).filter(t=>{
      try{return /^[a-f0-9]{64}$/.test(t.id)&&fs.realpathSync(t.root)===t.root;}catch{return false;}
    });
    for(const p of registered)if(!projects.has(p.root))projects.set(p.root,[]);
    const groups=[];
    bindings.clear();
    for(const [folder,running] of projects){
      const project=hash(folder),current=folder===root;
      if(selection&&selection.project!==project)continue;
      let turns=[];
      try{
        const local=path.join(folder,'.vidbricks','conversation');
        if(fs.realpathSync(local)===local)turns=readLocal(path.join(local,'history.json'),[]);
      }catch{/* No saved messages yet. */}
      const chats=new Map();
      for(const t of [...(Array.isArray(turns)?turns:[]),...running]){
        if(typeof t?.prompt!=='string'||typeof t.composition!=='string')continue;
        const session=t.session??'legacy',composition=t.composition;
        const key=JSON.stringify([composition,session]);
        const chat=chats.get(key)??{composition,session,title:chatTitle(t.prompt),messages:[]};
        chat.title=t.sessionTitle||chat.title;
        if(!t.running){chat.pinned=!!t.pinned;chat.archived=!!t.archived;}
        chat.at=t.at;chat.running=!!t.running;
        chat.messages.push(t);
        chats.set(key,chat);
      }
      if(!current&&!chats.size&&!opened.has(folder))continue;
      bindings.set(project,{folder,registered:registered.find(p=>p.root===folder),chats});
      if(selection)return {messages:chats.get(JSON.stringify([selection.composition,selection.session]))?.messages??[]};
      const summaries=[...chats.values()].map(({messages,...chat})=>({...chat,revision:chatRevision(messages)}));
      groups.push({project,current,open:opened.has(folder),port:ports.get(folder),name:path.basename(folder),chats:summaries.sort((a,b)=>b.at-a.at)});
    }
    for(const group of groups){
      group.version=hash(JSON.stringify(group.chats));
    }
    return selection?{messages:[]}:{groups};
  }
  async function request(body,signal){
    const {selection,action,value}=body;
    if(!selection)return list();
    if(action==='deleteFolder'||action==='clearHistory'){
      const group=list().groups.find(g=>g.project===selection.project);
      if(!group||group.version!==value)throw Error('会话列表有变化，请刷新后重新确认');
      if(group.open&&action==='deleteFolder')throw Error('已打开的工程禁止删除文件夹，请使用清空历史');
      if(!group.open&&action==='clearHistory')throw Error('工程已关闭，请刷新会话列表');
      if(group.chats.some(c=>c.running))throw Error('文件夹中有正在运行的任务');
      {
        const {folder,chats}=bindings.get(group.project);
        const file=path.join(folder,'.vidbricks','conversation','history.json');
        const turns=readLocal(file,[]),rows=new Map();
        for(const t of turns){
          const key=JSON.stringify([t.composition,t.session??'legacy']);
          if(!chats.has(key))throw Error('工程记录已变化');
          if(!rows.has(key))rows.set(key,[]);
          rows.get(key).push(t);
        }
        if(rows.size!==chats.size)throw Error('工程记录已变化');
        for(const {composition,session,revision} of group.chats){
          if(chatRevision(rows.get(JSON.stringify([composition,session])))!==revision)throw Error('工程记录已变化');
        }
        const undo=[];
        try{
          for(const [key,{session,composition}] of chats){
            const checkpoint=creationFile(folder,composition,session);
            if(activeChats.has(checkpoint)||creationLocks.has(checkpoint))throw Error('请等待任务完成');
            recycleChat(folder,composition,session,checkpoint,rows.get(key),()=>{},undo);
          }
          if(turns.length){
            if(JSON.stringify(readLocal(file))!==JSON.stringify(turns))throw Error('会话记录已更新，请重新确认');
            saveLocal(file,[]);
          }
        }catch(error){
          for(const rollback of undo.reverse())rollback();
          throw error;
        }
      }
      return {deleted:group.chats.length};
    }
    if(selection.native)throw Error('请通过所选 Agent 的原生会话入口管理记录');
    const data=list(selection);
    if(!action){
      if(body.skip===undefined)return data;
      const {skip}=body,{messages}=data;
      if(!Number.isSafeInteger(skip)||skip<0)throw Error('分页位置无效');
      const revision=chatRevision(messages);
      if(body.revision!==undefined&&body.revision!==revision)return {changed:true,messages:[]};
      const end=Math.max(0,messages.length-skip),start=Math.max(0,end-pageSize);
      return {messages:messages.slice(start,end),start,more:start>0,revision};
    }
    const {composition:id,session}=selection;
    const owner=bindings.get(selection.project);
    const chat=owner?.chats.get(JSON.stringify([id,session]));
    if(!chat||!data.messages.length||chat.running||!/^(legacy|[a-f0-9-]{36})$/.test(session))throw Error('会话不可用或正在运行');
    if(action==='open'){
      const info=liveDaemon(daemonFile);
      if(!info||!owner.registered)throw Error('请从工程库打开原工程');
      const res=await fetch(daemonEndpoint(info)+'/admin/open-chat',{method:'POST',redirect:'error',
        headers:{Authorization:'Bearer '+info.token,'Content-Type':'application/json'},
        body:JSON.stringify({project:owner.registered.id,composition:id}),signal});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||'请从工程库打开原工程');
      const url=new URL(result.url);
      url.searchParams.set('chat',session);
      return {url:url.href};
    }
    if(action==='fork'){
      const file=path.join(owner.folder,'.vidbricks','conversation','history.json');
      const turns=readLocal(file);
      const rows=turns.filter(t=>t?.composition===id&&(t.session??'legacy')===session&&typeof t.prompt==='string');
      // Older clients only sent a timestamp. Never guess between ties.
      let index=-1;
      if(Number.isSafeInteger(value)){
        const first=rows.findIndex(t=>t.at===value);
        if(first===rows.findLastIndex(t=>t.at===value))index=first;
      }else if(Number.isSafeInteger(value?.index)&&value.at!=null&&rows[value.index]?.at===value.at&&value.revision===chatRevision(rows)){
        index=value.index;
      }
      if(index<0)throw Error('会话记录有变化或时间重复，请重新选择分支起点');
      const key=randomUUID();
      const branch=rows.slice(0,index+1).map(({run,sourceRun,nativeSession,nativePermissions,taskChannel,piEntry,...t})=>({
        ...t,session:key,branchCopy:true,pinned:false,archived:false,sessionTitle:'分支 · '+chat.title.slice(0,70)}));
      saveLocal(file,[...turns,...branch]);
      return {session:key};
    }
    if(!['renameSession','pinSession','archiveSession','deleteSession'].includes(action))throw Error('未知操作');
    return manageSession(owner.folder,{id,session,action,title:value,enabled:value},creationFile(owner.folder,id,session));
  }
  return {close,track,list,request};
}
