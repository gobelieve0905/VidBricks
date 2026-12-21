// Generated WAVs use the same pending-asset protocol as restored media.
// A window, a job and an editor can run in different processes. Only pass
// opaque project-bound handles over IPC; never accept a path from a peer.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../src/files.mjs';
import {stateDir} from '../src/state.mjs';
import {assetFile,pendingAsset,stageAsset,withPendingAssets} from '../src/content-project.mjs';
import {isAssetPath} from '../src/content.mjs';
import {dependencies} from './version-files.mjs';

const generated=/^Media\/VB-(?:music|sfx)-([a-f0-9]{24})\.wav$/;
const keyOf=(m,name)=>(m.publicDir??'public')+'/'+name;
const base=root=>{
  const real=fs.realpathSync(root);
  return path.join(stateDir,'pending-sounds',hash(process.platform==='win32'?real.toLowerCase():real));
};
function validate(name,bytes,digest=hash(bytes)){
  if(generated.exec(name)?.[1]!==digest.slice(0,24)||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')
    throw Error('无法确认工作稿的声音文件 '+name);
  return digest;
}
function store(root,name,bytes){
  const digest=validate(name,bytes),id=randomUUID();
  const dir=path.join(base(root),id),location=path.join(dir,digest);
  fs.mkdirSync(path.dirname(dir),{recursive:true,mode:0o700});
  fs.mkdirSync(dir,{mode:0o700});
  const identity=fs.lstatSync(dir);
  const own=()=>{
    const current=fs.lstatSync(dir,{throwIfNoEntry:false});
    return current?.isDirectory()&&current.dev===identity.dev&&current.ino===identity.ino;
  };
  function release(){
    if(!own())return;
    const entry=fs.lstatSync(location,{throwIfNoEntry:false});
    if(entry?.isFile())fs.unlinkSync(location);
    try{fs.rmdirSync(dir);}catch{/* preserve unknown files */}
  }
  try{fs.writeFileSync(location,bytes,{flag:'wx',mode:0o600});}
  catch(error){release();throw error;}
  const resolve=()=>{
    if(!own()||!fs.lstatSync(location,{throwIfNoEntry:false})?.isFile())throw Error('暂存的声音文件已失效');
    return location;
  };
  resolve.ticket={id,name,digest,size:bytes.length};
  return {resolve,release};
}

export function draftSounds(root,doc,authored){
  const result=new Map();
  for(const name of dependencies(doc.manifest,doc.values)){
    if(!generated.test(name))continue;
    const key=keyOf(doc.manifest,name);
    if(authored?.has(name))result.set(name,authored.get(name));
    else if(pendingAsset(root,key)&&!fs.existsSync(path.join(root,key)))
      result.set(name,fs.readFileSync(assetFile(root,key)));
  }
  return result;
}
export function stageSounds(root,doc,authored){
  return stageFiles(root,doc.manifest,draftSounds(root,doc,authored));
}
function stageFiles(root,manifest,sounds){
  const files=[];
  for(const [name,bytes] of sounds){
    const key=keyOf(manifest,name),digest=validate(name,bytes);
    if(!isAssetPath(key))throw Error('声音路径无效');
    if(pendingAsset(root,key)||fs.existsSync(path.join(root,key))){
      if(hash(fs.readFileSync(assetFile(root,key)))!==digest)throw Error('声音文件已变化，请重新预览 '+name);
    }else{
      const {resolve,release}=store(root,name,bytes);
      stageAsset(root,key,resolve,release);
    }
    files.push({name:path.posix.basename(name),kind:'audio',path:name});
  }
  return files;
}
export function soundTickets(root,doc){
  const tickets=[];
  for(const name of dependencies(doc.manifest,doc.values)){
    if(!generated.test(name))continue;
    const key=keyOf(doc.manifest,name);
    const ticket=pendingAsset(root,key)?.ticket;
    if(ticket&&!fs.existsSync(path.join(root,key)))tickets.push(ticket);
  }
  return tickets.length?tickets:undefined;
}
export function transferSounds(root,doc,sounds){
  const rows=[];
  const release=()=>{for(const row of rows)row.release();};
  try{
    if(sounds?.size)for(const [name,bytes] of draftSounds(root,doc,sounds)){
      if(sounds.has(name))rows.push(store(root,name,bytes));
    }
    return {tickets:rows.length?rows.map(row=>row.resolve.ticket):undefined,release};
  }catch(error){release();throw error;}
}
function load(root,manifest,tickets){
  const names=new Set();
  return tickets.map(({id,name,digest,size})=>{
    const key=keyOf(manifest,name);
    if(!isAssetPath(key)||names.has(name)||!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(digest)||
       generated.exec(name)?.[1]!==digest.slice(0,24))throw Error('无效的工作稿音频');
    names.add(name);
    const dir=path.join(base(root),id),file=path.join(dir,digest);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.nlink!==1||stat.size!==size||!fs.lstatSync(dir).isDirectory())throw Error('工作稿音频不可用');
    const bytes=fs.readFileSync(file);
    if(validate(name,bytes)!==digest)throw Error('工作稿音频已变化');
    if(fs.existsSync(path.join(root,key))&&hash(fs.readFileSync(assetFile(root,key)))!==digest)
      throw Error('声音文件已变化，请重新预览 '+name);
    return {key,name,bytes,resolve:()=>file};
  });
}
export function receiveSounds(root,manifest,tickets){
  const entries=load(root,manifest,tickets);
  // The sender owns the transport copy and can discard it upon acknowledgement.
  return stageFiles(root,manifest,entries.map(({name,bytes})=>[name,bytes]));
}
export function withSoundTickets(root,manifest,tickets,run){
  if(!tickets?.length)return run();
  const rows=load(root,manifest,tickets);
  return withPendingAssets(root,rows.map(({key,resolve})=>[key,resolve]),run);
}
