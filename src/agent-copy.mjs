import fs from 'node:fs';
import path from 'node:path';
import {workspaceFiles} from './agent-workspace-view.mjs';
import {bindingPath,lockSession} from './agent-sessions.mjs';
import {saveJson,readJson} from './files.mjs';
import {same} from './changes.mjs';

// Keep a stable native cwd for resume. The editor owns the originals. A
// fresh mount cannot reuse a script-modified input from the preceding run.
export function prepareAgentCopy(root,{id,doc,session,signal,report}){
  const parent=path.dirname(bindingPath(root,id,session));
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  const slot=session?bindingPath(root,id,session)+'.native':fs.mkdtempSync(path.join(parent,'private-'));
  const release=lockSession('copy:'+slot);
  const cwd=path.join(slot,'work');
  const close=()=>{try{if(!session)fs.rmSync(slot,{recursive:true,force:true});}finally{release();}};
  try{
    fs.mkdirSync(slot,{recursive:true,mode:0o700});
    if(!fs.lstatSync(slot).isDirectory())throw Error('工作副本位置无效');
    const next=fs.mkdtempSync(path.join(slot,'mount-'));
    try{
      const documents=['vidbricks-project.json','vidbricks-refine.json'];
      const inputs=new Set(documents);
      const mount=(base,file)=>{
        const source=path.join(base,file.path),dest=path.join(next,file.path);
        try{
          if(!fs.lstatSync(source).isFile()||fs.realpathSync(source)!==path.join(fs.realpathSync(base),file.path))
            throw Error('挂载路径已变化，请重试');
          fs.mkdirSync(path.dirname(dest),{recursive:true});
          fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
        }catch(error){
          if(!['EPERM','EACCES','ENOENT'].includes(error.code))throw error;
          report?.({phase:'mountUnavailable',path:file.path,issue:error.code});
        }
      };
      for(const file of workspaceFiles(root)){
        signal?.throwIfAborted();
        if(documents.includes(file.path))continue;
        if(file.issue){report?.({phase:'mountUnavailable',path:file.path,issue:file.issue});continue;}
        inputs.add(file.path);
        mount(root,file);
      }
      // Preserve new scripts at their relative paths. Never reclassify a
      // deleted project input as a private file on the next mount.
      const index=path.join(slot,'mounted.json');
      const tracked=fs.lstatSync(index,{throwIfNoEntry:false})?.isFile()?new Set(readJson(index)):null;
      if(fs.lstatSync(cwd,{throwIfNoEntry:false})?.isDirectory()){
        for(const file of workspaceFiles(cwd)){
          signal?.throwIfAborted();
          if(file.issue||documents.includes(file.path)||
             (tracked?tracked.has(file.path):!file.path.startsWith('work/')))continue;
          if(inputs.has(file.path)||fs.existsSync(path.join(next,file.path))){
            report?.({phase:'mountUnavailable',path:file.path,issue:'project-collision'});
            continue;
          }
          const stat=fs.lstatSync(path.join(cwd,file.path));
          if(stat.nlink!==1)continue;
          try{mount(cwd,file);}
          catch(error){
            if(!['ENOTDIR','EEXIST','EISDIR'].includes(error.code))throw error;
            report?.({phase:'mountUnavailable',path:file.path,issue:'project-collision'});
          }
        }
      }
      saveJson(path.join(next,documents[0]),doc.manifest);
      saveJson(path.join(next,documents[1]),doc.values);
      // Host checkpoints contain interrupted writes too. Keep the most recent
      // complete directory intact while switching the active mount.
      const prior=path.join(slot,'previous');
      if(fs.existsSync(cwd)){
        if(!fs.lstatSync(cwd).isDirectory())throw Error('工作副本已被替换');
        if(fs.existsSync(prior))fs.rmSync(prior,{recursive:true,force:true});
        fs.renameSync(cwd,prior);
      }
      try{fs.renameSync(next,cwd);}catch(error){
        if(fs.existsSync(prior)&&!fs.existsSync(cwd))fs.renameSync(prior,cwd);
        throw error;
      }
      saveJson(index,[...inputs]);
      const changed=()=>{
        if(!fs.lstatSync(cwd).isDirectory())throw Error('工作副本已被替换');
        const [manifest,values]=documents.map(name=>{
          const file=path.join(cwd,name);
          if(!fs.lstatSync(file).isFile())throw Error('工作副本文件无效');
          return readJson(file);
        });
        if(!same(manifest,doc.manifest)||!same(values,doc.values))return {manifest,values};
      };
      return {cwd,changed,inputs,close};
    }catch(error){fs.rmSync(next,{recursive:true,force:true});throw error;}
  }catch(error){close();throw error;}
}
