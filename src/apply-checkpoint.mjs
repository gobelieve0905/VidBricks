import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,saveJson} from './files.mjs';
import {readWorkspace} from './project-workspace.mjs';

// Every apply entry point takes a checkpoint before it mutates the project.
// Runtime projects use the normal version history so the editor can restore
// the checkpoint. Source-only projects get a small project-local file backup.
const checkpointRoot='.vidbricks/apply-checkpoints';

function relativeFile(root,name){
  if(typeof name!=='string'||!name||name.includes('\\')||name.includes('\0')||path.isAbsolute(name))
    throw Error('应用检查点路径无效');
  const normalized=path.posix.normalize(name);
  if(normalized==='.'||normalized==='..'||normalized.startsWith('../')||normalized.includes('/../'))
    throw Error('应用检查点路径越界');
  let current=root;
  for(const [index,part] of normalized.split('/').entries()){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(stat?.isSymbolicLink())throw Error('应用检查点不经过符号链接');
    if(stat&&index<normalized.split('/').length-1&&!stat.isDirectory())throw Error('应用检查点父路径无效');
  }
  return {name:normalized,file:current};
}

function runtimeDocument(root){
  const source=readWorkspace(root,'vidbricks-project.json');
  if(!source)return null;
  let manifest;
  try{manifest=JSON.parse(source);}catch{return null;}
  if(manifest?.runtimeVersion!==1||manifest.entry!=='src/index.tsx')return null;
  const refine=readWorkspace(root,'vidbricks-refine.json');
  let values={};
  if(refine){try{values=JSON.parse(refine);}catch{throw Error('应用前无法读取精修数据，已停止应用');}}
  return {manifest,values};
}

function fileCheckpoint(root,paths,name,signal){
  const unique=[...new Set(paths??[])].map(item=>relativeFile(root,item));
  const id=randomUUID();
  const folder=path.join(root,checkpointRoot,id);
  fs.mkdirSync(path.join(folder,'files'),{recursive:true,mode:0o700});
  const files=[];
  try{
    for(const {name:file,file:source} of unique){
      signal?.throwIfAborted();
      const stat=fs.lstatSync(source,{throwIfNoEntry:false});
      if(stat&&!stat.isFile())throw Error('应用检查点只支持文件');
      const entry={path:file,exists:!!stat,size:stat?.size??0};
      if(stat){
        const destination=path.join(folder,'files',file);
        fs.mkdirSync(path.dirname(destination),{recursive:true,mode:0o700});
        fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
        entry.digest=hash(fs.readFileSync(destination));
      }
      files.push(entry);
    }
    const record={schema:'vidbricks.apply-checkpoint.v1',id,name,createdAt:new Date().toISOString(),files};
    saveJson(path.join(folder,'record.json'),record);
    return {kind:'files',id,name,status:'complete',path:path.posix.join(checkpointRoot,id),files:files.map(row=>row.path)};
  }catch(error){
    fs.rmSync(folder,{recursive:true,force:true});
    throw error;
  }
}

export async function captureApplyCheckpoint(root,{paths=[],name='Agent 应用前自动保存',signal,fast=false}={}){
  if(fast)return fileCheckpoint(root,paths,name,signal);
  const doc=runtimeDocument(root);
  if(doc){
    const {captureVersion}=await import('../runtime/version-files.mjs');
    const point=await captureVersion(root,doc,{source:'protect',name,signal});
    return {kind:'version',id:point.id,name:point.name,status:point.status};
  }
  return fileCheckpoint(root,paths,name,signal);
}
