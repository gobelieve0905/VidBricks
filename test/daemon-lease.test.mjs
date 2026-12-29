import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

test('最后一个应用租约释放后 daemon 自动退出并清理标记',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-daemon-lease-'));
  const state=path.join(root,'state');fs.mkdirSync(state);
  const reserve=net.createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const env={...process.env,HOME:root,USERPROFILE:root,VIDBRICKS_HOME:state,VIDBRICKS_PORT:String(port)};
  const child=spawn(process.execPath,['src/daemon.mjs'],{cwd:path.resolve(import.meta.dirname,'..'),env,stdio:['ignore','ignore','inherit']});
  t.after(()=>{if(child.exitCode===null)child.kill();fs.rmSync(root,{recursive:true,force:true});});
  const marker=path.join(state,'daemon.json');
  for(let i=0;i<100&&!fs.existsSync(marker);i++)await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(fs.existsSync(marker),true);
  const info=JSON.parse(fs.readFileSync(marker,'utf8'));
  const post=async(body)=>{
    const response=await fetch(`http://127.0.0.1:${info.port}/admin/lease`,{method:'POST',headers:{Authorization:`Bearer ${info.token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  const acquired=await post({action:'acquire',pid:process.pid});
  assert.equal(acquired.status,200);assert.match(acquired.data.token,/^[a-f0-9]{64}$/);
  const released=await post({action:'release',lease:acquired.data.token,pid:process.pid});
  assert.equal(released.status,200);
  const [code]=await once(child,'exit');
  assert.equal(code,0);assert.equal(fs.existsSync(marker),false);
});

test('启动新 daemon 前清理已退出进程留下的文件通道',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-daemon-stale-'));
  const state=path.join(root,'state'),bridge=path.join(state,'daemon-bridge');fs.mkdirSync(bridge,{recursive:true});
  fs.writeFileSync(path.join(bridge,'orphan.json'),'残留');
  fs.writeFileSync(path.join(state,'daemon.json'),JSON.stringify({pid:2147483647,token:'a'.repeat(64),directory:bridge}));
  const reserve=net.createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const env={...process.env,HOME:root,USERPROFILE:root,VIDBRICKS_HOME:state,VIDBRICKS_PORT:String(port)};
  const script="import {daemon,stage} from './src/daemon-client.mjs';const info=await daemon();console.log(info.pid);await stage(info,'stop');";
  const child=spawn(process.execPath,['--input-type=module','-e',script],{cwd:path.resolve(import.meta.dirname,'..'),env,stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null)child.kill();fs.rmSync(root,{recursive:true,force:true});});
  const [code]=await once(child,'exit');
  assert.equal(code,0);assert.equal(fs.existsSync(bridge),false);
});

test('内部编辑器绑定可通过 daemon 文件回退传递 Agent 同步',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-daemon-internal-'));
  const project=path.join(root,'project'),state=path.join(root,'state');
  fs.cpSync(new URL('../starter',import.meta.url),project,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  fs.mkdirSync(state);
  const reserve=net.createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const env={...process.env,HOME:root,USERPROFILE:root,VIDBRICKS_HOME:state,VIDBRICKS_PORT:String(port)};
  const child=spawn(process.execPath,['src/daemon.mjs'],{cwd:path.resolve(import.meta.dirname,'..'),env,stdio:['ignore','ignore','inherit']});
  t.after(()=>{if(child.exitCode===null)child.kill();fs.rmSync(root,{recursive:true,force:true});});
  const marker=path.join(state,'daemon.json');
  for(let i=0;i<100&&!fs.existsSync(marker);i++)await new Promise(resolve=>setTimeout(resolve,50));
  const info=JSON.parse(fs.readFileSync(marker,'utf8'));
  const headers={Authorization:`Bearer ${info.token}`,'Content-Type':'application/json'};
  const post=async(pathname,body)=>{const response=await fetch(`http://127.0.0.1:${info.port}${pathname}`,{method:'POST',headers,body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
  const lease=await post('/admin/lease',{action:'acquire',pid:process.pid});
  const binding=await post('/admin/register',{root:project,args:[],port:0,internal:true,lease:lease.data.token});
  assert.equal(binding.status,200);
  const studioToken=new URL(binding.data.url).hash.slice(1).split('=')[1];
  const sync=await post('/admin/agent-sync',{studioToken,body:{windowId:'00000000-0000-4000-8000-000000000000',composition:'LayeredScene'}});
  assert.equal(sync.status,200);assert.deepEqual(sync.data,{});
  await post('/admin/unregister',{token:studioToken});
  await post('/admin/lease',{action:'release',lease:lease.data.token,pid:process.pid});
  await once(child,'exit');
});
