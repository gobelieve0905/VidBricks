import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {toolCache} from './prepare.mjs';
import path from 'node:path';

// The signed app carries a native helper. Development CLI builds go to a
// user-owned cache, even when the CLI lives in a read-only installation.
export function macEncoder() {
  const packaged=path.join(import.meta.dirname,'encode-stream');
  if(fs.statSync(packaged,{throwIfNoEntry:false})?.isFile())return packaged;
  const swift=path.join(import.meta.dirname,'encode.swift');
  const digest=createHash('sha256').update(fs.readFileSync(swift)).digest('hex').slice(0,20);
  const cache=toolCache();
  const encoder=path.join(cache,'encode-stream-'+process.arch+'-'+digest);
  if(!fs.existsSync(encoder)){
    fs.mkdirSync(cache,{recursive:true,mode:0o700});
    const tmp=fs.mkdtempSync(path.join(cache,'compile-'));
    try{
      const binary=path.join(tmp,'encode');
      execFileSync('/usr/bin/swiftc',['-O',swift,'-o',binary],{timeout:120000});
      fs.renameSync(binary,encoder);
    }finally{fs.rmSync(tmp,{recursive:true,force:true});}
  }
  return encoder;
}
