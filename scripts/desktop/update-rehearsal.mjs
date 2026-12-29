// Only run on disposable hosted runners. No update override ships with the app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {checkVersions,digest,redirect,serveCandidate} from './update-fixture.mjs';

const {RUNNER_TEMP,GITHUB_REPOSITORY,CANDIDATE_TAG:tag,PREVIOUS_TAG:previous}=process.env;
assert.equal(process.env.HOSTED_ENVIRONMENT,'github-hosted');
if(process.env.GITHUB_EVENT_NAME==='push')assert.equal(process.env.GITHUB_REF,'refs/tags/'+tag);
else assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
checkVersions(previous,tag);
const win=process.platform==='win32';
const root=fs.mkdtempSync(path.join(RUNNER_TEMP,'upgrade-'));
const folder=path.join(root,'旧版 工程');
const app=path.join(root,win?'Installed':'VidBricks.app');
const resources=win?app:path.join(app,'Contents/Resources');
const exe=path.join(app,win?'VidBricks.exe':'Contents/MacOS/VidBricks');
const node=path.join(resources,win?'runtime/node.exe':'runtime/node');
const assetName=(version,suffix)=>'VidBricks-'+version.slice(1)+'-'+suffix;
const file=path.resolve('releases',assetName(tag,win?'win-x64-Setup.exe':'mac-arm64.dmg'));
const oldName=assetName(previous,win?'win-x64-Setup.exe':'mac-arm64.zip');
const archive=path.join(root,oldName);
const run=(cmd,args,options={})=>execFileSync(cmd,args,{encoding:'utf8',timeout:240000,...options});
const gh=(...args)=>run('gh',args);
const old=JSON.parse(gh('api','repos/'+GITHUB_REPOSITORY+'/releases/tags/'+previous));
assert(!old.draft&&!old.prerelease&&old.tag_name===previous);
const asset=old.assets.find(a=>a.name===oldName);
assert(asset?.digest);
gh('release','download',previous,'--pattern',oldName,'--dir',root);
delete process.env.GH_TOKEN;
assert.equal(digest(archive),asset.digest);
console.log('Verified previous release:',oldName,asset.digest);
const originalHome=process.env.HOME||os.homedir();
const originalAppData=process.env.APPDATA;
const rendererCache=process.env.VIDBRICKS_TOOL_CACHE||path.join(win
  ?(process.env.LOCALAPPDATA||path.join(originalHome,'AppData','Local'))
  :path.join(originalHome,'Library','Caches'),'VidBricks','tools');
const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:path.join(root,'Roaming'),
  LOCALAPPDATA:path.join(root,'Local'),VIDBRICKS_HOME:path.join(root,'state'),
  VIDBRICKS_TOOL_CACHE:rendererCache,VIDBRICKS_WORKSPACE_TRANSPORT:'loopback',
  VIDBRICKS_SYSTEM_PI:'off',npm_config_offline:'true'};
if(win){
  const folders='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
  const shellFolders='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders';
  for(const [key,type] of [[folders,'REG_EXPAND_SZ'],[shellFolders,'REG_SZ']])
    for(const [name,value] of [['AppData',env.APPDATA],['Local AppData',env.LOCALAPPDATA]])
      run('reg.exe',['add',key,'/v',name,'/t',type,'/d',value,'/f']);
}
const version=()=>JSON.parse(fs.readFileSync(path.join(resources,'agent/package.json'))).version;
const portable=path.join(RUNNER_TEMP,'解压 测试',win?'VidBricks.exe':'VidBricks.app/Contents/MacOS/VidBricks');
async function stopDaemon(){
  for(let attempt=0;;attempt++){
    try{
      run(node,['agent/bin.mjs','stop'],{cwd:resources,env,timeout:20000});
      return;
    }catch(error){
      if(attempt>=4||!String(error.stderr??'').includes('编辑器'))throw error;
      await delay(1000);
    }
  }
}

async function project(mode,dir){
  const child=spawn(node,['workspace.mjs',mode,dir],{cwd:resources,env,stdio:['pipe','pipe','inherit'],timeout:150000});
  const done=once(child,'exit');
  let ready=false;
  try{
    for await(const line of createInterface({input:child.stdout})){
      const msg=JSON.parse(line);
      if(msg.error)throw Error(msg.error);
      if(msg.legacyChoice){
        assert(msg.canStop,'旧版工作区无法交接');
        child.stdin.write('stop\n');
        continue;
      }
      if(!msg.ready)continue;
      const url=new URL(msg.ready);
      assert.equal(url.hostname,'127.0.0.1');
      const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
      assert(response.ok);
      assert.match(await response.text(),/id="workspace"/);
      ready=true;
      break;
    }
  }finally{
    child.stdin.end();
    const [code,signal]=await done;
    assert(code===0||(ready&&signal==='SIGTERM'),`旧版工作区关闭异常：${signal??code}`);
  }
  assert(ready,'编辑器未就绪 '+mode);
  await stopDaemon();
  await delay(1000);
  console.log(version(),mode,path.basename(dir),'OK');
}

function buildProbe(origin){
  const dir=win?'windows':'macos';
  const files=run('git',['ls-tree','-r','--name-only',previous,dir]).trim().split('\n')
    .filter(f=>f.endsWith(win?'.cs':'.swift'));
  const inputs=files.map(f=>{
    let source=run('git',['show',previous+':'+f]);
    if(f===(win?'windows/Updates.cs':'macos/Studio.swift'))source=redirect(source,win,origin);
    const target=path.join(root,path.basename(f));
    fs.writeFileSync(target,source,{flag:'wx'});
    return target;
  });
  if(win){
    run(path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
      ['/nologo','/target:winexe','/platform:x64','/codepage:65001','/out:'+exe,
       '/reference:Accessibility.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll',
       '/reference:System.Web.Extensions.dll','/reference:System.Net.Http.dll',...inputs],{stdio:'inherit'});
  }else{
    run('swiftc',['-parse-as-library','-swift-version','5','-target','arm64-apple-macosx13.0',...inputs,'-o',exe]);
    run('codesign',['--force','--sign','-',app]);
    run('swiftc',['scripts/desktop/update-window.swift','-o',path.join(root,'observe')]);
  }
}

if(win){
  run(archive,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/DIR='+app]);
}else{
  run('ditto',['-x','-k',archive,root]);
  run('codesign',['--verify','--deep','--strict',app]);
}
assert.equal('v'+version(),previous);
await project('new',folder);
const manifest=path.join(folder,'vidbricks-project.json');
const media=path.join(folder,'用户素材.svg');
fs.writeFileSync(media,'<svg xmlns="http://www.w3.org/2000/svg"><circle r="9"/></svg>');
const before=[manifest,media].map(digest);
const server=await serveCandidate(file,tag,GITHUB_REPOSITORY);
try{
  buildProbe(server.origin);
  if(win){
    const settings=JSON.stringify({language:'en',autoUpdate:true,recent:[folder]});
    const roots=[env.APPDATA,originalAppData].filter(Boolean);
    for(const rootDir of new Set(roots)){
      const file=path.join(rootDir,'VidBricks/settings.json');
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,settings);
    }
  }else{
    run('defaults',['write','com.vidbricks.app','recent','-array',folder]);
    run('defaults',['write','com.vidbricks.app','vidbricks.language','-string','en']);
  }
  const client=spawn(exe,win?[]:['-automaticUpdates','YES'],{env,stdio:'ignore',timeout:210000});
  const [code,signal]=await once(client,'exit');
  assert(code===0||signal==='SIGTERM','旧客户端未正常交接安装');
  assert(server.requests.includes('latest')&&server.requests.includes('package'),'未通过旧客户端检查并下载更新');
  const expected=digest(portable);
  for(let i=0;i<180;i++){
    try{if(digest(exe)===expected&&'v'+version()===tag)break;}catch{}
    await delay(1000);
  }
  assert.equal('v'+version(),tag);
  assert.equal(digest(exe),expected);
  if(win){
    run('pwsh',['-NoProfile','-File','scripts/desktop/update-window.ps1',exe,folder],{stdio:'inherit'});
  }else{
    run(path.join(root,'observe'),[app],{stdio:'inherit'});
    run('codesign',['--verify','--deep','--strict',app]);
    assert(run('defaults',['read','com.vidbricks.app','recent']).includes(path.basename(root)));
    assert.equal(run('defaults',['read','com.vidbricks.app','vidbricks.language']).trim(),'en');
  }
  assert.deepEqual([manifest,media].map(digest),before);
  await project('open',folder);
  assert.equal(digest(media),before[1]);
  await project('new',path.join(root,'新版 工程'));
  fs.appendFileSync(env.GITHUB_STEP_SUMMARY,'### '+env.RUNNER_OS+' · '+previous+' → '+tag+
    '\n全新安装及启动、旧版更新代码下载与安装（本地模拟发布源）、自动重启、偏好和素材保留、旧工程重开与新建通过。\n');
}finally{server.close();}
