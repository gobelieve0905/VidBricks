import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {saveJson,hash} from '../src/files.mjs';
import {localFolder,readLocal} from './trial.mjs';
import {claim} from './version-store.mjs';
import {noteChange,validateNotes} from './src/notes.mjs';

function read(root){
  for(const name of ['.vidbricks','.vidbricks/notes']){
    const stat=fs.lstatSync(path.join(root,name),{throwIfNoEntry:false});
    if(!stat)return {version:1,revision:0,items:[]};
    if(!stat.isDirectory())throw Error('批注目录不可用');
  }
  const data=readLocal(path.join(root,'.vidbricks/notes/index.json'));
  if(data===undefined)return {version:1,revision:0,items:[]};
  const {checksum,...state}=data;
  if(hash(JSON.stringify(state))!==checksum)throw Error('批注记录损坏，工程未改动');
  return validateNotes(state);
}
export function notes(root,body){
  if(body.action==='list')return read(root);
  const dir=localFolder(root,'notes'),lock=path.join(dir,'write.lock');
  claim(lock);
  try{
    const state=read(root);
    if(body.sequence!==state.revision)throw Error('另一窗口已更新批注，请重新读取');
    const next=noteChange(state,body,randomUUID);
    if(Buffer.byteLength(JSON.stringify(next,null,2))>15000000)throw Error('批注数据过大');
    saveJson(path.join(dir,'index.json'),{...next,checksum:hash(JSON.stringify(next))});
    return next;
  }finally{fs.unlinkSync(lock);}
}
