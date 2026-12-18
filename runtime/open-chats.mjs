import {chatTitle} from './src/editor/intent.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import {stateDir} from '../src/state.mjs';
import {readLocal} from './trial.mjs';

// Editors may run in separate processes and on different ports. Only live
// editors register roots. Never resolve a path supplied by the browser.
export function openChats(directory,port){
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
    tasks.set(key,{composition:id,session:session??'legacy',prompt:chatTitle(prompt),model,thinking,at:Date.now(),running:true});
    publish();
    return ()=>{tasks.delete(key);publish();};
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
    const groups=[];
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
      if(selection)return {messages:chats.get(JSON.stringify([selection.composition,selection.session]))?.messages??[]};
      groups.push({project,current,port:ports.get(folder),name:path.basename(folder),chats:[...chats.values()].map(({messages,...chat})=>chat).sort((a,b)=>b.at-a.at)});
    }
    return selection?{messages:[]}:{groups};
  }
  return {close,track,list};
}
