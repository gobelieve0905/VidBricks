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
import {fileEditorHtml} from '../src/file-http-browser.mjs';
import {cleanupEditorSession} from '../macos/workspace.mjs';
import {readFileSync} from 'node:fs';

test('macOS WKWebView 使用非持久网页数据存储',()=>{
  const swift=readFileSync(new URL('../macos/Studio.swift',import.meta.url),'utf8');
  assert.match(swift,/websiteDataStore=WKWebsiteDataStore\.nonPersistent\(\)/);
});

test('macOS workspace 取消时终止带 IPC 的 active 子进程',()=>{
  const workspace=readFileSync(new URL('../macos/workspace.mjs',import.meta.url),'utf8');
  assert.match(workspace,/if \(active\.connected\) active\.disconnect\(\);\s*try \{ active\.kill\(\);/);
  assert.match(workspace,/stdio:output\?\['pipe','pipe','pipe','ipc'\]/);
  assert.match(workspace,/result\.signal/);
  assert.match(workspace,/编辑器进程在启动时被系统终止/);
});

test('便携包回归可显式使用回环传输完成导出对照',()=>{
  const workspace=readFileSync(new URL('../macos/workspace.mjs',import.meta.url),'utf8');
  assert.match(workspace,/VIDBRICKS_WORKSPACE_TRANSPORT!=='loopback'/);
  assert.match(workspace,/desktopFile\?\['--desktop-file'\]:\[\]/);
  const smoke=readFileSync(new URL('../macos/smoke.mjs',import.meta.url),'utf8');
  assert.match(smoke,/VIDBRICKS_WORKSPACE_TRANSPORT:'loopback'/);
  assert.match(smoke,/job\.endpoint==='\/__vidbricks_agent__'/);
  assert.doesNotMatch(smoke,/servicePort\?\?=/);
  assert.match(smoke,/job\.endpoint==='http:\/\/127\.0\.0\.1:'\+service\.port/);
  assert.match(smoke,/job\.endpoint\.startsWith\('\/'\)\?u\.origin\+job\.endpoint/);
});

test('回环编辑器使用编辑器令牌，桌面文件通道使用内部令牌',()=>{
  const bin=readFileSync(new URL('../bin.mjs',import.meta.url),'utf8');
  assert.match(bin,/url\.hash='vidbricks='\+\(desktopFile\?internalToken:studioToken\)/);
});

test('浏览器回归使用回环工作区通道',()=>{
  const session=readFileSync(new URL('../scripts/desktop/session.mjs',import.meta.url),'utf8');
  assert.match(session,/VIDBRICKS_WORKSPACE_TRANSPORT:'loopback'/);
});

test('macOS WKWebView 自定义地址自动进入内存通道',()=>{
  const html=fileEditorHtml({token:'a'.repeat(64),claimEditor:'()=>true',script:'window.__editorReady=true;'});
  assert.match(html,/location\.protocol==='vidbricks:'/);
  assert.match(html,/if\(webview\|\|embeddedScheme\)connectEmbedded\(\)/);
  assert.match(html,/return browserFetch\(input,options\)/);
});

test('桌面文件通道等待素材桥接完成后再解码图片',()=>{
  const html=fileEditorHtml({token:'a'.repeat(64),claimEditor:'()=>true',script:'window.__editorReady=true;'});
  assert.match(html,/const pendingSources=new WeakMap\(\)/);
  assert.match(html,/const originalImageDecode=HTMLImageElement\.prototype\.decode/);
  assert.match(html,/if\(pending\)await pending/);
  assert.match(html,/imagePlaceholder/);
  assert.match(html,/globalThis\.__vidbricksAssetReady=element=>pendingSources\.get\(element\)\?\?Promise\.resolve\(\)/);
  assert.equal((html.match(/patchSource\(HTMLImageElement\.prototype,'src',materialize\)/g)??[]).length,2);
  assert.doesNotMatch(html,/descriptor\.set\.call\(target,''\);void materialize/);
});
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

test('macOS 内置编辑器主动退出不进入启动失败状态',()=>{
  const swift=readFileSync(new URL('../macos/Studio.swift',import.meta.url),'utf8');
  const workspace=readFileSync(new URL('../macos/workspace.mjs',import.meta.url),'utf8');
  assert.match(swift,/var stopRequested: Bool \{ stopped \}/);
  assert.match(swift,/if w\.stopRequested \{[\s\S]*self\.failed = false[\s\S]*self\.status = ui\("工程已关闭。", "Project closed\."\)/);
  assert.match(workspace,/if\(ready && cancellation\.signal\.aborted && result\.signal==='SIGTERM'\)return;/);
});

test('宿主在编辑器进程退出后清理会话目录和文件桥接残留',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-editor-cleanup-'));
  const session=path.join(root,'.vidbricks','editor');
  try {
    fs.mkdirSync(path.join(session,'http-bridge','browser'),{recursive:true});
    fs.writeFileSync(path.join(session,'.session.json'),'失效会话');
    fs.writeFileSync(path.join(session,'http-bridge','browser','index.html'),'残留页面');
    assert.equal(cleanupEditorSession(root),true);
    assert.equal(fs.existsSync(session),false);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

test('macOS workspace 退出后清理编辑器会话目录',()=>{
  const workspace=readFileSync(new URL('../macos/workspace.mjs',import.meta.url),'utf8');
  assert.match(workspace,/export function cleanupEditorSession\(folder\)\{[\s\S]*path\.join\(folder,'\.vidbricks','editor'\)[\s\S]*fs\.rmSync/);
  assert.match(workspace,/clearTimeout\(timer\);\s*cleanupEditorSession\(folder\);\s*const code=result\.code/);
});
