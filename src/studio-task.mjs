import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {stateDir,privateTempDirectory} from './state.mjs';
import {hash} from './files.mjs';
import {exchange} from './agent-tool.mjs';

// A native client can access one task by invitation. There is deliberately
// no discovery of other pending turns, conversation IDs or prompt history.
export const taskDescription='Use only with a current VidBricks invitation. Ask concise questions in the conversation when the brief is missing a required setting, then continue with the user’s answers. Call a tool on that exact draft. tool: request (user brief and attachments), list, help with args.name, studio_selection, or a listed tool with its args. Use native tools or the task channel freely. When design approval is requested, present images and wait for confirmation. Verify the approved outcomes. Return the candidate to the inviting editor for application.';
export const taskFields={ticket:z.string().uuid(),tool:z.string(),args:z.record(z.string(),z.unknown()).optional()};
function project(root){
  const name=fs.realpathSync(root);
  return hash(process.platform==='win32'?name.toLowerCase():name);
}
// Keep the locator beside the bound project. Desktop Agent sandboxes often
// cannot write the global VidBricks profile, while the host and its MCP can
// both resolve a project-local capability without sharing a system TEMP.
const locator=(root,ticket)=>path.join(root?path.join(root,'.vidbricks','turns'):path.join(stateDir,'turns'),hash(ticket)+'.json');
const temporaryLocator=(ticket)=>path.join(stateDir,'turn-locators',hash(ticket)+'.json');
const liveTickets=new Map();
const expired=()=>Error('此 VidBricks 任务已结束或不在当前用户环境中');
function projectTaskParent(root){
  let current=root;
  for(const part of ['.vidbricks','agent-turns']){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(stat?.isSymbolicLink())throw Error('任务目录不能经过符号链接');
    if(stat&&!stat.isDirectory())throw Error('任务目录不是文件夹');
    if(!stat)fs.mkdirSync(current,{mode:0o700});
  }
  fs.chmodSync(current,0o700);
  return current;
}
export function createInvitation(root,{storage='project'}={}){
  root=fs.realpathSync(root);
  const ticket=randomUUID(),file=locator(root,ticket),global=locator(undefined,ticket);
  // Temporary handoffs must not leave a VidBricks locator directory inside a
  // raw free-creation workspace. The global locator is still private to this
  // user and studioTask can resolve it through the live-ticket fallback.
  let primary=storage==='temp'?global:file;
  try{fs.mkdirSync(path.dirname(primary),{recursive:true,mode:0o700});}
  catch(error){
    // A read-only project cannot host the locator. Keep the task addressable
    // through the private user state directory, and use a temporary locator
    // only when that state directory is also unavailable.
    primary=storage==='temp'?temporaryLocator(ticket):global;
    try{fs.mkdirSync(path.dirname(primary),{recursive:true,mode:0o700});}
    catch{primary=temporaryLocator(ticket);}
    fs.mkdirSync(path.dirname(primary),{recursive:true,mode:0o700});
  }
  // Native clients launched by a desktop app can be sandboxed to the bound
  // project. Keep their task channel in the project so the external Agent and
  // the host see the same files. The handoff mode may still use the system
  // temporary directory because the user explicitly opens that path in the
  // target client.
  const parents=[];
  if(storage!=='temp')try{parents.push(projectTaskParent(root));}catch{}
  const location=privateTempDirectory('vidbricks-turn-',parents);
  try{
    const folder=fs.realpathSync(location);
    const {dev,ino}=fs.lstatSync(folder);
    const record=JSON.stringify({folder,dev,ino,project:project(root)});
    try{fs.writeFileSync(primary,record,{mode:0o600,flag:'wx'});}
    catch(error){
      if(storage!=='temp'||primary!==global)throw error;
      primary=temporaryLocator(ticket);
      fs.mkdirSync(path.dirname(primary),{recursive:true,mode:0o700});
      fs.writeFileSync(primary,record,{mode:0o600,flag:'wx'});
    }
    let globalFile=storage==='temp'&&primary===global?primary:undefined;
    if(storage!=='temp')try{
      fs.mkdirSync(path.dirname(global),{recursive:true,mode:0o700});
      fs.writeFileSync(global,record,{mode:0o600,flag:'wx'});
      globalFile=global;
    }catch{/* The project-local locator remains authoritative in restricted sandboxes. */}
    liveTickets.set(ticket,{file:primary,global:globalFile,record});
    return {ticket,folder,forget(){
      for(const candidate of new Set([file,primary,globalFile]))
        if(candidate&&fs.lstatSync(candidate,{throwIfNoEntry:false})?.isFile()&&fs.readFileSync(candidate,'utf8')===record)fs.unlinkSync(candidate);
      liveTickets.delete(ticket);
    }};
  }catch(error){fs.rmSync(location,{recursive:true,force:true});throw error;}
}
export async function studioTask({ticket,tool,args},signal,root){
  if(root)root=fs.realpathSync(root);
  let file=locator(root,ticket),info=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!info?.isFile()){
    const live=liveTickets.get(ticket);
    const fallback=live?.file??locator(undefined,ticket);
    if(fallback!==file){file=fallback;info=fs.lstatSync(file,{throwIfNoEntry:false});}
  }
  if(!info?.isFile()||info.nlink!==1||info.size>65536)throw expired();
  const {folder,dev,ino,project:owner}=JSON.parse(fs.readFileSync(file,'utf8'));
  if(typeof folder!=='string'||!path.isAbsolute(folder)||!/^vidbricks-turn-[a-zA-Z0-9]{6}$/.test(path.basename(folder)))throw expired();
  const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
  if(!stat?.isDirectory()||stat.ino!==ino||stat.dev!==dev)throw expired();
  if(root&&owner!==project(root))throw Error('任务不属于当前绑定的工程');
  const result=await exchange(folder,tool,args,signal,false);
  // MCP clients may have no filesystem access. Transport the same pixels or
  // audio as the CLI, without disclosing a host path or opening arbitrary files.
  result.content=result.content.map(row=>{
    if(!row.file)return row;
    const {file,...data}=row;
    if(!/^[0-9a-f]{64}\.(png|jpg|mp3|wav|webp|bin)$/.test(file))throw Error('无效的任务媒体');
    const location=path.join(folder,file);
    if(!fs.lstatSync(location).isFile())throw Error('任务媒体不可用');
    const bytes=fs.readFileSync(location);
    if(!file.startsWith(hash(bytes)+'.'))throw Error('任务媒体已变化');
    return {...data,data:bytes.toString('base64')};
  });
  return result;
}
