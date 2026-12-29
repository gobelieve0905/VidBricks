import fs from 'node:fs';
import path from 'node:path';

const markerName='.session.json';
const processAlive=pid=>{
  if(!Number.isInteger(pid)||pid<=0)return false;
  try { process.kill(pid,0); return true; }
  catch(error) { return error?.code==='EPERM'; }
};

export function writeSessionMarker(directory,info={}) {
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const file=path.join(directory,markerName),temporary=file+'.tmp-'+process.pid;
  fs.writeFileSync(temporary,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString(),...info})+'\n',{mode:0o600});
  fs.renameSync(temporary,file);
  return file;
}

export function cleanupStaleSession(directory,{isAlive=processAlive}={}) {
  const marker=path.join(directory,markerName);
  let record;
  try { record=JSON.parse(fs.readFileSync(marker,'utf8')); }
  catch(error) {
    if(error?.code==='ENOENT')return false;
    fs.rmSync(directory,{recursive:true,force:true});
    return true;
  }
  if(isAlive(Number(record.pid)))return false;
  fs.rmSync(directory,{recursive:true,force:true});
  return true;
}

export function cleanupStaleSessions(parent,{isAlive=processAlive}={}) {
  if(!fs.existsSync(parent))return 0;
  let removed=0;
  for(const entry of fs.readdirSync(parent,{withFileTypes:true})) {
    if(!entry.isDirectory())continue;
    const directory=path.join(parent,entry.name),marker=path.join(directory,markerName);
    try {
      if(fs.existsSync(marker)&&cleanupStaleSession(directory,{isAlive}))removed++;
    } catch(error) { if(error?.code!=='ENOENT')throw error; }
  }
  return removed;
}

export function removeSessionMarker(directory) {
  fs.rmSync(path.join(directory,markerName),{force:true});
  try { fs.rmdirSync(directory); } catch(error) {
    if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error?.code))throw error;
  }
}
