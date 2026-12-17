import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';

const version='159.0.8154.6';
const builds={
  'darwin-arm64':{platform:'mac-arm64',size:105717002,
    sha256:'b08e7beaf02a19e2ee5ed6955f9c3853ab9176cd5bb57ba87afbb82e9f81cc29',
    binary:'605805a90bbf1ed37d35929c086a829a7b4e67d4324032e813853de61d0b7170',
    about:'34d078ce3003087a8374e7c6156fda374769b8047d6ddaf419d66414aa48edfb',
    license:'59cde70a5aa243f853cb971782b72121b8656b5ed9705c230ce07253fb8038ce'},
  'win32-x64':{platform:'win64',size:129830431,
    sha256:'5db6a6948e6d1299ea3bc87c420d467bf343feae186a316921c930ce02056af5',
    binary:'b23921f57bcff971495917b208b63df393788525120c6ce23a79c1e3e1583114',
    about:'122b32f3ee3f1e8d65c774f5257fc6cc2127b666148ced0ce2efa3ea57e1d93c',
    license:'4dc9756535a06450a49a214d88fed89641b478dcf4480b13065d29cc2addf863'}
};
const win=process.platform==='win32';
const program='chrome-headless-shell'+(win?'.exe':'');
const build=builds[process.platform+'-'+process.arch];
// Keep executable resources outside document folders and the user's project.
export const toolCache=()=>process.env.VIDBRICKS_TOOL_CACHE||path.join(
  win?(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')):
    path.join(os.homedir(),process.platform==='darwin'?'Library/Caches':'.cache'),'VidBricks','tools');
const target=()=>path.join(toolCache(),version+'-'+build.platform);
const run=promisify(execFile);
const verified=new Map();
function digest(file) {
  const stat=fs.lstatSync(file);
  if(!stat.isFile())return;
  const key=[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
  if(verified.get(file)?.key===key)return verified.get(file).value;
  const hash=createHash('sha256'),data=Buffer.allocUnsafe(1024*1024);
  const fd=fs.openSync(file,'r');
  try {
    for(let n;(n=fs.readSync(fd,data,0,data.length,null));)hash.update(data.subarray(0,n));
  } finally {fs.closeSync(fd);}
  const value=hash.digest('hex');
  verified.set(file,{key,value});
  return value;
}
function installed(folder) {
  try {
    return fs.lstatSync(folder).isDirectory()&&digest(path.join(folder,program))===build.binary&&
      digest(path.join(folder,'ABOUT'))===build.about&&digest(path.join(folder,'LICENSE.headless_shell'))===build.license&&
      JSON.parse(fs.readFileSync(path.join(folder,'vidbricks-install.json'),'utf8')).sha256===build.sha256;
  } catch {return false;}
}
export function shellPath() {
  const override=process.env.VIDBRICKS_SHELL||process.env.P0_SHELL;
  if(override)return path.resolve(override);
  if(build&&installed(target()))return path.join(target(),program);
  const cache=process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(process.env.LOCALAPPDATA||os.homedir(),
    process.platform==='darwin'?'Library/Caches/ms-playwright':win?'ms-playwright':'.cache/ms-playwright');
  if(!fs.existsSync(cache))return;
  return fs.globSync('chromium_headless_shell-*/**/'+program,{cwd:cache})
    .map(name=>path.join(cache,name)).sort().at(-1);
}

// Called only by an explicit prepare command. Stage the complete upstream
// package, including its notices, and publish it after validation.
export async function prepareShell({archive,signal,progress=()=>{}}={}) {
  if(!build)throw Error('此平台请用 VIDBRICKS_SHELL 指定独立的 chrome-headless-shell');
  const {platform,sha256,size}=build,folder=target();
  const name='chrome-headless-shell-'+platform;
  const url='https://storage.googleapis.com/chrome-for-testing-public/'+version+'/'+platform+'/'+name+'.zip';
  const info={version,platform,url,sha256,executable:path.join(folder,program),license:path.join(folder,'LICENSE.headless_shell')};
  if(installed(folder)) {progress(100);return {...info,cached:true};}
  fs.mkdirSync(toolCache(),{recursive:true,mode:0o700});
  const stage=fs.mkdtempSync(path.join(toolCache(),'.renderer-'));
  try {
    const file=path.join(stage,'shell.zip');
    const timeout=AbortSignal.timeout(300000);
    const limit=signal?AbortSignal.any([signal,timeout]):timeout;
    let stream;
    if(archive)stream=fs.createReadStream(archive);
    else {
      const response=await fetch(url,{signal:limit,redirect:'error'});
      if(!response.ok)throw Error('渲染工具下载失败 HTTP '+response.status);
      stream=response.body;
    }
    const hash=createHash('sha256');
    let bytes=0,last=-1;
    await pipeline(stream,async function*(input) {
      for await(const part of input) {
        bytes+=part.length;
        if(bytes>size)throw Error('渲染工具大小不匹配');
        hash.update(part);
        const percent=Math.floor(93*bytes/size);
        if(percent>last){progress(percent);last=percent;}
        yield part;
      }
    },fs.createWriteStream(file,{flags:'wx'}),{signal:limit});
    if(bytes!==size||hash.digest('hex')!==sha256)throw Error('渲染工具 SHA-256 校验失败');
    const extract=win?path.join(process.env.SystemRoot,'System32','tar.exe'):'/usr/bin/ditto';
    await run(extract,win?['-xf','shell.zip']:['-x','-k','shell.zip','.'],{cwd:stage,signal:limit,windowsHide:true});
    const source=path.join(stage,name);
    fs.writeFileSync(path.join(source,'vidbricks-install.json'),JSON.stringify(info,null,2),{flag:'wx'});
    if(!installed(source))throw Error('渲染工具缺少可执行文件或许可声明');
    limit.throwIfAborted();
    if(!installed(folder)) {
      // Preserve an interrupted installation for diagnosis.
      if(fs.existsSync(folder))fs.renameSync(folder,folder+'.incomplete-'+Date.now());
      try {fs.renameSync(source,folder);}catch(error){if(!installed(folder))throw error;}
    }
    progress(100);
    return {...info,cached:false};
  } finally {fs.rmSync(stage,{recursive:true,force:true,maxRetries:3});}
}
