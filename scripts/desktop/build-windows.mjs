import {copyLegacyFixture} from '../../runtime/test/legacy-fixture.mjs';
import {legacyEngine} from '../../src/legacy-identity.mjs';
// Build the x64 Windows folder in a clean stage. The same steps run on
// Windows and on a host with a compatible C# 5 compiler for cross-checks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {distribute} from './distribution.mjs';
import {testTag,stampArchive} from './test-package.mjs';
import {displayVersion} from '../../runtime/build-identity.mjs';
import {installerFiles} from './windows-files.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const {name,version}=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
const win=process.platform==='win32';
const cs=process.env.VIDBRICKS_CSC||(win?path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'):'csc');
const tar=win?path.join(process.env.SystemRoot,'System32/tar.exe'):'/usr/bin/tar';
const dest=path.resolve(process.env.VIDBRICKS_OUTPUT||path.join(root,'releases'));
const base='VidBricks-'+version+'-win-x64',portable=base+'-Portable.zip',cli=name+'-'+version+'.tgz';
const run=(command,args,cwd=root,env=process.env)=>execFileSync(command,args,{cwd,env,stdio:'inherit',windowsHide:true});
const node=(args,cwd,env)=>run(process.execPath,args,cwd,env);
const copy=(a,b)=>fs.copyFileSync(a,b,fs.constants.COPYFILE_EXCL);
const build=(output,...args)=>run(cs,['/nologo','/codepage:65001','/langversion:5','/optimize+','/platform:x64','/out:'+output,
  '/win32icon:'+path.join(root,'windows','Studio.ico'),'/win32manifest:'+path.join(root,'windows','Studio.manifest'),'/reference:System.Windows.Forms.dll',
  '/reference:Accessibility.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.Net.Http.dll',
  ...args,...['Studio','Theme','Workspace','Dialogs','Updates','WebView2Host'].map(n=>path.join(root,'windows',n+'.cs'))]);

// Reuse the original PNG in the ICO. This avoids GDI scaling the wrong
// icon representation at fractional DPI.
function extractLogo(folder) {
  const icon=fs.readFileSync(path.join(folder,'Studio.ico'));
  for(let i=0;i<icon.readUInt16LE(4);i++){
    const offset=6+16*i;
    if(icon[offset]||icon[offset+1])continue;
    const start=icon.readUInt32LE(offset+12);
    const png=icon.subarray(start,start+icon.readUInt32LE(offset+8));
    assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[256,256]);
    fs.writeFileSync(path.join(folder,'Studio.png'),png,{flag:'wx'});
    return;
  }
  throw Error('Studio.ico 缺少原始 256 像素图标');
}

fs.mkdirSync(dest,{recursive:true});
for(const item of [base,portable,cli])assert(!fs.existsSync(path.join(dest,item)),'已有同名输出 '+item+'，请指定新的 VIDBRICKS_OUTPUT');
const manifest='windows-files.iss';
assert(!fs.existsSync(path.join(dest,manifest)),'Windows 安装清单已存在');
const stage=fs.mkdtempSync(path.join(dest,'.win-'));
const app=path.join(stage,base);
try {
  const agent=path.join(app,'agent'),standard=path.join(app,'standard');
  fs.mkdirSync(agent,{recursive:true});
  await distribute(app,'win-x64');
  const npmCli=path.join(app,'npm/bin/npm-cli.js');
  const npm=(args,cwd,extra={})=>node([npmCli,...args,'--ignore-scripts','--no-audit','--no-fund'],cwd,{...process.env,...extra});
  npm(['pack','--silent'],root,{npm_config_pack_destination:stage});
  stampArchive(path.join(stage,cli));
  copy(path.join(stage,cli),path.join(app,'agent.tgz'));
  run(tar,['-xf','agent.tgz','-C','agent','--strip-components=1'],app);
  copy(path.join(root,'package-lock.json'),path.join(agent,'package-lock.json'));
  for(const item of ['macos/workspace.mjs','macos/project-cli.mjs','assets/vidbricks-icon.svg','windows/studio-agent.cmd',
    'windows/Studio.cmd','windows/Studio.ps1','windows/Studio.vbs','windows/Studio.ico'])
    copy(path.join(root,item),path.join(app,path.basename(item)));
  extractLogo(app);
  copy(path.join(root,'windows/Studio.cmd'),path.join(app,'VidBricks.cmd'));
  // Ship the managed WebView2 host and the x64 loader with the executable.
  // The Evergreen runtime remains a Windows component and is checked when
  // the embedded editor initializes. No external browser is launched.
  for(const name of ['Microsoft.Web.WebView2.WinForms.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll','NOTICE.txt','LICENSE.txt','VERSION.txt'])
    copy(path.join(root,'windows','webview2',name),path.join(app,name));
  const metadata=path.join(stage,'Version.cs');
  fs.writeFileSync(metadata,`using System.Reflection;
[assembly: AssemblyTitle("VidBricks")]
[assembly: AssemblyProduct("VidBricks")]
[assembly: AssemblyVersion("${version}.0")]
[assembly: AssemblyFileVersion("${version}.0")]
[assembly: AssemblyInformationalVersion("${displayVersion({version,testTag:testTag()})}")]
`);
  build(path.join(app,'VidBricks.exe'),'/target:winexe',metadata);
  if(win&&process.env.GITHUB_ACTIONS==='true'){
    const test=path.join(stage,'tests');
    fs.mkdirSync(test);
    for(const item of ['Studio.ico','Studio.png'])copy(path.join(app,item),path.join(test,item));
    const smoke=path.join(test,'LibrarySmoke.exe');
    build(smoke,'/target:exe','/main:LibrarySmoke',metadata,path.join(root,'test','windows-library.cs'));
    run(smoke,[process.env.RUNNER_TEMP]);
  }
  const install=folder=>npm(['ci','--prefer-offline','--os=win32','--cpu=x64','--bin-links=false'],folder);
  install(agent);
  node([path.join(agent,'bin.mjs'),'init',standard,'--package',path.join(app,'agent.tgz')]);
  install(standard);
  // No POSIX symlinks or machine-specific paths inside a portable ZIP.
  const bin=path.join(standard,'node_modules/.bin');
  fs.mkdirSync(bin,{recursive:true});
  const cmd='@echo off\r\nsetlocal\r\nnode.exe "%~dp0..\\'+name+'\\bin.mjs" %*\r\nexit /b %errorlevel%\r\n';
  fs.writeFileSync(path.join(bin,'vidbricks.cmd'),cmd,{flag:'wx'});
  for(const dir of [agent,standard]){
    assert(fs.statSync(path.join(dir,'node_modules/@esbuild/win32-x64/esbuild.exe')).isFile());
    for(const item of [legacyEngine,'@'+legacyEngine,'@earendil-works/pi-coding-agent'])
      assert(!fs.existsSync(path.join(dir,'node_modules',item)),item);
    const native=fs.readdirSync(path.join(dir,'node_modules/@esbuild'));
    assert.deepEqual(native,['win32-x64']);
  }
  node(['scripts/desktop/notices.mjs',app,'win-x64']);
  // Exercise the actual embedded WebView2 editor on the Windows CI runner.
  // Keep both the executable and disposable project outside the final archive.
  if(win&&(process.env.GITHUB_ACTIONS==='true'||process.env.VIDBRICKS_WEBVIEW2_SMOKE==='1')){
    const smoke=path.join(app,'WebView2Smoke.exe');
    const project=path.join(stage,'webview2-project');
    try {
      fs.cpSync(path.join(root,'starter'),project,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
      build(smoke,'/target:exe','/main:WebView2Smoke',metadata,path.join(root,'test','windows-webview2-smoke.cs'));
      run(smoke,[project]);
    } finally {
      fs.rmSync(smoke,{force:true,maxRetries:3});
      fs.rmSync(project,{recursive:true,force:true,maxRetries:3});
    }
  }
  // Exercise the actual C# to Node entry point with the bundled runtime.
  // Keep the test executable out of both the archive and the installer.
  if(win&&process.env.GITHUB_ACTIONS==='true'){
    const worker=path.join(app,'WorkspaceSmoke.exe');
    try {
      build(worker,'/target:exe','/main:WorkspaceSmoke',path.join(root,'test','windows-workspace.cs'));
      const original=path.join(stage,'previous-project');
      copyLegacyFixture(original);
      run(worker,[original]);
    } finally {fs.rmSync(worker,{force:true,maxRetries:3});}
  }
  installerFiles(app,path.join(stage,manifest));
  const entries=fs.readdirSync(app).sort();
  if(win)run(tar,['-a','-cf','..\\'+portable,...entries],app);
  else run('/usr/bin/zip',['-qXr','../'+portable,...entries],app,{...process.env,COPYFILE_DISABLE:'1'});
  for(const item of [cli,portable,base,manifest])fs.renameSync(path.join(stage,item),path.join(dest,item));
  console.log('Windows x64 ·',path.join(dest,portable));
} finally {
  fs.rmSync(stage,{recursive:true,force:true,maxRetries:5});
}
