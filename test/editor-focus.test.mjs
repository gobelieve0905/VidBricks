import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('工程库切回原标签页，区分多个工程和失效会话',{skip:process.platform!=='darwin'},()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-focus-'));
  try{
    const out=path.join(dir,'check');
    const cache=path.join(dir,'module-cache');
    fs.mkdirSync(cache);
    execFileSync('swiftc',['-Xcc','-fmodules-cache-path='+cache,'-parse-as-library','macos/EditorFocus.swift','test/editor-focus.swift','-o',out]);
    execFileSync(out,[]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
