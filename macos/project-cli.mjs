#!/usr/bin/env node
// Desktop editing never executes project code from node_modules. This entry is
// for an explicit local CLI invocation, including on a disconnected machine.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root=import.meta.dirname;
const archive=path.join(root,'runtime.tar.gz');
const target=path.join(root,'offline');
const entry=path.join(target,'node_modules/vidbricks/bin.mjs');
if(!fs.existsSync(entry)){
  const stage=fs.mkdtempSync(path.join(root,'.extract-'));
  try{
    const bytes=fs.readFileSync(archive);
    if(createHash('sha256').update(bytes).digest('hex')!=='__RUNTIME_SHA256__')
      throw Error('离线依赖校验失败，请重新安装工程依赖');
    const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'/usr/bin/tar';
    execFileSync(tar,['-xzf','-'],{cwd:stage,input:bytes,windowsHide:true});
    fs.renameSync(stage,target);
    // Only discard the verified, generated archive after atomic publication.
    if(fs.statSync(entry).isFile())fs.unlinkSync(archive);
  }catch(error){
    // Another CLI process may have finished the same installation first.
    if(!fs.existsSync(entry))throw error;
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
}
process.argv[1]=entry;
await import(pathToFileURL(entry).href);
