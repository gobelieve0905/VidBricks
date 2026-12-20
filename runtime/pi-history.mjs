import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import {stateDir,sessionDir} from '../src/state.mjs';
import {requestPiText} from '../src/pi.mjs';

const safeDir=p=>{try{return fs.lstatSync(p).isDirectory();}catch{return false;}};
const stamp=p=>{const s=fs.lstatSync(p);if(!s.isFile())throw Error('会话路径无效');return s.size+'-'+s.mtimeMs;};
const read=p=>{stamp(p);return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));};
const write=(p,entries)=>fs.writeFileSync(p,entries.map(e=>JSON.stringify(e)+'\n').join(''),{mode:0o600,flag:'wx'});
const now=()=>new Date().toISOString();
const uid=()=>randomUUID().slice(0,8);
const text=m=>typeof m.content==='string'?m.content:(m.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
const active=new Set();
function lineage(entries){
  if(entries[0]?.version<2)return entries.slice(1);
  const index=new Map(entries.slice(1).map(e=>[e.id,e])),out=[];
  for(let e=index.get(entries.at(-1)?.id);e;e=index.get(e.parentId)){
    out.push(e);index.delete(e.id);
  }
  return out.reverse();
}
export function transcript(entries){
  const rows=[];
  for(const e of lineage(entries)){
    const m=e.message;
    if(e.type!=='message'||!m)continue;
    if(m.role==='user')rows.push({entry:e.id,prompt:text(m)||'［附件］',result:'',action:'consult',at:Date.parse(e.timestamp)});
    if(m.role==='assistant'&&rows.length){
      const t=rows.at(-1);
      t.result=[t.result,text(m)].filter(Boolean).join('\n');
      t.model=m.model;
    }
  }
  return rows;
}
function nativeRoot(cwd){
  const agent=process.env.PI_CODING_AGENT_DIR||(process.env.VIDBRICKS_HOME?
    path.join(stateDir,'pi','agent'):path.join(os.homedir(),'.pi','agent'));
  let configured;
  try{configured=JSON.parse(fs.readFileSync(path.join(agent,'settings.json'),'utf8')).sessionDir;}catch{}
  const custom=process.env.PI_CODING_AGENT_SESSION_DIR||configured;
  const dir=custom||path.join(agent,'sessions',cwd?'--'+cwd.replace(/^[/\\]/,'').replace(/[/\\:]/g,'-')+'--':'');
  return path.resolve(dir.replace(/^~(?=[/\\])/,os.homedir()));
}
function files(dir,depth=1){
  if(!safeDir(dir))return [];
  try{return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    const p=path.join(dir,e.name);
    return e.isDirectory()&&depth?files(p,depth-1):e.isFile()&&e.name.endsWith('.jsonl')?[p]:[];
  });}catch{return [];}
}
function settings(key,change){
  const dir=path.join(stateDir,'pi-chat-settings'),file=path.join(dir,key+'.json');
  if(!safeDir(dir))fs.mkdirSync(dir,{mode:0o700,recursive:true});
  if(!safeDir(dir))throw Error('会话设置目录无效');
  let value={};
  if(fs.existsSync(file)){stamp(file);value=JSON.parse(fs.readFileSync(file,'utf8'));}
  if(change)saveJson(file,{...value,...change});
  return value;
}
function append(file,before,entry){
  if(stamp(file)!==before)throw Error('会话已变化，请刷新再试');
  fs.appendFileSync(file,'\n'+JSON.stringify(entry)+'\n');
}
export function piHistory(executable,currentRoot){
  const cache=new Map(),lookup=new Map();
  function scan(registered,visible=new Set()){
    const groups=new Map(),seen=new Set();
    lookup.clear();
    const sources=new Set(files(nativeRoot()));
    for(const {id,root} of registered){
      for(const f of [...files(sessionDir(id)),...files(path.join(root,'.video-agent-sessions'))])sources.add(f);
    }
    for(const file of sources)try{
      const revision=stamp(file);
      let item=cache.get(file);
      if(!item||item.revision!==revision){
        const rows=read(file),header=rows[0];
        if(header?.type!=='session'||!path.isAbsolute(header.cwd))continue;
        const first=rows.find(e=>e.type==='message'&&e.message?.role==='user');
        const name=rows.findLast(e=>e.type==='session_info'&&e.name)?.name;
        item={revision,linked:header.vidbricks?.id===header.id&&keyFor(header.cwd,header.vidbricks.composition,header.vidbricks.session),cwd:header.cwd,title:String(name||first&&text(first.message)||'Pi').slice(0,100),
          at:Date.parse(rows.at(-1).timestamp)||0,session:hash(file)};
        cache.set(file,item);
      }
      seen.add(file);
      const meta=settings(item.session);
      if(visible.has(item.linked)||visible.has(meta.binding))continue;
      const project=hash('pi:'+item.cwd),session=item.session;
      if(!groups.has(project))groups.set(project,{project,native:true,name:'Pi · '+(path.basename(item.cwd)||item.cwd),chats:[]});

      const row={session,canBind:currentRoot===item.cwd&&path.dirname(file)===nativeRoot(item.cwd),composition:'Pi',title:meta.title||item.title,at:item.at,archived:meta.archived,pinned:meta.pinned,running:active.has(file)};
      groups.get(project).chats.push(row);
      lookup.set(session,{file,project,...item});
    }catch{}
    for(const f of cache.keys())if(!seen.has(f))cache.delete(f);
    return [...groups.values()].sort((a,b)=>Math.max(...b.chats.map(t=>t.at))-Math.max(...a.chats.map(t=>t.at)));
  }
  async function handle(selection,body,signal){
    const target=lookup.get(selection.session);
    if(!target||selection.project!==target.project)throw Error('找不到 Pi 会话');
    const {file,session,cwd,revision}=target;
    if(stamp(file)!==revision)throw Error('会话已更新，请刷新');
    const records=read(file),head=records[0],rows=transcript(records);
    const {action,value}=body;
    if(!action){
      const end=Math.max(0,rows.length-(Number.isSafeInteger(body.skip)&&body.skip>0?body.skip:0));
      return {messages:rows.slice(Math.max(0,end-30),end),more:end>30};
    }
    if(active.has(file))throw Error('会话正在生成');
    const lock=path.join(stateDir,'pi-chat-settings',session+'.lock');
    if(fs.existsSync(lock)){
      stamp(lock);
      const pid=Number(fs.readFileSync(lock,'utf8'));
      if(Number.isSafeInteger(pid)&&pid>0)try{process.kill(pid,0);}
      catch(e){if(e.code==='ESRCH')fs.unlinkSync(lock);}
    }
    try{fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
    catch{throw Error('其他窗口正在操作此会话，请稍后重试');}
    try{
      if(stamp(file)!==revision)throw Error('会话已更新，请刷新');
      if(action==='pinSession'||action==='archiveSession')settings(session,{[action==='pinSession'?'pinned':'archived']:!!value});
      else if(action==='renameSession'){
        if(typeof value!=='string'||!value.trim()||value.length>80)throw Error('标题无效');
        if(head.version===3)append(file,revision,{type:'session_info',name:value.trim(),timestamp:now(),id:uid(),parentId:records.at(-1)===head?null:records.at(-1).id});
        settings(session,{title:head.version===3?null:value.trim()});
      }else if(action==='deleteSession'){
        fs.renameSync(file,file+'.'+randomUUID()+'.trash');
      }else if(action==='fork'){
        const i=rows.findIndex(t=>t.entry===value);
        if(i<0||!value)throw Error('未找到分支点');
        const branch=lineage(records),end=i+1<rows.length?branch.findIndex(e=>e.id===rows[i+1].entry):branch.length;
        const id=randomUUID(),timestamp=now();
        const dest=path.join(path.dirname(file),timestamp.replace(/[:.]/g,'-')+'_'+id+'.jsonl');
        write(dest,[{...head,id,timestamp,parentSession:file},...branch.slice(0,end)]);
        settings(hash(dest),{title:'分支 · '+target.title});
        return {session:hash(dest)};
      }else if(action==='send'||action==='compact'){
        if(action==='send'&&(typeof value!=='string'||!value.trim()||value.length>8000)||!safeDir(cwd))throw Error('请确认原工作目录存在，消息不超过 8000 字');
        active.add(file);
        try{await requestPiText({executable,cwd,signal,prompt:value,compact:action==='compact',sessionFile:file,model:body.model,thinking:body.thinking});}
        finally{active.delete(file);}
      }else throw Error('不支持的会话操作');
      return {ok:true};
    }finally{fs.rmSync(lock,{force:true});}
  }
  function bind(selection,composition){
    const item=lookup.get(selection.session);
    if(!item||item.project!==selection.project||item.cwd!==currentRoot||path.dirname(item.file)!==nativeRoot(currentRoot)||
      stamp(item.file)!==item.revision||active.has(item.file))throw Error('只能关联当前工程目录下的空闲 Pi 会话');
    const entries=read(item.file),header=entries[0],rows=transcript(entries);
    if(!rows.length||header.version!==3||header.cwd!==currentRoot||!header.id)throw Error('请先在 Pi 中打开并保存此会话');
    const thread=randomUUID(),key=keyFor(currentRoot,composition,thread);
    fs.mkdirSync(links(),{recursive:true,mode:0o700});
    if(!safeDir(links()))throw Error('会话目录不可用');
    saveJson(path.join(links(),key+'.json'),{uuid:header.id,name:path.basename(item.file)});
    return {thread,first:rows[0],commit:()=>settings(item.session,{binding:key})};
  }
  function recycleFolder(group){
    const files=group.chats.map(({session})=>{
      const item=lookup.get(session);
      if(!item||item.project!==group.project||active.has(item.file)||
        fs.existsSync(path.join(stateDir,'pi-chat-settings',session+'.lock'))||
        stamp(item.file)!==item.revision)throw Error('Pi 会话正在使用或已变化，请刷新后重试');
      return item;
    });
    const moved=[],suffix='.'+randomUUID()+'.trash';
    try{
      for(const {file,revision} of files){
        if(stamp(file)!==revision)throw Error('Pi 会话已变化');
        fs.renameSync(file,file+suffix);
        moved.push(file);
      }
    }catch(error){
      for(const file of moved.reverse())fs.renameSync(file+suffix,file);
      throw error;
    }
    for(const item of files)lookup.delete(item.session);
  }
  return {scan,handle,bind,recycleFolder};
}

// Only a host-owned binding can associate a native tree with an editor thread.
// Session headers and project data never supply a writable path.
const keyFor=(root,id,session)=>hash(JSON.stringify([root,id,session]));
const links=()=>path.join(stateDir,'editor-pi');
const memo=new Map();
function location(root,key){
  const link=path.join(links(),key+'.json');
  if(!fs.existsSync(link))return;
  stamp(link);
  const {name,uuid}=JSON.parse(fs.readFileSync(link,'utf8'));
  if(!/^[\w.-]+\.jsonl$/.test(name))throw Error('会话文件名无效');
  const file=path.join(nativeRoot(root),name);
  const revision=stamp(file);
  let info=memo.get(file);
  if(info?.revision!==revision){
    const records=read(file),head=records[0];
    if(head.cwd!==root||head.id!==uuid)throw Error('会话归属不符');
    const editorIds=new Set(records.filter(e=>e.vb).map(e=>e.id));
    const external=transcript(records).filter(t=>!editorIds.has(t.entry));
    info={revision,file,external,title:records.findLast(e=>e.type==='session_info')?.name};
    if(memo.size>=64)memo.delete(memo.keys().next().value);
    memo.set(file,info);
  }
  return info;
}
export function sharedHistory(directory,turns){
  const root=fs.realpathSync(directory),out=[],groups=new Map(),emitted=new Set();
  for(const t of turns){
    const session=t.session??'legacy',key=keyFor(root,t.composition,session);
    if(!groups.has(key)){
      let link;
      try{link=location(root,key);}catch{}
      groups.set(key,link);
    }
    const link=groups.get(key);
    out.push(link?.title?{...t,sessionTitle:link.title}:t);
    if(link&&!emitted.has(key)){
      emitted.add(key);
      for(const row of link.external)if(row.entry!==t.piEntry)out.push({...row,session,composition:t.composition,sessionTitle:link.title,
        pinned:t.pinned,archived:t.archived,piEntry:row.entry});
    }
  }
  return out.sort((a,b)=>a.at-b.at);
}
export function renameShared(directory,id,session,name){
  const root=fs.realpathSync(directory),link=location(root,keyFor(root,id,session));
  if(!link)return;
  const entries=read(link.file);
  append(link.file,link.revision,{type:'session_info',id:uid(),parentId:entries.at(-1).id,timestamp:now(),name});
}

export async function nativeTurn(args,directory,id,session,turns,invoke=requestPiText){
  const root=fs.realpathSync(directory),key=keyFor(root,id,session);
  const dir=nativeRoot(root);
  for(const folder of [links(),dir]){
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    if(!safeDir(folder))throw Error('会话目录不可用');
  }
  const link=location(root,key);
  const legacy=path.join(links(),key+'.jsonl');
  const entries=link?read(link.file):fs.existsSync(legacy)?read(legacy):[
    {type:'session',version:3,id:randomUUID(),cwd:root,timestamp:now()}];
  const header=entries[0];
  if(header.cwd!==root||!/^[-\w]+$/.test(header.id))throw Error('工程会话目录不一致');
  const dest=link?.file??path.join(dir,now().replace(/[:.]/g,'-')+'_'+header.id+'.jsonl');
  if(!link){
    header.vidbricks={id:header.id,composition:id,session};
    for(const e of entries.slice(1))e.vb=true;
    if(entries.length===1){
      const prior=turns.filter(t=>t.composition===id&&(t.session??'legacy')===session&&!t.status);
      if(prior.length){
        const summary=prior.map(t=>[t.prompt,t.answer??t.result]);
        entries.push({type:'branch_summary',id:uid(),parentId:null,timestamp:now(),summary:JSON.stringify(summary)});
      }
    }
  }
  const temp=path.join(links(),randomUUID()+'.jsonl');
  // Replay the original branch, including Pi's own compaction boundaries.
  // Only the disposable header points to the scoped production workspace.
  const base=[{...header,cwd:fs.realpathSync(args.cwd)},...lineage(entries)];
  try{
    write(temp,base);
    const result=await invoke({...args,sessionFile:temp});
    const saved=read(temp);
    if(saved[0]?.id!==header.id)throw Error('Pi 会话身份已变化');
    const delta=saved.slice(base.length);
    if(!delta.length)return result;
    let first=true;
    for(const e of delta){
      e.vb=true;
      if(first&&e.type==='message'&&e.message.role==='user'&&args.userBrief){
        first=false;
        const images=Array.isArray(e.message.content)?e.message.content.filter(b=>b.type==='image'):[];
        e.message.content=[{type:'text',text:args.userBrief},...images];
      }
    }
    if(!link){
      write(dest,[...entries,...delta]);
      saveJson(path.join(links(),key+'.json'),{uuid:header.id,name:path.basename(dest)});
    }else{
      if(stamp(dest)!==link.revision){
        const conflict=path.join(links(),key+'-'+randomUUID()+'.conflict.jsonl');
        write(conflict,[...entries,...delta]);
        throw Error('Pi 已在另一窗口更新，已保留本次分支，请刷新后继续');
      }
      fs.appendFileSync(dest,'\n'+delta.map(e=>JSON.stringify(e)+'\n').join(''));
    }
    return result;
  }finally{fs.rmSync(temp,{force:true});}
}

// Move only the host-verified session and its private files. Roll back if
// updating the project history fails. Never remove shared project assets.
export function recycleChat(directory,id,session,checkpoint,turns,commit,undo){
  const root=fs.realpathSync(directory),key=keyFor(root,id,session);
  const binding=path.join(links(),key+'.json');
  let link;
  try{link=location(root,key);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(link&&active.has(link.file))throw Error('Pi 会话正在生成');
  const suffix='.'+randomUUID()+'.trash',moved=[];
  const trash=path.join(path.dirname(path.dirname(checkpoint)),'chat-trash');
  fs.mkdirSync(trash,{recursive:true,mode:0o700});
  if(!safeDir(trash))throw Error('回收目录不可用');
  const backup=path.join(trash,'messages'+suffix);
  let bytes=0;
  function move(file,target=file+suffix){
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return 0;
    if(!stat.isFile())throw Error('会话文件无效');
    fs.renameSync(file,target);
    moved.push([file,target]);
    return stat.size;
  }
  function rollback(){
    for(const [file,target] of moved.reverse())fs.renameSync(target,file);
    fs.unlinkSync(backup);
  }
  write(backup,turns);
  try{
    bytes=move(checkpoint,path.join(trash,'progress'+suffix))+move(checkpoint+'.checked',path.join(trash,'checked'+suffix));
    for(const suffixKey of ['.origin','.work'])bytes+=move(checkpoint+suffixKey,path.join(trash,'progress'+suffixKey+suffix));
    if(link){
      if(stamp(link.file)!==link.revision)throw Error('Pi 会话已更新，请刷新');
      move(link.file);
      memo.delete(link.file);
    }
    move(binding);
    move(path.join(links(),key+'.jsonl'));
    commit();
    undo?.push(rollback);
  }catch(error){
    rollback();
    throw error;
  }
  return bytes;
}
