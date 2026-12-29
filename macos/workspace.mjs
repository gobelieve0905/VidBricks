import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';

const ui = (zh,en) => process.env.VIDBRICKS_LANGUAGE === 'en' ? en : zh;
const resources = path.dirname(fileURLToPath(import.meta.url));
const agent = path.join(resources,'agent/bin.mjs');
const archive = path.join(resources,'agent.tgz');
const npm = path.join(resources,'npm/bin/npm-cli.js');
const file = name => fs.statSync(name,{throwIfNoEntry:false})?.isFile() === true;
const send = data => process.stdout.write(JSON.stringify(data)+'\n');
const fail = message => {throw new Error(message)};
// The scanner belongs to this installation. Never resolve packages or scripts
// from an imported project's node_modules.
const source=file(agent)?'./agent/':'../';
const {scanProject,migrateProject}=await import(new URL(source+'src/migration.mjs',import.meta.url));
export function inspect(folder){
  if(!folder||!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())
    fail(ui('找不到工程文件夹，可能已移动。请重新选择。','Project folder not found. Select it again.'));
  const report=scanProject(folder);
  if(report.status==='blocked') {
    const details=report.issues.map(i=>[i.file,i.line,i.scene,i.object,i.message].filter(Boolean).join(' · '));
    fail(ui('无法打开工程，请检查工程清单和素材。','Cannot open project. Check the manifest and assets.')+'\n'+details.join('\n'));
  }
  return {composition:report.compositions[0].id,editable:true,install:false,
    migrate:report.status==='convertible',layers:report.compositions.reduce((n,c)=>n+c.ids.length,0)};
}
export function cleanupEditorSession(folder){
  if(!folder)return false;
  const directory=path.join(folder,'.vidbricks','editor');
  try {
    // This directory is reserved for the active editor bridge and marker.
    // Removing it recursively also clears bridge files left by a forced
    // SIGTERM before the agent's own supervisor can run.
    fs.rmSync(directory,{recursive:true,force:true});
    return true;
  } catch {
    return false;
  }
}
const base=path.join(resources,'standard');
// Windows has no APFS clone. Copy independent files concurrently, never link a
// writable project to the app or to another project's node_modules.
export async function copyWindowsRuntime(source,destination,progress,signal){
  const files=[];
  let pending=[''], failure;
  async function batch(items,operation){
    const iterator=items.values();
    async function worker(){
      for(const item of iterator){
        if(failure||signal.aborted)break;
        try{await operation(item)}catch(error){failure=error;break}
      }
    }
    // Drain in-flight writes before the caller removes the staging directory.
    await Promise.all(Array.from({length:Math.min(items.length,12)},worker));
    if(failure)throw failure;
    signal.throwIfAborted();
  }
  while(pending.length){
    const level=pending;
    pending=[];
    await batch(level,async dir=>{
      await fs.promises.mkdir(path.join(destination,dir));
      for(const entry of await fs.promises.readdir(path.join(source,dir),{withFileTypes:true})){
        const name=path.join(dir,entry.name);
        if(entry.isDirectory())pending.push(name);
        else if(entry.isFile())files.push(name);
        else fail(ui('内置依赖包含意外的链接或特殊文件，请重新安装应用。', 'Unexpected link or special file in bundled dependencies. Reinstall the app.'));
      }
    });
  }
  let copied=0, last=0;
  await batch(files,async name=>{
    await fs.promises.copyFile(path.join(source,name),path.join(destination,name),fs.constants.COPYFILE_EXCL);
    copied++;
    if(copied===files.length||Date.now()-last>=250){
      last=Date.now();
      progress(Math.floor(100*copied/files.length));
    }
  });
}
const cancellation=new AbortController();
function newCanvasSize(spec){
  if(spec===undefined||spec==='')return;
  if(typeof spec==='string'&&/^\d{3,4}x\d{3,4}$/.test(spec)){
    const [width,height]=spec.split('x').map(Number);
    if([width,height].every(n=>n>=128&&n<=4096&&n%2===0))return {width,height};
  }
  fail(ui('画布宽高须为 128–4096 之间的偶数。','Enter even dimensions from 128 to 4096 px.'));
}
export async function createFromTemplate(folder,spec,template=base){
  const size=newCanvasSize(spec);
  let created=false;
  try {
    send({progress:ui('正在创建空白工程…', 'Creating blank project…')});
    fs.mkdirSync(folder);
    created=true;
    // Archives may omit empty directories. Create them even on those installs.
    for(const dir of ['src','public'])fs.mkdirSync(path.join(folder,dir));
    for (const name of ['package.json','package-lock.json','vidbricks-project.json',
      'vidbricks-refine.json','vendor','README.md']) {
      cancellation.signal.throwIfAborted();
      await fs.promises.cp(path.join(template,name),path.join(folder,name),{recursive:true,errorOnExist:true,force:false});
    }
    if(size){
      const file=path.join(folder,'vidbricks-project.json');
      const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
      Object.assign(manifest.compositions[0],size);
      fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
    }
  } catch (error) {
    if(created){
      try { await fs.promises.rm(folder,{recursive:true,force:true}); }
      catch { /* Keep the original creation error visible. */ }
    }
    if (!created && error.code==='EEXIST') fail(ui('这个名称已被使用，请换个名字。不会覆盖原文件。', 'Name already in use. Choose another name. Existing files are unchanged.'));
    fail(ui(`创建工程失败：${error.message}`, `Cannot create project: ${error.message}`));
  }
}
// Carry an independent, compressed offline CLI. The desktop uses its own
// installation, so opening or rendering a project never expands this copy.
export async function compactRuntime(template,to,signal){
  const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'/usr/bin/tar';
  const cli=path.join(to,'vidbricks'),archive=path.join(cli,'runtime.tar.gz');
  await fs.promises.mkdir(cli,{recursive:true});
  // Pass non-ASCII paths only through Node's filesystem / cwd APIs.
  const child=spawn(tar,['-czf','-','node_modules'],{cwd:template,signal,windowsHide:true,
    stdio:['ignore','pipe','inherit'],env:{...process.env,COPYFILE_DISABLE:'1'}});
  const [code]=await Promise.all([
    once(child,'close').then(([status])=>status),
    pipeline(child.stdout,fs.createWriteStream(archive,{flags:'wx'}),{signal})
  ]);
  if(code!==0)throw Error('无法压缩离线依赖 '+code);
  const digest=createHash('sha256').update(await fs.promises.readFile(archive)).digest('hex');
  const loader=await fs.promises.readFile(path.join(resources,'project-cli.mjs'),'utf8');
  await fs.promises.writeFile(path.join(cli,'bin.mjs'),loader.replace('__RUNTIME_SHA256__',digest),{mode:0o755});
  const bin=path.join(to,'.bin');
  await fs.promises.mkdir(bin);
  const shim=process.platform==='win32'?'vidbricks.cmd':'vidbricks';
  await fs.promises.cp(path.join(template,'node_modules/.bin',shim),path.join(bin,shim),{verbatimSymlinks:true});
}
async function prepareCopy(folder) {
  send({progress:ui('正在准备内置依赖…','Preparing bundled dependencies…')});
  const stage=fs.mkdtempSync(path.join(folder,'.vidbricks-runtime-'));
  try {
    const from=path.join(base,'node_modules'),to=path.join(stage,'node_modules');
    if(process.env.VIDBRICKS_FULL_PROJECT_CLI!=='1'){
      try{
        await compactRuntime(base,to,cancellation.signal);
        cancellation.signal.throwIfAborted();
        fs.renameSync(to,path.join(folder,'node_modules'));
        send({progress:ui('离线命令行已就绪','Offline CLI ready'),percent:100});
        return;
      }catch(error){
        cancellation.signal.throwIfAborted();
        // A missing or incompatible system tar must not block project creation.
        if(!Number.isInteger(error.code)&&!['ENOENT','EACCES','EPERM','ENOSYS'].includes(error.code))throw error;
        await fs.promises.rm(to,{recursive:true,force:true});
      }
    }
    if(process.platform==='win32'){
      await copyWindowsRuntime(from,to,percent=>send({progress:ui('正在准备内置依赖','Preparing bundled dependencies'),percent}),cancellation.signal);
    } else {
      await fs.promises.cp(from,to,{recursive:true,verbatimSymlinks:true,mode:fs.constants.COPYFILE_FICLONE});
    }
    cancellation.signal.throwIfAborted();
    fs.renameSync(to,path.join(folder,'node_modules'));
  } finally {fs.rmSync(stage,{recursive:true,force:true});}
}
let active;
let activeInput;
let nativeFileInput;
function stopActive(){
  if (!active) return;
  // Windows terminates a process on SIGTERM without running its JS handlers.
  activeInput?.end();
  if (active.connected) active.disconnect();
  try { active.kill(); } catch { /* The child may have exited during disconnect. */ }
}
function run(root,args,output,notice){
  active=spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:output?['pipe','pipe','pipe','ipc']:['ignore','ignore','inherit'],env:{...process.env,PATH:[path.dirname(process.execPath),process.env.PATH].filter(Boolean).join(path.delimiter)}});
  activeInput=active.stdin;
  if(notice)active.on('message',notice);
  if(output)createInterface({input:active.stdout}).on('line',output);
  let stderr='';
  if(output)active.stderr.on('data',chunk=>{stderr=(stderr+String(chunk)).slice(-8192);});
  return once(active,'exit').then(([code,signal])=>{activeInput=undefined;active=null;return {code,signal,stderr};});
}
function enableNativeFileInput(){
  if(nativeFileInput)return;
  nativeFileInput=createInterface({input:process.stdin});
  nativeFileInput.on('line',line=>{if(activeInput?.writable)activeInput.write(line+'\n');});
}
async function main(){
  const [mode,folder,override]=process.argv.slice(2);
  if(mode==='identity'){
    const {buildIdentity,describeBuild}=await import(new URL(source+'runtime/build-identity.mjs',import.meta.url));
    const {hotfixStore}=await import(new URL(source+'runtime/hotfix.mjs',import.meta.url));
    return send({message:describeBuild(buildIdentity(),hotfixStore().status().sequence)});
  }
  if(mode==='hotfix'){
    const {hotfixCommand}=await import(new URL(source+'runtime/hotfix.mjs',import.meta.url));
    return send(await hotfixCommand(folder,override));
  }
  if(mode==='clients'){
    const {prepareClients}=await import('./agent/src/client-plugins.mjs');
    return send(prepareClients(folder));
  }
  if(mode==='agents'){
    const {desktopAgents}=await import(new URL(source+'src/agent-catalog.mjs',import.meta.url));
    return send(desktopAgents(folder||'status',override));
  }
  if(mode==='inspect')return send(inspect(folder));
  if(mode==='renderer') {
    const {prepareRenderer}=await import(new URL(source+'scripts/render/prepare.mjs',import.meta.url));
    const info=await prepareRenderer({archive:folder||undefined,encoderArchive:override||undefined,signal:cancellation.signal,
      progress:percent=>send({progress:ui('正在准备渲染工具','Preparing renderer'),percent})});
    return send({message:ui('离线渲染已就绪','Offline renderer ready'),...info});
  }
  if(!['new','open','migrate'].includes(mode))fail(ui('无法识别的操作。','Unknown action.'));
  const {resolveLegacy}=await import(new URL(source+'src/legacy-daemon.mjs',import.meta.url));
  const proceed=await resolveLegacy(async prompt=>{
    const input=createInterface({input:process.stdin});
    try {
      const answer=once(input,'line',{signal:cancellation.signal});
      send(prompt);
      return (await answer)[0].trim();
    } catch(error) {
      if(cancellation.signal.aborted)return 'cancel';
      throw error;
    } finally { input.close(); process.stdin.resume(); }
  });
  if(!proceed || cancellation.signal.aborted)return;
  if(mode==='new')await createFromTemplate(folder,override);
  if(mode==='migrate') {
    send({progress:ui('正在检查原件并转换独立副本…','Checking the original and creating a copy…')});
    const result=await migrateProject(override,folder,{release:archive});
    if(result.status!=='converted')fail(ui('原件已变化，请重新选择。','Source changed. Please select the project again.'));
  }
  cancellation.signal.throwIfAborted();
  const plan=inspect(folder);
  if(plan.migrate)fail(ui('旧工程需要先转换到独立副本。','Create a converted copy of this legacy project first.'));
  if(mode!=='open')await prepareCopy(folder);
  cancellation.signal.throwIfAborted();
  send({progress:ui('正在启动 VidBricks…','Starting VidBricks…')});
  // Desktop editors always use the in-app file bearer channel. The native
  // WKWebView/WebView2 host owns the page, so there is no reason to expose a
  // loopback HTTP listener or open an external browser.
  const desktopFile=process.env.VIDBRICKS_WORKSPACE_TRANSPORT!=='loopback';
  const args=[agent,'studio','--no-open',...(desktopFile?['--desktop-file']:[]),'--composition',plan.composition];
  let ready=false,reason=ui('编辑器启动失败，请重试。','Editor failed to start. Please retry.');
  const defaultReason=reason;
  const timer=setTimeout(()=>{reason=ui('启动超时。请检查工程后重试。', 'Startup timed out. Check the project and retry.');stopActive();},90000);
  const result=await run(folder,args,line=>{
    const m=line.match(/^VidBricks: (http:\/\/127\.0\.0\.1:\d+\/\?composition=[\w-]+#vidbricks=[a-f0-9]{64})$/);
    if(/^VidBricks file-response: /.test(line)){
      try{send({fileResponse:JSON.parse(line.slice('VidBricks file-response: '.length))});}catch{}
      return;
    }
    if(/^VidBricks file-bearer: /.test(line)&&!ready){
      try{clearTimeout(timer);ready=true;send({fileTransport:JSON.parse(line.slice('VidBricks file-bearer: '.length))});enableNativeFileInput();}
      catch(error){reason=error.message;stopActive();}
      return;
    }
    if(!m||ready)return;
    clearTimeout(timer);ready=true;
    send({ready:m[1]});
  },message=>{
    if(ready)return;
    if(typeof message?.startupError==='string')reason=message.startupError;
    if(typeof message?.startup==='string')send({progress:message.startup});
  });
  clearTimeout(timer);
  cleanupEditorSession(folder);
  const code=result.code;
  // SIGTERM is the expected shutdown path when the native desktop host closes
  // an already-started editor. Do not turn that lifecycle event into a startup
  // error sent back to the project library.
  if(ready && cancellation.signal.aborted && result.signal==='SIGTERM')return;
  if(!ready||code!==0){
    if(!ready && reason===defaultReason){
      if(!result.signal && result.stderr.trim()) reason=result.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1).slice(0,800);
      else if(result.signal) reason=ui('编辑器进程在启动时被系统终止。','The editor process was terminated during startup.');
    }
    fail(`${reason}${ui('（退出码：',' (exit code: ')}${code ?? (result.signal?result.signal:ui('已停止', 'stopped'))}${ui('）',')')}`);
  }
}
if(process.argv[1] && path.relative(process.argv[1],fileURLToPath(import.meta.url))===''){
  const stop=()=>{cancellation.abort();stopActive();};
  process.once('SIGTERM',stop);
  const monitor=['new','open','migrate'].includes(process.argv[2])||
    (process.argv[2]==='renderer'&&process.argv[5]==='--monitor');
  if(monitor)process.stdin.on('end',stop).resume();
  main().catch(error=>{send({error:error.message});process.exitCode=1;}).finally(()=>{if(monitor)process.stdin.pause();});
}
