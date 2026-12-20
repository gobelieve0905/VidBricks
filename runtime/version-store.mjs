import {isAssetPath} from '../src/content.mjs';
import {fileDigest} from './creation-baseline.mjs';
// Project-local history. The index is the sole publication point. Labels and
// pins are mutable; documents, source files and version descriptors are not.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import {localFolder,readLocal,snapshots,restore} from './trial.mjs';

const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const types=new Set(['save','named','protect','restore']);
const label=s=>typeof s==='string'&&s.length<=120&&!/[\x00-\x1f]/.test(s);
const bytes=value=>Buffer.from(JSON.stringify(value));
const sum=value=>hash(bytes(value));
export function location(root,folder){
  const dir=localFolder(root,'versions');
  if(!folder)return dir;
  const sub=path.join(dir,folder);
  if(!fs.existsSync(sub))fs.mkdirSync(sub,{mode:0o700});
  if(!fs.lstatSync(sub).isDirectory())throw Error('历史目录不可用');
  return sub;
}
export function versionFile(root,key){
  if(!digest(key))throw Error('历史文件标识无效');
  return path.join(location(root,'objects'),key);
}
export function historyPath(file){
  return isAssetPath(file)&&!/(^|\/)(?:node_modules|vendor|exports|auth|secrets?|credentials?|tokens?)(?:\/|\.|$)/i.test(file)&&
    (/^(?:vidbricks-project|vidbricks-refine|manual)\.json$/.test(file)||
    /^src\/.+\.[cm]?[jt]sx?$/i.test(file)||/^media\/.+\.(?:avif|gif|jpe?g|png|svg|webp|m4v|mov|mp4|webm|aac|flac|m4a|mp3|ogg|opus|wav|woff2?|ttf|otf)$/i.test(file));
}
export function checkedFile(root,file){
  if(!historyPath(file.path))throw Error('非法历史路径 '+file.path);
  const source=versionFile(root,file.digest);
  const stat=fs.lstatSync(source,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size!==file.size||fileDigest(source)!==file.digest)throw Error('历史文件缺失或损坏 '+file.path);
  return source;
}
const indexPath=root=>path.join(location(root),'index.json');
function index(root){
  let data;
  try{data=readLocal(indexPath(root));}catch{throw Error('历史索引损坏或无法读取，原文件已保留');}
  if(data===undefined)return {version:1,entries:[]};
  const {version,entries,checksum}=data??{};
  if(version!==1)throw Error('历史索引版本不受支持');
  if(data.pending&&data.pendingHash!==sum(data.pending))throw Error('历史清理记录损坏');
  if(!Array.isArray(entries)||checksum!==sum(entries)||new Set(entries.map(n=>n.id)).size!==entries.length||
     entries.some(n=>!uuid(n.id)||!digest(n.digest)||!types.has(n.source)||!label(n.name)||typeof n.pinned!=='boolean'))
    throw Error('历史索引损坏，原文件已保留');
  return data;
}
export function claim(lock){
  const temp=lock+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(temp,String(process.pid),{flag:'wx',mode:0o600});
    try{fs.linkSync(temp,lock);return;}catch(error){if(error.code!=='EEXIST')throw error;}
    const busy=()=>Error('历史正在写入，请稍后刷新');
    if(!fs.lstatSync(lock).isFile())throw busy();
    const pid=Number(fs.readFileSync(lock,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<1)throw busy();
    try{process.kill(pid,0);throw busy();}catch(error){if(error.code!=='ESRCH')throw busy();}
    // Only a confirmed dead writer can be reclaimed. Serialize competing reapers.
    const guard=lock+'.reap';
    fs.linkSync(temp,guard);
    try{
      if(!fs.lstatSync(lock).isFile()||fs.readFileSync(lock,'utf8')!==String(pid))throw busy();
      fs.unlinkSync(lock);
      fs.linkSync(temp,lock);
    }finally{fs.unlinkSync(guard);}
  }finally{fs.rmSync(temp,{force:true});}
}
export function lockedHistory(root,run){
  const lock=path.join(location(root),'write.lock');
  claim(lock);
  try{return run(index(root));}finally{fs.unlinkSync(lock);}
}
export function updateHistory(root,commit){
  return lockedHistory(root,data=>{
    const result=commit(data.entries,data);
    data.checksum=sum(data.entries);
    if(data.pending)data.pendingHash=sum(data.pending);
    if(bytes(data).length>10000000)throw Error('历史索引过大，请先清理未固定版本');
    saveJson(indexPath(root),data);
    return result;
  });
}

export const cleanupPending=root=>!!index(root).pending;
export function listVersions(root){
  return [...index(root).entries,...snapshots(root).map(({id,date,reason,digest})=>({
    id,date,name:reason,digest,source:'legacy',status:'document',pinned:false
  }))].sort((a,b)=>b.date.localeCompare(a.date));
}
export function editVersion(root,id,patch){
  if(!uuid(id)||!patch||Object.keys(patch).some(k=>!['name','pinned'].includes(k))||
    ('name'in patch&&(!label(patch.name)||!patch.name.trim()))||('pinned'in patch&&typeof patch.pinned!=='boolean'))
    throw Error('版本名称或固定状态无效');
  return updateHistory(root,entries=>{
    const entry=entries.find(n=>n.id===id);
    if(!entry)throw Error('仅可编辑已登记的历史版本');
    return Object.assign(entry,patch);
  });
}
export function publishVersion(root,{source,name,pinned=false,parent,restoredFrom,view,files,missing=[],runtimeVersion,revision}){
  if(!types.has(source)||!label(name)||typeof pinned!=='boolean'||runtimeVersion!==1||!digest(revision)||
    !Array.isArray(files)||!files.some(f=>f.path==='vidbricks-project.json')||!files.some(f=>f.path==='vidbricks-refine.json')||
    files.some(f=>!digest(f.digest)||!Number.isSafeInteger(f.size)||f.size<0)||new Set(files.map(f=>f.path)).size!==files.length)
    throw Error('历史文件清单无效');
  return updateHistory(root,entries=>{
    for(const ref of [parent,restoredFrom])if(ref!==undefined&&!entries.some(n=>n.id===ref))throw Error('来源版本已变化');
    for(const file of files)checkedFile(root,file);
    const id=randomUUID(),date=new Date().toISOString();
    const record={version:1,id,date,source,parent:parent??entries[0]?.id,restoredFrom,revision,runtimeVersion,files,missing,...(view?{view}:{})};
    const key=sum(record);
    const entry={id,date,source,parent:record.parent,restoredFrom,name,pinned,digest:key,status:missing.length?'incomplete':'complete'};
    const target=path.join(location(root,'records'),id+'.json');
    const data=bytes(record);
    if(data.length>16000000)throw Error('历史文件清单过大');
    fs.writeFileSync(target,data,{flag:'wx',mode:0o600});
    if(hash(fs.readFileSync(target))!==key)throw Error('历史记录校验失败');
    entries.unshift(entry);
    return entry;
  });
}
export function readVersion(root,id){
  if(!uuid(id))throw Error('版本 ID 无效');
  const entry=index(root).entries.find(n=>n.id===id);
  if(!entry)return {status:'document',doc:restore(root,id)};
  return recordFor(root,entry);
}
export function recordFor(root,entry){
  const {id}=entry;
  let record;
  try{record=readLocal(path.join(location(root,'records'),id+'.json'));}
  catch{throw Error('版本清单损坏或无法读取');}
  if(!record||record.version!==1||record.runtimeVersion!==1||record.id!==id||sum(record)!==entry.digest||
    record.parent!==entry.parent||record.source!==entry.source)throw Error('版本清单缺失、损坏或不兼容');
  return {...record,status:entry.status};
}
