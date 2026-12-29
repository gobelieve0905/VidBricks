import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {copyStarter} from './starter-fixture.mjs';

test('桌面文件通道协议可驱动编辑器页面和请求',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-desktop-file-'));
  const state=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-desktop-state-'));
  copyStarter(root);
  t.after(()=>{fs.rmSync(root,{recursive:true,force:true});fs.rmSync(state,{recursive:true,force:true});});
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bin.mjs',import.meta.url)),'studio','--file','--desktop-file','--no-open'],{
    cwd:root,env:{...process.env,VIDBRICKS_HOME:state,VIDBRICKS_LANGUAGE:'en',VIDBRICKS_SYSTEM_PI:'off'},stdio:['pipe','pipe','pipe']
  });
  t.after(()=>{if(child.exitCode===null)child.kill();});
  const lines=createInterface({input:child.stdout});
  const errors=[];child.stderr.on('data',data=>errors.push(data.toString()));
  const queue=[];
  lines.on('line',line=>queue.push(line));
  const next=async()=>{
    for(;;){if(queue.length)return queue.shift();await new Promise(resolve=>setTimeout(resolve,20));}
  };
  const first=await next();
  assert.match(first,/^VidBricks file-bearer: /,errors.join(''));
  const request=(id,url,body)=>{
    child.stdin.write(JSON.stringify({id,method:body?'POST':'GET',url,headers:body?{'content-type':'application/json'}:{},...(body?{body:Buffer.from(body).toString('base64')}: {})})+'\n');
  };
  request('page','/');
  const page=JSON.parse((await next()).slice('VidBricks file-response: '.length));
  assert.equal(page.id,'page');assert.equal(page.status,200);
  assert.match(Buffer.from(page.body,'base64').toString('utf8'),/id="workspace"/);
  request('session','/editor-session');
  const session=JSON.parse((await next()).slice('VidBricks file-response: '.length));
  assert.equal(session.status,200);
  child.stdin.end();
  const [code]=await once(child,'exit');
  assert.equal(code,0,errors.join(''));
});
