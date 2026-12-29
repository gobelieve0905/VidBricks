import fs from 'node:fs';
import path from 'node:path';
import {hash,saveJson} from './files.mjs';
import {projectBytes} from './project-size.mjs';
import {clientPath} from './agents.mjs';
import {taskCommandGuard} from './task-command.mjs';
import {createInvitation} from './studio-task.mjs';
import {publicText} from './agent-progress.mjs';
import {assertSkillManifest,skillIdentity} from './skill-manifest.mjs';

// The bridge works with a native terminal (including WSL) without network
// access, editor authentication secrets, profile edits or an MCP install.
const quote=(s,windows)=>windows?"'"+s.replaceAll("'","''")+"'":"'"+s.replaceAll("'","'\\''")+"'";
function envelope(folder,result){
  const content=(result?.content??[]).map(b=>{
    if(b.type==='text')return {type:'text',text:b.text};
    if(!['image','audio'].includes(b.type)||!b.data)return;
    const data=Buffer.from(b.data,'base64');
    const ext=({'image/png':'png','image/jpeg':'jpg','audio/mpeg':'mp3','audio/wav':'wav','audio/x-wav':'wav','image/webp':'webp'})[b.mimeType]||'bin';
    const file=hash(data)+'.'+ext;
    try{fs.writeFileSync(path.join(folder,file),data,{flag:'wx',mode:0o600});}
    catch(error){
      if(error.code!=='EEXIST')throw error;
      const existing=path.join(folder,file),stat=fs.lstatSync(existing);
      if(!stat.isFile()||stat.nlink!==1||stat.size!==data.length||!fs.readFileSync(existing).equals(data))
        throw Error('任务媒体文件已变化，请重新读取');
    }
    // The local client or MCP materializes bytes only when requested.
    return {type:b.type,mimeType:b.mimeType,file};
  }).filter(Boolean);
  return {content,details:result?.details,isError:!!result?.isError};
}
export async function taskChannel({catalog,execute,signal,entry,root,report,context={},onContextChange,skill='',storage}){
  signal.throwIfAborted();
  // Raw free-creation runs still need a short-lived task channel, but must not
  // create a VidBricks project-local .vidbricks turn directory. Callers can
  // explicitly choose the temporary location while keeping the same channel
  // protocol for native and external Agents.
  const channelStorage=storage??(entry.protocol==='external'?'temp':'project');
  const {ticket,folder,forget}=root?createInvitation(root,{storage:channelStorage}):
    createInvitation(process.cwd(),{storage:'temp'});
  const initial=fs.lstatSync(folder);
  function own(){
    const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
    return stat?.isDirectory()&&stat.ino===initial.ino&&stat.dev===initial.dev;
  }
  const controller=new AbortController(),stop=AbortSignal.any([signal,controller.signal]);
  let timer,pulse,watcher,queued=false,working=Promise.resolve(),busy=false;
  let unsubscribe;
  const cleanup=()=>{
    unsubscribe?.();
    try{forget?.();}
    finally{if(own())fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});}
  };
  async function serve(){
    if(!own()||stop.aborted)return;
    for(const f of fs.readdirSync(folder)){
      if(!/^[0-9a-f-]{36}\.req$/.test(f))continue;
      if(stop.aborted||!own())return;
      const file=path.join(folder,f);
      let reply;
      try{
        const stat=fs.lstatSync(file);
        if(!stat.isFile()||stat.nlink!==1||stat.size>projectBytes*3)throw Error('无效的工具请求文件');
        const received=Date.now();
        const {name,args,sent}=JSON.parse(fs.readFileSync(file,'utf8'));
        if(!Object.hasOwn(catalog,name)||!args||typeof args!=='object'||Array.isArray(args))throw Error('工具参数无效');
        const cancelled=new AbortController();
        const watch=setInterval(()=>{if(!fs.existsSync(file))cancelled.abort();},125);
        let result;
        try{result=await execute(name,args,AbortSignal.any([stop,cancelled.signal]));}
        finally{clearInterval(watch);}
        if(stop.aborted||!own())return;
        const packaging=performance.now();
        reply=envelope(folder,result);
        report?.({phase:'taskTransport',tool:name,queueMs:Number.isSafeInteger(sent)&&sent>=0&&sent<=received?received-sent:null,
          packageMs:Math.round(performance.now()-packaging),files:reply.content.filter(b=>b.file).length});
      }catch(e){
        const error=publicText(e.message);
        if(e.issue?.allowed&&e.issue.field){
          const {code,object,field,actual,allowed,unit}=e.issue;
          const details={code,object:publicText(String(object)),field,actual,allowed,unit,error};
          reply={isError:true,details,content:[{type:'text',text:JSON.stringify(details)}]};
        }else reply={error};
      }
      if(stop.aborted||!own())return;
      if(!fs.existsSync(file))continue;
      fs.rmSync(file,{force:true});
      saveJson(file.slice(0,-3)+'res',reply);
    }
  }
  try{
    const file=path.join(folder,'vb.mjs');
    fs.copyFileSync(new URL('./agent-tool.mjs',import.meta.url),file,fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(new URL('./skill-manifest.mjs',import.meta.url),path.join(folder,'skill-manifest.mjs'),fs.constants.COPYFILE_EXCL);
    saveJson(path.join(folder,'catalog.json'),catalog);
    if(skill){
      const manifest=skillIdentity(skill);
      if(!manifest.consistent)throw Error('Skill 主副本 hash 不一致，未启动 Agent 通道');
      fs.writeFileSync(path.join(folder,'SKILL.md'),skill,{mode:0o600,flag:'wx'});
      assertSkillManifest(manifest,{text:skill});
      saveJson(path.join(folder,'skill-manifest.json'),manifest);
    }
    saveJson(path.join(folder,'context.json'),context);
    const location=await clientPath(entry,file,signal);
    const windows=!entry.wsl&&process.platform==='win32';
    const node=entry.wsl?'node':quote(process.execPath,windows);
    const command=(windows?'& ':'')+node+' '+quote(location,windows);
    const failure=Promise.withResolvers();
    failure.promise.catch(()=>{});
    // A client can outlive a crashed host. Signal liveness even during a
    // long render or while the Agent is waiting for user input.
    const heartbeat=path.join(folder,'heartbeat');
    fs.writeFileSync(heartbeat,'',{mode:0o600,flag:'wx'});
    pulse=setInterval(()=>{
      try{
        if(!own()||!fs.lstatSync(heartbeat).isFile())throw Error('工作连接已断开');
        const now=new Date();
        fs.utimesSync(heartbeat,now,now);
      }catch(error){controller.abort();failure.reject(error);}
    },5000);
    function drain(){
      if(stop.aborted)return;
      if(busy){queued=true;return;}
      busy=true;
      working=serve().catch(error=>{controller.abort();failure.reject(error);}).finally(()=>{
        busy=false;
        if(queued){queued=false;drain();}
      });
    }
    try{
      watcher=fs.watch(folder,(_,file)=>{if(!file||file.endsWith('.req'))drain();});
      watcher.on('error',()=>watcher.close());
    }catch{/* Network mounts may not support notifications. */}
    timer=setInterval(drain,watcher?350:60);
    let packet;
    const writeContext=value=>{
      if(!own())throw Error('工作连接已断开');
      saveJson(path.join(folder,'context.json'),value);
      packet=value.schema==='vidbricks.reference.v1'?value:undefined;
    };
    // Keep the read-only CLI fast path, including terminals that cannot enqueue.
    unsubscribe=onContextChange?.((current,request)=>{
      if(stop.aborted)return;
      writeContext(packet?{...packet,request,context:current}:current);
    });
    const allowsTaskCommand=root&&entry.protocol!=='external'&&!entry.wsl
      ?taskCommandGuard({root,file,catalog,own,stop}):undefined;
    return {command,location,windows,ticket,folder,allowsTaskCommand,failure:failure.promise,writeContext,async close(){
      watcher?.close();clearInterval(timer);clearInterval(pulse);controller.abort();
      await working;
      cleanup();
    }};
  }catch(error){watcher?.close();clearInterval(timer);clearInterval(pulse);cleanup();throw error;}
}
