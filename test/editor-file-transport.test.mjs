import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {startEditor} from '../runtime/editor.mjs';

test('编辑器在回环监听被拒绝时使用文件通道完成 GET、POST 和二进制读取',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-editor-file-'));
  fs.cpSync(new URL('../starter',import.meta.url),root,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const original=net.Server.prototype.listen;
  net.Server.prototype.listen=function(...args){
    if(args[1]==='127.0.0.1')throw Object.assign(Error('sandbox'),{code:'EPERM'});
    return original.apply(this,args);
  };
  let editor;
  try { editor=await startEditor({directory:root,hotfixes:{current:()=>undefined}}); }
  finally { net.Server.prototype.listen=original; }
  t.after(()=>editor.close());
  assert.equal(editor.transport,'file-bearer');
  assert.equal(editor.url,undefined);
  assert.ok(editor.directory&&editor.token);
  assert.ok(editor.browserPage&&editor.browserUrl.startsWith('file://'));
  const browserPage=fs.readFileSync(editor.browserPage,'utf8');
  assert.match(browserPage,/showDirectoryPicker/);
  assert.ok((browserPage.match(/\/editor-session/g)??[]).length>=1);
  const session=await editor.request({url:'/editor-session'});
  assert.equal(session.status,200);
  const key=session.headers['x-editor-session'];
  assert.match(key,/^[a-f0-9-]{36}$/);
  const job=await editor.request({url:'/job',headers:{'x-editor-session':key}});
  assert.equal(job.status,200);
  const data=await job.json();
  const notes=await editor.request({method:'POST',url:'/notes',headers:{'Content-Type':'application/json','X-Editor-Session':key},body:JSON.stringify({action:'list',version:data.version,revision:data.revision,id:data.scene.id})});
  assert.equal(notes.status,200);
  assert.deepEqual(await notes.json(),{version:1,revision:0,items:[]});
  const icon=await editor.request({url:'/icon.svg'});
  assert.equal(icon.status,200);
  assert.match((await icon.text()).slice(0,20),/<svg|<\?xml/);
  await editor.close();
  assert.equal(fs.existsSync(editor.directory),false);
});

test('编辑器显式文件模式不尝试回环监听',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-editor-file-explicit-'));
  fs.cpSync(new URL('../starter',import.meta.url),root,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const editor=await startEditor({directory:root,transport:'file-bearer',hotfixes:{current:()=>undefined}});
  t.after(()=>editor.close());
  assert.equal(editor.transport,'file-bearer');
  const response=await editor.request({url:'/version'});
  assert.equal(response.status,200);
  assert.equal((await response.json()).hotfix,0);
  await editor.close();
});

test('桌面编辑器使用内存消息通道而不创建请求响应目录',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-editor-desktop-'));
  fs.cpSync(new URL('../starter',import.meta.url),root,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const editor=await startEditor({directory:root,transport:'desktop',hotfixes:{current:()=>undefined}});
  t.after(()=>editor.close());
  assert.equal(editor.transport,'desktop');
  assert.ok(editor.browserPage&&fs.existsSync(editor.browserPage));
  assert.equal(fs.existsSync(path.join(editor.directory,'requests')),false);
  assert.equal(fs.existsSync(path.join(editor.directory,'responses')),false);
  const response=await editor.request({url:'/version'});
  assert.equal(response.status,200);
  await editor.close();
  assert.equal(fs.existsSync(editor.browserPage),false);
});
