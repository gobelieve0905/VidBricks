import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from './files.mjs';

// All revisions point at immutable bytes, including the version of a module
// used by the generator. The draft itself remains solely in the host.
const MiB=1024*1024;
export const historyLimits=Object.freeze({checkpoints:12,extraBytes:48*MiB});
const backupLimit=272*MiB;
export const emptyState=()=>({files:new Map(),origins:new Map(),applied:new Map(),history:[]});
const hashes=new WeakMap();
export function revision(data){
  if(!hashes.has(data))hashes.set(data,hash(data));
  return hashes.get(data);
}
export function checkpoint(state,label,sceneRevision,automatic=false){
  const {files,origins,script,last}=state;
  return {id:randomUUID(),label,sceneRevision,automatic,files,origins,script,last};
}
export const describe=({id,label,sceneRevision,automatic,files,last})=>({
  id,label,sceneRevision,automatic,files:files.size,language:last?.language,code:last?.code
});
export function retain(state){
  // Count newly retained content only once, even if a large file is part
  // of several experiments. Favor named checkpoints over automatic ones.
  const seen=new Set(),kept=new Set();
  let remaining=historyLimits.extraBytes;
  for(const data of state.files.values())seen.add(revision(data));
  for(const item of [...state.history].sort((a,b)=>Number(a.automatic)-Number(b.automatic))){
    if(kept.size>=historyLimits.checkpoints)break;
    const extra=new Map();
    for(const data of item.files.values())if(!seen.has(revision(data)))extra.set(revision(data),data.length);
    let bytes=Buffer.byteLength(item.script??'')+Buffer.byteLength(JSON.stringify(item.last??null));
    for(const size of extra.values())bytes+=size;
    if(bytes>remaining)continue;
    remaining-=bytes;
    kept.add(item);
    for(const key of extra.keys())seen.add(key);
  }
  return state.history.filter(item=>kept.has(item));
}

export function persist(file,state){
  if(!file)return;
  const blobs=new Map(),records=[],ids=new Map(),sources=new Map();
  const intern=value=>{
    if(!value)return null;
    if(!ids.has(value)){ids.set(value,records.length);records.push(value);}
    return ids.get(value);
  };
  // A batch may create thousands of outputs from one set of source files.
  // Store that set, and the drawing hashes, once rather than once per path.
  const source=origin=>{
    if(!origin)return null;
    if(!sources.has(origin))sources.set(origin,intern({...origin,base:intern(origin.base),
      initial:intern(origin.initial),inputs:intern(origin.inputs)}));
    return sources.get(origin);
  };
  const snapshot=({files,origins,last,script})=>({
    entries:Array.from(files,([key,data])=>{
      const id=revision(data);
      if(!blobs.has(id))blobs.set(id,data.toString('base64'));
      return [key,id,source(origins.get(key))];
    }),script:intern(script),last:intern(last)
  });
  const current=snapshot(state);
  const history=state.history.map(item=>({...describe(item),...snapshot(item)}));
  const data={version:2,current,history,records,blobs:[...blobs],applied:[...state.applied]};
  // Refuse oversized metadata before replacing a recoverable record.
  let size=Buffer.byteLength(JSON.stringify({...data,blobs:[]}));
  for(const value of blobs.values())size+=value.length+80;
  if(size>backupLimit)throw Error('工作区记录过大，请整理实验文件再试');
  saveJson(file,data,0);
}

export function readState(file,verify){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  const state=emptyState();
  if(!stat)return state;
  if(!stat.isFile()||stat.nlink!==1||stat.size>backupLimit)throw Error('工作区记录不可用');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(data.version===1&&Array.isArray(data.entries)){
    state.files=new Map(data.entries.map(([key,value])=>[key,Buffer.from(value,'base64')]));
    verify(state.files);
    return state; // Unknown origins require comparison before promotion.
  }
  if(data.version!==2||!Array.isArray(data.history)||data.history.length>historyLimits.checkpoints||
     !Array.isArray(data.records)||!Array.isArray(data.blobs))throw Error('工作区记录版本无效');
  const blobs=new Map();
  for(const [key,text] of data.blobs){
    const bytes=Buffer.from(text,'base64');
    if(revision(bytes)!==key)throw Error('工作区版本内容已变化');
    blobs.set(key,bytes);
  }
  const record=id=>{
    if(id==null)return;
    if(!Number.isSafeInteger(id)||id<0||id>=data.records.length)throw Error('工作区索引无效');
    return data.records[id];
  };
  const sources=new Map();
  const source=id=>{
    if(!sources.has(id)){
      const row=record(id);
      sources.set(id,{...row,base:record(row.base),initial:record(row.initial),inputs:record(row.inputs)});
    }
    return sources.get(id);
  };
  const snapshot=item=>{
    const files=new Map(),origins=new Map();
    for(const [key,id,origin] of item.entries){
      if(!blobs.has(id)||files.has(key))throw Error('工作区文件版本丢失或重复');
      files.set(key,blobs.get(id));
      if(origin!=null)origins.set(key,source(origin));
    }
    verify(files);
    return {files,origins,script:record(item.script),last:record(item.last)};
  };
  state.history=data.history.map(item=>({...item,...snapshot(item)}));
  state.applied=new Map(data.applied);
  return Object.assign(state,snapshot(data.current));
}

export function diffText(before,after){
  if(before===after)return {identical:true};
  let start=0,end=0;
  const length=Math.min(before.length,after.length);
  while(start<length&&before[start]===after[start])start++;
  while(end<length-start&&before.at(-1-end)===after.at(-1-end))end++;
  const excerpt=s=>s.slice(Math.max(0,start-60),Math.min(s.length-end+60,start+520));
  return {offset:start,before:excerpt(before),after:excerpt(after),
    removed:before.length-start-end,added:after.length-start-end};
}
export function diffFiles(before,after,path){
  if(path&&!before.has(path)&&!after.has(path))throw Error('两个版本中都没有这个文件');
  const changes=[];
  for(const name of path?[path]:new Set([...before.keys(),...after.keys()])){
    const old=before.get(name),next=after.get(name);
    if(old&&next&&revision(old)===revision(next))continue;
    const row={path:name,before:old&&revision(old),after:next&&revision(next)};
    if(path&&old&&next){
      try{
        const decoder=new TextDecoder('utf-8',{fatal:true});
        row.diff=diffText(decoder.decode(old),decoder.decode(next));
      }catch{/* Binary files still have a comparable digest. */}
    }
    changes.push(row);
  }
  return changes;
}
