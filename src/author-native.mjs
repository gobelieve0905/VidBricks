import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';

const sandbox='/usr/bin/sandbox-exec';
const languages=['python','ffmpeg','ffprobe'];
const MiB=1024*1024;
const pythonFlags=['-I','-S','-B','-X','utf8'];

// Only the launcher can exec the selected binary, once. No process-fork,
// network, Mach services, or blanket home, /tmp or metadata access. Paths are
// SBPL parameters, never source interpolated into the policy.
const base=String.raw`(version 1)
(deny default)
(allow process-exec (require-all (process-path "/usr/bin/sandbox-exec") (literal (param "BIN"))))
(allow file-read* (literal "/") (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))
(allow file-read* file-map-executable
  (literal (param "BIN")) (subpath "/System/Library") (subpath "/usr/lib")
  (regex #"^/(opt/homebrew|usr/local)/(Cellar|opt)/[^/]+/.+\.dylib$"))
(allow file-read* (regex #"^/(opt/homebrew|usr/local)/opt/[^/]+$"))
`;
const python=`
(allow file-read* file-map-executable (literal (param "PYLIB")) (subpath (param "STDLIB")))
(deny file-read* file-map-executable (subpath (param "SITE")))
`;
const workspace=`
(allow file-read* (literal (param "ROOT")) (subpath (param "ASSETS"))
  (subpath (param "PROJECT")) (subpath (param "WORK")))
(allow file-write-data file-write-unlink (subpath (param "WORK")))
(allow file-write-create (require-all (subpath (param "WORK"))
  (require-any (vnode-type REGULAR-FILE) (vnode-type DIRECTORY))))
(deny file-write-unlink (literal (param "WORK")))
`;

// The fixed bootstrap sets hard process limits before entering Seatbelt.
// All variable arguments are positional, including the target binary. No
// generated shell text. Clear even the shell's own PWD/SHLVL before exec.
const bootstrap='umask 077; ulimit -c 0 && ulimit -f 65536 && ulimit -n 96 && ulimit -t 25 && exec /usr/bin/env -i "$@"';
function command(runtime,root,args){
  const {bin,library,stdlib}=runtime;
  const params={BIN:bin};
  if(stdlib)Object.assign(params,{PYLIB:library,STDLIB:stdlib,SITE:path.join(stdlib,'site-packages')});
  Object.assign(params,{ROOT:root,ASSETS:path.join(root,'assets'),PROJECT:path.join(root,'project'),WORK:path.join(root,'work')});
  const policy=base+(stdlib?python:'')+workspace;
  return ['-c',bootstrap,'vidbricks',sandbox,...Object.entries(params).flatMap(([k,v])=>['-D',k+'='+v]),'-p',policy,bin,...args];
}

// Framework python3 launchers spawn Python.app. Start that interpreter
// directly instead of granting the script permission to launch processes.
function resolve(file,language){
  const real=fs.realpathSync(file);
  if(language!=='python')return {bin:real};
  const m=real.match(/^(.+\/(Python3?)\.framework\/Versions\/(3\.\d+))\/bin\/python3(?:\.\d+)?$/);
  if(!m)return;
  const [,prefix,name,version]=m;
  return {bin:fs.realpathSync(path.join(prefix,'Resources/Python.app/Contents/MacOS/Python')),
    library:path.join(prefix,name),stdlib:path.join(prefix,'lib/python'+version)};
}
function candidates(language){
  const dirs=['/opt/homebrew/bin','/usr/local/bin',path.join(os.homedir(),'.local/bin')];
  if(language!=='python')return dirs.map(dir=>path.join(dir,language));
  const extra=['/Library/Frameworks/Python.framework/Versions/Current/bin/python3',
    '/Library/Developer/CommandLineTools/usr/bin/python3','/Applications/Xcode.app/Contents/Developer/usr/bin/python3'];
  for(const prefix of ['/opt/homebrew/opt','/usr/local/opt']){
    let names;
    try{names=fs.readdirSync(prefix);}catch{continue;}
    for(const name of names)if(/^python@3\.\d+$/.test(name))
      extra.push(path.join(prefix,name,'libexec/bin/python3'));
  }
  return [...dirs.map(dir=>path.join(dir,'python3')),...extra];
}
const probes=new Map();
function runtimeFor(language){
  if(process.platform!=='darwin'||!languages.includes(language)||!fs.existsSync(sandbox))return;
  for(const candidate of candidates(language)){
    try{
      const runtime=resolve(candidate,language);
      if(!runtime)continue;
      const stat=fs.statSync(runtime.bin);
      if(!stat.isFile())continue;
      const key=[runtime.bin,stat.dev,stat.ino,stat.ctimeMs].join(':');
      if(!probes.has(key)){
        const args=language==='python'?[...pythonFlags,'-c','import json,math;print("python")']:['-version'];
        // Exercise the same policy as a real job. /dev/null has no children,
        // so the probe has no writable directory.
        const test=spawnSync('/bin/sh',command(runtime,'/dev/null',args),{cwd:'/',env:{},timeout:2500,
          killSignal:'SIGKILL',maxBuffer:MiB,encoding:'utf8'});
        probes.set(key,test.status===0&&test.stdout.startsWith(language));
      }
      if(probes.get(key))return runtime;
    }catch{} // Unavailable binary or sandbox. Never try an unsandboxed run.
  }
}
export function nativeCapabilities(){
  return languages.filter(language=>runtimeFor(language));
}

// No directory links, special nodes or shared writable inodes. Bound the
// walk itself and sample while running, then always check the final result.
function workSize(work,visit){
  let bytes=0,files=0,entries=0;
  const dirs=[[work,0]];
  while(dirs.length){
    const [folder,depth]=dirs.pop();
    if(depth>=32||!fs.lstatSync(folder).isDirectory())throw Error('工作目录过深或包含链接');
    const dir=fs.opendirSync(folder);
    try{
      for(let entry;(entry=dir.readSync());){
        if(++entries>4096||entry.name.includes('\uFFFD'))throw Error('工作目录条目过多或名称无效');
        const file=path.join(dir.path,entry.name);
        const info=fs.lstatSync(file,{throwIfNoEntry:false});
        if(!info)continue;
        if(info.isDirectory())dirs.push([file,depth+1]);
        else if(!info.isFile()||info.nlink!==1)throw Error('工作目录只接受普通文件和目录');
        else if(++files>2048)throw Error('工作目录文件过多');
        else if(info.size>64*MiB||(bytes+=info.size)>128*MiB)throw Error('工作目录超出容量，单文件 64 MiB，合计 128 MiB');
        else if(visit)visit('work/'+path.relative(work,file).split(path.sep).join('/'),[info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join('/'));
      }
    }finally{dir.closeSync();}
  }
}
function checkWork(work,visit){
  try{workSize(work,visit);}
  catch(error){if(error.code)throw Error('无法核验隔离工作目录');throw error;}
}
function prepare(root){
  try{
    if(!path.isAbsolute(root)||!fs.lstatSync(root).isDirectory())throw Error();
    const real=fs.realpathSync(root);
    for(const name of ['assets','project','work'])if(!fs.lstatSync(path.join(real,name)).isDirectory())throw Error();
    return real;
  }catch{throw Error('原生运行需要独立的 assets、project 和 work 目录');}
}

export async function runNative({root,language,source,args=[],signal,onWrite}){
  signal?.throwIfAborted();
  const runtime=runtimeFor(language);
  if(!runtime)throw Error('本机没有可隔离运行的对应程序');
  if(!Array.isArray(args)||args.some(s=>typeof s!=='string'||s.includes('\0'))||
    args.reduce((n,s)=>n+Buffer.byteLength(s)+1,0)>128*1024)throw Error('请提供有效的命令参数数组');
  const script=language==='python';
  if(script&&(typeof source!=='string'||!source.trim()||Buffer.byteLength(source)>4*MiB))throw Error('请提供有效 Python 脚本');
  const cwd=prepare(root),work=path.join(cwd,'work');
  // Regenerating identical bytes can still change the source revision.
  // Stamp only ordinary files inside the isolated copy, never the originals.
  const before=new Map();
  checkWork(work,onWrite&&((name,stamp)=>before.set(name,stamp)));
  const argv=script?[...pythonFlags,'-',...args]:['-hide_banner','-loglevel','error',...(language==='ffmpeg'?['-nostdin']:[]),...args];
  let child;
  try{child=spawn('/bin/sh',command(runtime,cwd,argv),{cwd,env:{},detached:true,stdio:'pipe'});}
  catch{throw Error('无法启动原生隔离进程');}
  const output={stdout:[],stderr:[]};
  let size=0,failure;
  const stop=error=>{
    if(failure)return;
    failure=error;
    if(child.pid&&child.exitCode===null&&child.signalCode===null){
      try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}
    }
  };
  const abort=()=>stop(Error('原生运行已取消'));
  const timeout=setTimeout(()=>stop(Error('原生运行超过 30 秒')),30000);
  const monitor=setInterval(()=>{
    if(failure||!child.pid||child.exitCode!==null||child.signalCode!==null)return;
    try{
      checkWork(work);
      // Darwin does not support a portable hard address-space ulimit.
      // Read only this job's resident size, from the host, with a bounded
      // synchronous query so the monitor cannot outlive the job.
      const rss=spawnSync('/bin/ps',['-o','rss=','-p',String(child.pid)],
        {cwd:'/',env:{},timeout:250,killSignal:'SIGKILL',maxBuffer:1024,encoding:'utf8'});
      if(rss.status===0&&Number(rss.stdout)>1024*1024)stop(Error('原生进程内存超过 1 GiB'));
    }catch(error){stop(error);}
  },150);
  try{
    const closed=new Promise(resolve=>child.once('close',(code,reason)=>resolve({code,reason})));
    child.on('error',()=>stop(Error('原生隔离进程启动失败')));
    for(const key of Object.keys(output))child[key].on('data',chunk=>{
      if((size+=chunk.length)>MiB)stop(Error('标准输出和错误合计超过 1 MiB，请分段或写入 work/'));
      else output[key].push(chunk);
    });
    child.stdin.on('error',()=>{}); // An early interpreter exit is reported on close.
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    else child.stdin.end(script?source:undefined);
    const {code,reason}=await closed;
    signal?.throwIfAborted();
    if(failure)throw failure;
    if(reason)throw Error('原生运行中断 '+reason);
    checkWork(work,onWrite&&((name,stamp)=>{if(!code&&before.get(name)!==stamp)onWrite(name);}));
    const text=key=>Buffer.concat(output[key]).toString('utf8').replaceAll(cwd,'[workspace]').replaceAll(root,'[workspace]');
    return {code,stdout:text('stdout'),stderr:text('stderr')};
  }finally{
    clearInterval(monitor);clearTimeout(timeout);
    signal?.removeEventListener('abort',abort);
  }
}
