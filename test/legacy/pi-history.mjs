// Legacy regression fixture only. Excluded from the application and npm package.
import fs from 'node:fs';
import {StringDecoder} from 'node:string_decoder';
import {evidenceLedger} from '../../src/agent-feedback.mjs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../../src/files.mjs';
const sessionDir=id=>path.join(stateDir,'projects',id,'pi');
import {stateDir} from '../../src/state.mjs';
import {withAuthorFiles} from './author-files.mjs';
import {requestPiText} from './pi.mjs';

const safeDir=p=>{try{return fs.lstatSync(p).isDirectory();}catch{return false;}};
const stamp=p=>{const s=fs.lstatSync(p);if(!s.isFile())throw Error('会话路径无效');return s.size+'-'+s.mtimeMs;};
function read(p,reduce=x=>x){
  stamp(p);
  const fd=fs.openSync(p,'r'),decoder=new StringDecoder('utf8'),block=Buffer.alloc(256*1024),entries=[];
  let rest='';
  try{
    for(;;){
      const n=fs.readSync(fd,block);
      const lines=(rest+(n?decoder.write(block.subarray(0,n)):decoder.end())).split('\n');
      rest=n?lines.pop():'';
      for(const line of lines)if(line.trim())entries.push(reduce(JSON.parse(line)));
      if(!n)return entries;
    }
  }finally{fs.closeSync(fd);}
}
function compactTool(entry){
  const m=entry.message;
  if(m?.role==='toolResult'&&Array.isArray(m.content)&&m.content.some(b=>b.type==='image')){
    m.content=m.content.filter(b=>b.type!=='image');
    m.content.push({type:'text',text:'历史画面可按路径、图层和帧号重新读取。'});
  }
  return entry;
}
const write=(p,entries)=>fs.writeFileSync(p,entries.map(e=>JSON.stringify(e)+'\n').join(''),{mode:0o600,flag:'wx'});
const now=()=>new Date().toISOString();
const uid=()=>randomUUID().slice(0,8);
const text=m=>typeof m.content==='string'?m.content:(m.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
const active=new Set();
function lineage(entries,leaf=entries.at(-1)?.id){
  if(entries[0]?.version<2)return entries.slice(1);
  const index=new Map(entries.slice(1).map(e=>[e.id,e])),out=[];
  for(let e=index.get(leaf);e;e=index.get(e.parentId)){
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
function acquire(lock){
  if(fs.existsSync(lock)){
    stamp(lock);
    const pid=Number(fs.readFileSync(lock,'utf8'));
    if(Number.isSafeInteger(pid)&&pid>0)try{process.kill(pid,0);}
    catch(e){if(e.code==='ESRCH')fs.unlinkSync(lock);}
  }
  try{fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
  catch{throw Error('其他窗口正在操作此会话，请稍后重试');}
  return ()=>fs.rmSync(lock,{force:true});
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
    const release=acquire(path.join(stateDir,'pi-chat-settings',session+'.lock'));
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
        if(action==='send'&&(typeof value!=='string'||!value.trim())||!safeDir(cwd))throw Error('请确认原工作目录存在');
        active.add(file);
        try{await requestPiText({executable,cwd,signal,prompt:value,compact:action==='compact',sessionFile:file,model:body.model,thinking:body.thinking});}
        finally{active.delete(file);}
      }else throw Error('不支持的会话操作');
      return {ok:true};
    }finally{release();}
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
  if(active.has(link.file))throw Error('Pi 会话正在生成');
  const entries=read(link.file);
  append(link.file,link.revision,{type:'session_info',id:uid(),parentId:entries.at(-1).id,timestamp:now(),name});
}

export async function nativeTurn({piBranch={},...args},directory,id,session,turns,invoke=requestPiText){
  const config=path.join(args.cwd,'.studio.json');
  const studio=args.studio&&fs.existsSync(config)?JSON.parse(fs.readFileSync(config,'utf8')):undefined;
  // Scoped tools receive only the host's projection. Even a compacted session
  // can contain prompts, attachments or file contents outside that projection.
  if(studio?.selection&&studio.local&&studio.access&&args.author){
    const key=keyFor(fs.realpathSync(directory),id,session)+'.selection';
    fs.mkdirSync(links(),{recursive:true,mode:0o700});
    if(!safeDir(links()))throw Error('Pi 会话目录不可用');
    const release=acquire(path.join(links(),key+'.lock'));
    try{
      return await turnFiles({...args,workspaceCurrent:()=>true},key,studio.access,false,undefined,
        ()=>invoke({...args,sessionFile:undefined}));
    }finally{release();}
  }
  if(args.scopedHistory||studio?.local||studio?.adEdit)return invoke({...args,sessionFile:undefined});
  const root=fs.realpathSync(directory),key=keyFor(root,id,session);
  const dir=nativeRoot(root);
  for(const folder of [links(),dir]){
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    if(!safeDir(folder))throw Error('会话目录不可用');
  }
  // Includes first turns, before a native filename is available. Also share
  // the existing native-chat lock with rename, fork and send operations.
  const release=acquire(path.join(links(),key+'.lock'));
  let link,unlock;
  try{
    link=location(root,key);
    if(link){
      const token=hash(link.file);
      settings(token);
      unlock=acquire(path.join(stateDir,'pi-chat-settings',token+'.lock'));
      if(stamp(link.file)!==link.revision)throw Error('Pi 会话已变化，请刷新');
      active.add(link.file);
    }
    return await produceTurn(args,root,key,dir,id,session,turns,invoke,studio,piBranch,link);
  }finally{
    if(unlock){active.delete(link.file);unlock();}
    release();
  }
}

async function produceTurn(args,root,key,dir,id,session,turns,invoke,studio,branch,link){
  const legacy=path.join(links(),key+'.jsonl');
  const entries=link?read(link.file):fs.existsSync(legacy)?read(legacy):[
    {type:'session',version:3,id:randomUUID(),cwd:root,timestamp:now()}];
  const header=entries[0];
  if(header.cwd!==root||!/^[-\w]+$/.test(header.id))throw Error('工程会话目录不一致');
  const dest=link?.file??path.join(dir,now().replace(/[:.]/g,'-')+'_'+header.id+'.jsonl');
  const rows=turns.filter(t=>t.composition===id&&(t.session??'legacy')===session&&!t.status);
  const exclusions=studio?.intent?.user?.records?.filter(r=>r.value==='exclude')??[];
  const scope=studio&&hash(JSON.stringify([studio.intent?.strategy,studio.files?.map(f=>f.path).sort(),exclusions]));
  const continuing=branch.key===key&&branch.scope===scope&&(!args.resetHistory||branch.cwd===args.cwd);
  const source=!continuing&&branch.sourceRun;
  const anchor=source&&(entries.findLast(e=>e.vb&&e.vbRun===source)?.id??rows.find(t=>t.run===source)?.piLeaf);
  const startOver=!continuing&&(args.resetHistory||args.resetWorkspace||exclusions.length>0);
  // Only a verified editor leaf can reconnect an earlier version. If an
  // older installation did not store one, the approved draft and prompt
  // remain available, but the native tail is not safe to guess.
  const selected=continuing?branch.leaf:source?anchor:entries.at(-1)?.id;
  let replay=!startOver&&selected&&(!source||header.version===3&&entries.some(e=>e.vb&&e.id===anchor))?
    lineage(entries,selected):[];
  const priorScope=replay.findLast(e=>e.vbScope)?.vbScope;
  const changed=scope&&priorScope&&scope!==priorScope;
  if(changed)replay=[];
  const tip=entries.findLast(e=>e.type!=='session_info')?.id;
  const reset=!!(startOver||changed||source&&(!replay.length||anchor!==tip));
  const resumeSource=source&&(!startOver||branch.resumeStage)&&!changed?source:undefined;
  if(!link){
    header.vidbricks={id:header.id,composition:id,session};
    for(const e of entries.slice(1))e.vb=true;
    if(entries.length===1&&!reset&&!continuing&&rows.length){
      const summary=rows.map(t=>[t.prompt,t.answer??t.result]);
      const prior={type:'branch_summary',id:uid(),parentId:null,timestamp:now(),summary:JSON.stringify(summary)};
      entries.push(prior);replay.push(prior);
    }
  }
  const temp=path.join(links(),randomUUID()+'.jsonl');
  // Replay the original branch, including Pi's own compaction boundaries.
  // Only the disposable header points to the scoped production workspace.
  const base=[{...header,cwd:fs.realpathSync(args.cwd)},...replay.map(compactTool)];
  Object.assign(branch,{key,scope,cwd:args.cwd,leaf:replay.at(-1)?.id??null});
  // A research checkpoint contains receipts and public assistant notes only.
  // Never replay a dangling tool call, a previous workspace or private reasoning.
  const study=path.join(links(),key+'.study.json');
  const signature=studio?hash(JSON.stringify([args.userBrief,studio,branch.leaf])):null;
  const ledger=evidenceLedger(),notes=[];
  let prior;
  if(signature){
    try{
      if((!reset||resumeSource)&&fs.lstatSync(study).isFile()){
        const item=JSON.parse(fs.readFileSync(study,'utf8'));
        if(item.signature===signature&&(!source||item.runId===resumeSource))prior=item;
      }
    }catch{/* Optional recovery never blocks a new turn. */}
    const relay=args.onModelEvent;
    args={...args,onModelEvent:event=>{
      relay?.(event);
      ledger.observe(event);
      if(event.type==='message_end'&&event.message?.role==='assistant'){
        const note=text(event.message);
        if(note)notes.push(note.slice(0,1200));
      }
      if(event.type!=='tool_execution_end'||event.isError)return;
      const observed=ledger.summary();
      if(!observed.sources.length&&!observed.audio.length)return;
      try{
        saveJson(study,{signature,runId:args.runId,sources:[...prior?.sources??[],...observed.sources],
          audio:[...prior?.audio??[],...observed.audio],notes:[...prior?.notes??[],...notes].slice(-12)},0);
      }catch{/* read-only host */}
    }};
    if(prior){
      saveJson(path.join(args.cwd,'.research.json'),prior,0);
      args.prompt+='\n上次同一任务在研究素材后中断。video_task({section:"evidence"}) 中的 previous 是历史观察，仅供参考，按需重读原件。';
      args.report?.({phase:'commentary',text:'已恢复同一任务的素材分析进度，可按需重读原件'});
    }
  }
  try{
    write(temp,base);
    const workspaceCurrent=()=>{
      try{return !link||stamp(dest)===link.revision;}catch{return false;}
    };
    const result=await turnFiles({...args,workspaceCurrent},key,scope,reset,resumeSource,
      ()=>invoke({...args,sessionFile:temp}));
    const saved=read(temp,compactTool);
    if(saved[0]?.id!==header.id)throw Error('Pi 会话身份已变化');
    const delta=saved.slice(base.length);
    if(!delta.length)return result;
    // A reset is a new root in the same native tree. Preserve old rows for
    // explicit version selection, never append the new turn under the old tip.
    delta[0].parentId=branch.leaf;
    if(scope)delta.at(-1).vbScope=scope;
    if(args.runId)delta.at(-1).vbRun=args.runId;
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
    branch.leaf=delta.at(-1).id;
    if(signature)fs.rmSync(study,{force:true});
    return result;
  }finally{fs.rmSync(temp,{force:true});}
}

// An interrupted turn may save scripts and captures without a single Pi
// message. Bind those files independently of transcript availability.
async function turnFiles(args,key,scope,reset,source,run){
  if(!scope||!args.author)return run();
  const file=path.join(links(),key+'.workspace.json'),owner=file+'.owner';
  function revision(){
    const s=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!s)return;
    if(!s.isFile()||s.nlink!==1)throw Error('工作区记录不可用');
    return [s.dev,s.ino,s.size,s.mtimeMs].join('-');
  }
  const before=revision();
  let last;
  if(before)try{
    const stat=fs.lstatSync(owner);
    if(stat.isFile()&&stat.nlink===1&&stat.size<4096)last=JSON.parse(fs.readFileSync(owner,'utf8'));
  }catch{/* No verified scope: start with an empty workspace. */}
  const authorized=last?.revision===before&&last?.scope===scope;
  const matching=source&&authorized&&last.runId===source;
  const resetWorkspace=!!(before&&!authorized||(reset||source)&&!matching);
  try{return await withAuthorFiles({...args,resetWorkspace},file,run);}
  finally{
    const after=revision();
    if(after&&(after!==before||authorized&&args.runId&&args.runId!==last.runId)&&args.workspaceCurrent())
      saveJson(owner,{revision:after,scope,runId:args.runId});
  }
}

// Move only the host-verified session and its private files. Roll back if
// updating the project history fails. Never remove shared project assets.
export function recycleChat(directory,id,session,checkpoint,turns,commit,undo){
  const root=fs.realpathSync(directory),key=keyFor(root,id,session);
  if(['.lock','.selection.lock'].some(s=>fs.existsSync(path.join(links(),key+s))))throw Error('Pi 会话正在生成');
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
    for(const suffixKey of ['.origin','.work','.selection'])bytes+=move(checkpoint+suffixKey,path.join(trash,'progress'+suffixKey+suffix));
    move(path.join(links(),key+'.selection.workspace.json'));
    move(path.join(links(),key+'.selection.workspace.json.owner'));
    if(link){
      if(stamp(link.file)!==link.revision)throw Error('Pi 会话已更新，请刷新');
      move(link.file);
      memo.delete(link.file);
    }
    move(path.join(links(),key+'.study.json'));
    move(path.join(links(),key+'.workspace.json'));
    move(path.join(links(),key+'.workspace.json.owner'));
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
