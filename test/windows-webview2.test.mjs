import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileEditorHtml} from '../src/file-http-browser.mjs';

const root=path.resolve(import.meta.dirname,'..');

test('Windows 内置编辑器通过 WebView2 消息通道启动',()=>{
  const html=fileEditorHtml({token:'a'.repeat(64),claimEditor:'()=>true',script:'window.__editorReady=true;'});
  assert.match(html,/const webview=window\.chrome\?\.webview/);
  assert.match(html,/webview\.postMessage\(JSON\.stringify\(\{type:'fetch'/);
  assert.match(html,/async function connectEmbedded\(\)/);
  assert.match(html,/if\(webview\|\|embeddedScheme\)connectEmbedded\(\)/);
  const embedded=html.slice(html.indexOf('async function connectEmbedded'));
  assert.doesNotMatch(embedded,/showDirectoryPicker/);
  assert.match(embedded,/window\.fetch=nativeRequest/);
  assert.match(embedded,/__vidbricksAssetBlob/);
  assert.match(embedded,/HTMLImageElement\.prototype,'src'/);
});

test('Windows 构建随应用打包 WebView2 组件且不打开外部浏览器',()=>{
  const host=fs.readFileSync(path.join(root,'windows/WebView2Host.cs'),'utf8');
  const smoke=fs.readFileSync(path.join(root,'test/windows-webview2-smoke.cs'),'utf8');
  const build=fs.readFileSync(path.join(root,'scripts/desktop/build-windows.mjs'),'utf8');
  const audit=fs.readFileSync(path.join(root,'scripts/desktop/audit.mjs'),'utf8');
  const installer=fs.readFileSync(path.join(root,'windows/installer.iss'),'utf8');
  const studio=fs.readFileSync(path.join(root,'windows/Studio.cs'),'utf8');
  const workspaceSource=fs.readFileSync(path.join(root,'windows/Workspace.cs'),'utf8');
  const workspace=fs.readFileSync(path.join(root,'macos/workspace.mjs'),'utf8');
  for(const name of ['Microsoft.Web.WebView2.WinForms.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll'])
    assert.match(build,new RegExp(name.replaceAll('.','\\.')));
  for(const name of ['Microsoft.Web.WebView2.WinForms.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll'])
    assert.match(audit,new RegExp(name.replaceAll('.','\\.')));
  assert.match(build,/windows-webview2-smoke\.cs/);
  assert.match(build,/WebView2Smoke\.exe/);
  assert.match(build,/VIDBRICKS_WEBVIEW2_SMOKE/);
  assert.match(workspace,/--desktop-file/);
  assert.match(smoke,/WebView2Host\.RuntimeErrorMessage/);
  assert.match(smoke,/\[STAThread\]/);
  assert.match(smoke,/document\.querySelector\('#vidbricks-file-connect'\)/);
  assert.match(smoke,/Windows WebView2 smoke timed out after 90 seconds/);
  assert.match(smoke,/watchdog/);
  for(const name of ['Microsoft.Web.WebView2.WinForms.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll'])
    assert.match(installer,new RegExp(name.replaceAll('.','\\.')));
  for(const name of ['Microsoft.Web.WebView2.WinForms.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll'])
    assert.ok(fs.statSync(path.join(root,'windows/webview2',name)).size>1024,name+' 未随源码提供');
  assert.match(host,/Microsoft\.Web\.WebView2\.WinForms/);
  assert.match(host,/WebMessageReceived/);
  assert.match(host,/IsWebMessageEnabled/);
  assert.match(host,/GetMethods\(BindingFlags\.Instance\|BindingFlags\.Public\)/);
  assert.match(host,/PostWebMessageAsJson/);
  assert.match(host,/String\.IsNullOrEmpty\(worker\.FileTransportToken\)/);
  assert.match(host,/worker\.SendFileRequest\(message\)/);
  assert.match(host,/FileTransportToken/);
  assert.match(host,/requestId/);
  assert.match(host,/void ShowError[\s\S]*window\.Close\(\)/);
  assert.match(host,/CoreWebView2CreationProperties/);
  assert.match(host,/BrowserExecutableFolder/);
  assert.match(host,/VIDBRICKS_WEBVIEW2_BROWSER_EXECUTABLE_FOLDER/);
  assert.match(host,/UserDataFolder/);
  assert.match(host,/IsInPrivateModeEnabled/);
  assert.match(host,/CleanupStaleUserDataFolders/);
  assert.match(host,/RemoveUserDataFolder/);
  assert.match(host,/initializationTimer/);
  assert.match(host,/initialization timed out/);
  assert.doesNotMatch(host,/\?\./);
  assert.match(workspaceSource,/CreateJobObject/);
  assert.match(workspaceSource,/TerminateJobObject/);
  assert.match(workspaceSource,/JobObjectLimitKillOnJobClose/);
  assert.match(fs.readFileSync(path.join(root,'windows/webview2/VERSION.txt'),'utf8'),/1\.0\.2903\.40/);
  assert.match(studio,/WebView2Host\.Open\(this,worker,worker\.Url\)/);
  const embedded=studio.slice(studio.indexOf('void ShowStudio(Workspace worker)'));
  assert.match(embedded,/if\(worker!=null && !String\.IsNullOrEmpty\(worker\.FileTransportToken\)\)/);
  assert.match(embedded,/WebView2Host\.Open\(this,worker,worker\.Url\)/);
  assert.match(embedded,/worker\.Stop\(\)/);
});

test('Windows 桌面回包保留成功状态字段',()=>{
  const studio=fs.readFileSync(path.join(root,'bin.mjs'),'utf8');
  assert.match(studio,/reply\.ok=response\.ok/);
  assert.match(studio,/type==='cancel'/);
});

