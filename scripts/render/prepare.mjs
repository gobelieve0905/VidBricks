import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {rendererContract} from './renderer-contract.mjs';
import {stateDir} from '../../src/state.mjs';

const version=rendererContract.shell.version;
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
    license:'4dc9756535a06450a49a214d88fed89641b478dcf4480b13065d29cc2addf863',
    support:{
      'libEGL.dll':'fcc1aaf699f2edcdaf1d6b32679f59a764ec862d1835723c372c96a65dff9bac',
      'libGLESv2.dll':'a8b93a41f62c48edec61e870199e464855976f4cfe06c3cd1c9e5380731367c3',
      'vk_swiftshader.dll':'c65d9d900c0c4507ecdae4cdfa2f3c52a8a7530b8ebb0a79f40925ac9f3ad3b2',
      'vulkan-1.dll':'cb5dc4e7b40074194d414efeaecdbb5c78906b8f1eac6a66896436b5ee4a13bf',
      'headless_command_resources.pak':'5b609ea72566e8951482daf3096cf509509c50eda92989477a7db8a107775146',
      'headless_lib_data.pak':'2b29c2484e3bb2a25c1bee5abd92adf1b21896b8f6dedb6e61e2902fc1253dc3',
      'headless_lib_strings.pak':'209ef972c86ff1096ac335210a4bce8c300916f35b49ae99809b5943876672d2',
      'icudtl.dat':'eccdb4c815b98d90dba72c85f156ca3ced5a2625923655f50d8702217951d15c',
      'v8_context_snapshot.bin':'0ecda5fd3ca997548dc656b36431715760d3d92bac3ace6d05b681ec67dd0edf',
      'vk_swiftshader_icd.json':'32d83ff113fef532a9f97e0d2831f8656628ab1c99e9060f0332b1532839afd9'
    }}
};
// External Windows tools are fetched only on an explicit request. Preserve the
// upstream archive contents including the license, documentation and presets.
const ffmpeg={
  name:'ffmpeg-9.1-essentials_build',version:rendererContract.encoder.win32.version,platform:'win64',size:119467219,
  sha256:'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
  binary:'ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07',
  probe:'df0199f606faa88e9ad192732a7c3987acfb647663534c297772e17730611a08',
  license:'8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
  about:'693a04eb542211fceb84169b073578311c0fed751d716ff90806e0818c71e780'
};
const win=process.platform==='win32';
const program='chrome-headless-shell'+(win?'.exe':'');
const build=builds[process.platform+'-'+process.arch];
// Keep executable resources outside document folders and the user's project.
const preferredToolCache=()=>path.join(
  win?(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')):
    path.join(os.homedir(),process.platform==='darwin'?'Library/Caches':'.cache'),'VidBricks','tools');
export const toolCache=()=>{
  if(process.env.VIDBRICKS_TOOL_CACHE)return path.resolve(process.env.VIDBRICKS_TOOL_CACHE);
  const preferred=preferredToolCache();
  try{
    fs.mkdirSync(preferred,{recursive:true,mode:0o700});
    fs.accessSync(preferred,fs.constants.W_OK);
    return preferred;
  }catch{return path.join(stateDir,'render-tools');}
};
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
export function fileDigest(file) {
  try { return digest(file); }
  catch { return null; }
}
function hasShell(folder) {
  try {
    return fs.lstatSync(folder).isDirectory()&&digest(path.join(folder,program))===build.binary&&
      Object.entries(build.support??{}).every(([file,sha])=>digest(path.join(folder,file))===sha)&&
      digest(path.join(folder,'ABOUT'))===build.about&&digest(path.join(folder,'LICENSE.headless_shell'))===build.license&&
      JSON.parse(fs.readFileSync(path.join(folder,'vidbricks-install.json'),'utf8')).sha256===build.sha256;
  } catch {return false;}
}
export function shellPath() {
  const override=process.env.VIDBRICKS_SHELL||process.env.P0_SHELL;
  if(override)return path.resolve(override);
  if(build&&hasShell(target()))return path.join(target(),program);
  const cache=process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(process.env.LOCALAPPDATA||os.homedir(),
    process.platform==='darwin'?'Library/Caches/ms-playwright':win?'ms-playwright':'.cache/ms-playwright');
  if(!fs.existsSync(cache))return;
  return fs.globSync('chromium_headless_shell-*/**/'+program,{cwd:cache})
    .map(name=>path.join(cache,name)).sort().at(-1);
}

// Return a path-free identity for the executable selected by this host. The
// SHA is always computed from the bytes that will actually be launched. A
// managed installation can also be compared with the signed expected hash.
export function shellIdentity(file=shellPath()) {
  const override=process.env.VIDBRICKS_SHELL||process.env.P0_SHELL;
  if (!file || !fs.lstatSync(file,{throwIfNoEntry:false})?.isFile())
    return {id:rendererContract.shell.id,version:null,sha256:null,source:override?'override':'unavailable',available:false,verified:false};
  const sha256=fileDigest(file);
  const expectedSha256=build?.binary??null;
  const managed=!override&&build&&sha256===build.binary;
  const source=override?'override':managed?'managed':'fallback';
  let actualVersion=managed?version:null;
  if(!actualVersion) {
    try {
      const output=execFileSync(file,['--version'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']});
      actualVersion=output.match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0]??null;
    } catch { /* The SHA remains authoritative when a shell does not expose --version. */ }
  }
  return {id:rendererContract.shell.id,version:actualVersion,sha256,source,available:true,
    ...(expectedSha256?{expectedSha256}:{ }),verified:!!expectedSha256&&sha256===expectedSha256};
}

const encoderDir=()=>path.join(toolCache(),ffmpeg.name+'-win64');
function hasEncoder(folder) {
  try {
    return fs.lstatSync(folder).isDirectory()&&fs.lstatSync(path.join(folder,'bin')).isDirectory()&&
      digest(path.join(folder,'bin','ffmpeg.exe'))===ffmpeg.binary&&digest(path.join(folder,'bin','ffprobe.exe'))===ffmpeg.probe&&
      digest(path.join(folder,'LICENSE'))===ffmpeg.license&&digest(path.join(folder,'README.txt'))===ffmpeg.about&&
      JSON.parse(fs.readFileSync(path.join(folder,'vidbricks-install.json'),'utf8')).sha256===ffmpeg.sha256;
  } catch {return false;}
}
function encoderInfo() {
  const {name,version,platform,sha256}=ffmpeg,folder=encoderDir();
  const url='https://github.com/GyanD/codexffmpeg/releases/download/'+version+'/'+name+'.zip';
  return {version,platform,url,sha256,executable:path.join(folder,'bin','ffmpeg.exe'),
    probe:path.join(folder,'bin','ffprobe.exe'),license:path.join(folder,'LICENSE'),
    executableSha256:ffmpeg.binary,probeSha256:ffmpeg.probe};
}
export function windowsEncoder() {
  if(win&&process.arch==='x64'&&hasEncoder(encoderDir()))return encoderInfo();
  throw Error('请在「插件与工具」准备 Windows 离线渲染，或运行 vidbricks prepare');
}

// Called only by an explicit prepare command. Stage the complete upstream
// package, including its notices, and publish it after validation.
export async function prepareShell({archive,signal,progress=()=>{}}={}) {
  if(!build)throw Error('此平台请用 VIDBRICKS_SHELL 指定独立的 chrome-headless-shell');
  const {platform,sha256,size}=build,folder=target();
  const name='chrome-headless-shell-'+platform;
  const url='https://storage.googleapis.com/chrome-for-testing-public/'+version+'/'+platform+'/'+name+'.zip';
  const info={version,platform,url,sha256,executable:path.join(folder,program),license:path.join(folder,'LICENSE.headless_shell')};
  return install({info,size,name,folder,installed:hasShell,archive,signal,progress});
}

export async function prepareRenderer({archive,encoderArchive,signal,progress=()=>{}}={}) {
  if(!win){
    if(encoderArchive)throw Error('--encoder-archive 仅适用于 Windows x64');
    return prepareShell({archive,signal,progress});
  }
  if(!build)throw Error('目前仅支持 Windows x64');
  // Supplying either offline ZIP opts the entire request out of network access.
  if(archive&&!encoderArchive&&!hasEncoder(encoderDir()))
    throw Error('离线安装请同时提供 --encoder-archive '+ffmpeg.name+'.zip');
  if(encoderArchive&&!archive&&!hasShell(target()))
    throw Error('离线安装请同时提供 --archive chrome-headless-shell-win64.zip');
  let last=-1;
  const update=n=>{if(n!==last){last=n;progress(n);}};
  const shell=await prepareShell({archive,signal,progress:n=>update(Math.floor(52*n/100))});
  const encoder=await install({info:encoderInfo(),size:ffmpeg.size,name:ffmpeg.name,folder:encoderDir(),installed:hasEncoder,
    archive:encoderArchive,signal,progress:n=>update(52+Math.floor(48*n/100)),redirect:'follow'});
  return {...shell,encoder,cached:shell.cached&&encoder.cached};
}

async function install({info,size,name,folder,installed,archive,signal,progress,redirect='error'}) {
  signal?.throwIfAborted();
  const {url,sha256}=info;
  if(installed(folder)) {progress(100);return {...info,cached:true};}
  fs.mkdirSync(toolCache(),{recursive:true,mode:0o700});
  const stage=fs.mkdtempSync(path.join(toolCache(),'.renderer-'));
  try {
    const file=path.join(stage,'tool.zip');
    const timeout=AbortSignal.timeout(300000);
    const limit=signal?AbortSignal.any([signal,timeout]):timeout;
    let stream;
    if(archive)stream=fs.createReadStream(archive);
    else {
      const response=await fetch(url,{signal:limit,redirect});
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
    if(win&&!fs.existsSync(extract))throw Error('无法找到系统的 tar.exe，请使用包含解压工具的 Windows 10 或 11');
    await run(extract,win?['-xf','tool.zip']:['-x','-k','tool.zip','.'],{cwd:stage,signal:limit,windowsHide:true});
    limit.throwIfAborted();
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
