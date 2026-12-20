import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,sourceText,saveJson} from '../src/files.mjs';
import {lockedHistory,location,updateHistory,recordFor,versionFile} from './version-store.mjs';
import {fileDigest} from './creation-baseline.mjs';

// A reader may outlive a single HTTP request, including undoable drafts.
function pin(root,id){
  const file=path.join(location(root,'active'),randomUUID());
  fs.writeFileSync(file,JSON.stringify({pid:process.pid,id}),{flag:'wx'});
  return ()=>fs.rmSync(file,{force:true});
}
export function lease(root,id){
  return lockedHistory(root,data=>{
    if(id!=='write'&&!data.entries.some(e=>e.id===id))throw Error('版本不存在');
    return pin(root,id);
  });
}
// Read the history index once, keeping the existing per-version lease format.
export function holdVersions(root,points){
  const ids=new Set(),leases=[];
  const release=()=>{for(const close of leases)close();};
  if(points.length){
    try{
      lockedHistory(root,data=>{
        const available=new Set(data.entries.map(e=>e.id));
        for(const id of points)if(available.has(id)){
          leases.push(pin(root,id));
          ids.add(id);
        }
      });
    }catch(error){release();throw error;}
  }
  return {ids,release};
}
function active(root){
  const dir=location(root,'active'),ids=new Set();
  for(const key of fs.readdirSync(dir)){
    if(!/^[a-f0-9-]{36}$/.test(key))continue;
    const file=path.join(dir,key);
    if(!fs.lstatSync(file).isFile())throw Error('历史任务记录异常');
    const {pid,id}=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('历史任务记录异常');
    try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH'){fs.unlinkSync(file);continue;}}
    ids.add(id);
  }
  return ids;
}
function inventory(root,entries){
  const refs=new Map(),records=new Map();
  for(const entry of entries){
    const record=recordFor(root,entry);
    records.set(entry.id,record);
    for(const file of record.files){
      if(!refs.has(file.digest))refs.set(file.digest,new Set());
      refs.get(file.digest).add(entry.id);
    }
  }
  return {refs,records};
}
const recordPath=(root,id)=>path.join(location(root,'records'),id+'.json');
const size=file=>fs.lstatSync(file,{throwIfNoEntry:false})?.size??0;
function measure(root,data,id){
  const {entries}=data;
  const entry=entries.find(e=>e.id===id);
  if(!entry||entry.pinned)throw Error('版本不存在或已固定');
  if(entries.find(e=>['save','restore'].includes(e.source))===entry)throw Error('保留最近一次正式保存');
  const tasks=active(root);
  if(tasks.has(id)||tasks.has('write'))throw Error('历史正在使用，请在任务或草稿关闭后清理');
  const {refs}=inventory(root,entries);
  let total=0,shared=0,reclaim=size(recordPath(root,id));
  const keys=[];
  for(const [key,owners] of refs){
    const bytes=size(versionFile(root,key));
    total+=bytes;
    if(owners.size>1)shared+=bytes;
    else if(owners.has(id)){keys.push(key);reclaim+=bytes;}
  }
  for(const e of entries)total+=size(recordPath(root,e.id));
  const token=hash(JSON.stringify([entries,total,shared,reclaim,sourceText(root,'vidbricks-project.json'),sourceText(root,'vidbricks-refine.json')]));
  return {total,shared,reclaim,token,keys,digest:entry.digest};
}
export function usage(root,id){
  const {total,shared,reclaim,token}=lockedHistory(root,data=>measure(root,data,id));
  return {total,shared,reclaim,token};
}

// Only unlink objects from an explicit deletion journal. Never sweep unknown
// files or originals, even when publication was interrupted.
export function resumeCleanup(root){
  return lockedHistory(root,data=>{
    if(!data.pending)return;
    const {id,keys,digest}=data.pending;
    if(!/^[a-f0-9-]{36}$/.test(id)||!Array.isArray(keys)||data.entries.some(e=>e.id===id))throw Error('清理记录异常');
    const busy=active(root);if(busy.has('write')||busy.has(id))throw Error('历史任务结束后可继续清理');
    const {refs}=inventory(root,data.entries);
    function remove(file,expected){
      const stat=fs.lstatSync(file,{throwIfNoEntry:false});
      if(!stat)return;
      if(!stat.isFile()||fileDigest(file)!==expected)throw Error('历史内容已变化，已暂停清理');
      fs.unlinkSync(file);
    }
    for(const key of keys)if(!refs.has(key))remove(versionFile(root,key),key);
    remove(recordPath(root,id),digest);
    delete data.pending;delete data.pendingHash;
    saveJson(path.join(location(root),'index.json'),data);
  });
}
export function cleanup(root,id,token){
  resumeCleanup(root);
  updateHistory(root,(entries,data)=>{
    if(data.pending)throw Error('请先继续上次清理');
    const result=measure(root,data,id);
    if(result.token!==token)throw Error('历史或工程已变化，请重新核对可回收量');
    data.pending={id,digest:result.digest,keys:result.keys};
    entries.splice(entries.findIndex(e=>e.id===id),1);
    (data.deleted??=[]).push({id,digest:result.digest});
  });
  resumeCleanup(root);
}
