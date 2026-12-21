import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {saveJson} from '../src/files.mjs';
import {bindingPath} from '../src/agent-sessions.mjs';
import {localFolder} from './trial.mjs';

// Recycle only VidBricks records. Never traverse, rename, fork, compact or
// delete an external client's files, even for a conversation from an old build.
export function recycleChat(directory,id,session,checkpoint,turns,commit,undo){
  const suffix='.'+randomUUID()+'.trash',moved=[];
  const trash=localFolder(directory,'chat-trash');
  const backup=path.join(trash,'messages'+suffix);
  let bytes=0;
  function move(file,target){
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
  saveJson(backup,turns);
  try{
    for(const end of ['','.checked','.origin','.work','.selection','.native'])
      bytes+=move(checkpoint+end,path.join(trash,'progress'+end+suffix));
    const pointer=bindingPath(directory,id,session);
    move(pointer,pointer+suffix);
    for(const end of ['.draft','.work'])bytes+=move(pointer+end,pointer+end+suffix);
    commit();
    undo?.push(rollback);
  }catch(error){rollback();throw error;}
  return bytes;
}
