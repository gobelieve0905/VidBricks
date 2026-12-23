import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {resolveWorkspacePath,workspaceFiles} from './agent-workspace-view.mjs';
import {revision} from './author-history.mjs';

// Only the isolated mount participates. Project inputs and links never
// become writable aliases of scratch files, even on a case-insensitive disk.
export function nativeWorkFiles({cwd,inputs},limits,report,checked){
  const root=fs.realpathSync(cwd);
  const key=name=>name.normalize('NFC').toLowerCase();
  const reserved=new Set([...inputs].map(key));
  const resolve=name=>{
    if(!fs.lstatSync(root).isDirectory()||!name.startsWith('work/')||reserved.has(key(name)))
      throw Error('工作文件与工程输入冲突 '+name);
    const file=resolveWorkspacePath(root,name);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(stat&&(stat.nlink!==1||stat.size>limits.fileBytes))throw Error('文件有其他硬链接或超过工作区容量 '+name);
    return {file,stat};
  };
  const stamp=s=>[s.dev,s.ino,s.size,s.ctimeMs,s.mtimeMs].join('/');
  const known=new Map();
  function read(name){
    const {file,stat}=resolve(name);
    if(!stat)return;
    const prior=known.get(name);
    if(prior?.stamp===stamp(stat))return prior.data;
    const data=fs.readFileSync(file);
    if(stamp(resolve(name).stat)!==stamp(stat))throw Error('原生文件正在写入 '+name);
    known.set(name,{data,stamp:stamp(stat)});
    return data;
  }
  function publish(before,after){
    const changes=[];
    for(const name of new Set([...before.keys(),...after.keys()])){
      const old=before.get(name),data=after.get(name);
      if(old===data)continue;
      const disk=read(name);
      if(data&&disk?.equals(data))continue;
      if(disk!==old&&!(old&&disk&&revision(old)===revision(disk)))throw Error('原生文件已变化，请重新读取 '+name);
      changes.push({name,data,old});
    }
    for(const {name,data,old} of changes){
      const {file}=resolve(name);
      if(!data){fs.unlinkSync(file);known.delete(name);continue;}
      fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
      if(!old)fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
      else{
        const temp=file+'.'+randomUUID()+'.tmp';
        try{
          fs.writeFileSync(temp,data,{flag:'wx',mode:0o600});
          if(!read(name)?.equals(old))throw Error('原生文件已变化，请重新读取 '+name);
          fs.renameSync(temp,file);
        }finally{fs.rmSync(temp,{force:true});}
      }
      known.set(name,{data,stamp:stamp(resolve(name).stat)});
    }
  }
  function discover(files){
    const dir=path.join(root,'work');
    if(!fs.lstatSync(root).isDirectory()||!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return [];
    const changed=[];
    let bytes=[...files.values()].reduce((n,data)=>n+data.length,0),count=files.size;
    for(const row of workspaceFiles(dir)){
      const name='work/'+row.path;
      if(reserved.has(key(name)))continue;
      try{
        checked(name);
        const delta=row.bytes-(files.get(name)?.length??0);
        if(row.issue||row.bytes>limits.fileBytes||bytes+delta>limits.totalBytes||!files.has(name)&&count>=limits.files)
          throw Error(row.issue??'工作区容量不足，请分批导入');
        const data=read(name);
        if(!data||files.get(name)?.equals(data))continue;
        bytes+=delta;
        if(!files.has(name))count++;
        changed.push([name,data]);
      }catch(error){
        if(files.has(name))throw error;
        report?.({phase:'mountUnavailable',path:name,issue:error.message});
      }
    }
    return changed;
  }
  return {publish,discover};
}
