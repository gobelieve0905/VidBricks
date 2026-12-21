import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {stateDir} from './state.mjs';
import {hash} from './files.mjs';
import {exchange} from './agent-tool.mjs';

// A native client can access one task by invitation. There is deliberately
// no discovery of other pending turns, conversation IDs or prompt history.
export const taskDescription='Use only with a current VidBricks invitation. Call a tool on that exact unsaved draft. tool: request (user brief and attachments), list, help with args.name, studio_selection, or a listed tool with its args. The user accepts changes in the editor.';
export const taskFields={ticket:z.string().uuid(),tool:z.string(),args:z.record(z.string(),z.unknown()).optional()};
function project(root){
  const name=fs.realpathSync(root);
  return hash(process.platform==='win32'?name.toLowerCase():name);
}
// Native terminal sandboxes commonly allow temporary files but not app
// settings. Keep only a private locator in the host profile. In particular,
// an MCP launched with a different TEMP must still find the same turn.
const locator=ticket=>path.join(stateDir,'turns',hash(ticket)+'.json');
const expired=()=>Error('此 VidBricks 任务已结束或不在当前用户环境中');
export function createInvitation(root){
  const ticket=randomUUID(),file=locator(ticket);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const location=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-turn-'));
  try{
    const folder=fs.realpathSync(location);
    const {dev,ino}=fs.lstatSync(folder);
    const record=JSON.stringify({folder,dev,ino,project:project(root)});
    fs.writeFileSync(file,record,{mode:0o600,flag:'wx'});
    return {ticket,folder,forget(){
      if(fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()&&fs.readFileSync(file,'utf8')===record)fs.unlinkSync(file);
    }};
  }catch(error){fs.rmSync(location,{recursive:true,force:true});throw error;}
}
export async function studioTask({ticket,tool,args},signal,root){
  const file=locator(ticket);
  const info=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!info?.isFile()||info.nlink!==1||info.size>65536)throw expired();
  const {folder,dev,ino,project:owner}=JSON.parse(fs.readFileSync(file,'utf8'));
  if(typeof folder!=='string'||!path.isAbsolute(folder)||!/^vidbricks-turn-[a-zA-Z0-9]{6}$/.test(path.basename(folder)))throw expired();
  const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
  if(!stat?.isDirectory()||stat.ino!==ino||stat.dev!==dev)throw expired();
  if(root&&owner!==project(root))throw Error('任务不属于当前绑定的工程');
  const result=await exchange(folder,tool,args,signal);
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
