import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {stateDir} from './state.mjs';

const plugin = path.join(stateDir,'plugins','pi');
const disabled = plugin+'.disabled';
const pkg = '@earendil-works/pi-coding-agent';
const cli = dir => path.join(dir,'node_modules',pkg,'dist/bundle/cli.js');
const exists = p => fs.statSync(p,{throwIfNoEntry:false})?.isFile()===true;
const windows = process.platform==='win32';
// Starting a fresh CLI for each --version can serialize simultaneous projects.
// Only reuse a successful probe of the same unchanged file, for a short time.
let verified;
export function discoverPi(explicit=process.env.REMOTION_AGENT_PI) {
  const paths = (process.env.PATH||'').split(path.delimiter).filter(d=>path.isAbsolute(d)&&!d.includes('node_modules'));
  if(windows && process.env.APPDATA) paths.push(path.join(process.env.APPDATA,'npm'));
  if(!windows && process.env.REMOTION_AGENT_SYSTEM_PI!=='off') paths.push('/usr/local/bin','/opt/homebrew/bin',path.join(os.homedir(),'.local/bin'));
  const installed=exists(cli(plugin));
  const candidates=[];
  if(explicit && explicit!=='pi')candidates.push([explicit,'指定 Pi']);
  for(const dir of new Set(paths)) {
    if(windows)candidates.push([cli(dir),'系统 Pi']);
    candidates.push([path.join(dir,windows?'pi.exe':'pi'),'系统 Pi']);
  }
  if(installed&&!exists(disabled))candidates.push([cli(plugin),'Pi 插件']);
  let incompatible=false,timedOut=false;
  for(let [file,source] of candidates){
    if(!path.isAbsolute(file)||!exists(file))continue;
    file=fs.realpathSync(file);
    if(windows&&/\.cmd$/i.test(file))file=cli(path.dirname(file));
    const stat=fs.statSync(file,{throwIfNoEntry:false});
    if(!stat?.isFile())continue;
    const js=/\.[cm]?js$/i.test(file);
    const command=js?process.execPath:file,prefix=js?[file]:[];
    const key=JSON.stringify([file,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs]);
    if(verified?.key!==key||performance.now()>=verified.until){
      const check=spawnSync(command,[...prefix,'--version'],{encoding:'utf8',timeout:windows?12000:3500,windowsHide:true,cwd:os.homedir()});
      if(check.error?.code==='ETIMEDOUT'){timedOut=true;continue;}
      const version=check.stdout?.trim().match(/^(?:pi\s+)?v?(1\.(\d+)\.\d+)$/i);
      if(check.status!==0||!version||Number(version[2])<10){incompatible=true;continue}
      verified={key,version:version[1],until:performance.now()+60_000};
    }
    return {command,prefix,source,version:verified.version,installed,disabled:exists(disabled),incompatible};
  }
  return {installed,disabled:exists(disabled),incompatible,timedOut,source:timedOut?'Pi 检测超时，请稍后重试':incompatible?'Pi 版本不兼容':'未启用 Pi'};
}
export function resolvePi(executable){
  const p=discoverPi(executable==='pi'?undefined:executable);
  if(!p.command&&p.timedOut)throw Error(p.source);
  if(!p.command)throw Error(`${p.source}，请在插件管理安装或启用 Pi 1.10+。`);
  return p;
}
export function managePi(action,npmCli) {
  const parent=path.dirname(plugin);
  fs.mkdirSync(parent,{recursive:true});
  if(action==='disable')fs.writeFileSync(disabled,'');
  else if(action==='enable')fs.rmSync(disabled,{force:true});
  else if(action==='uninstall')fs.rmSync(plugin,{recursive:true,force:true});
  else if(action==='install'||action==='update'){
    if(action==='install'){
      const candidate=discoverPi();
      if(candidate.timedOut)throw Error(candidate.source);
      if(candidate.command)throw Error('已有兼容 Pi，无需重复安装。');
    }
    const temp=fs.mkdtempSync(path.join(parent,'install-'));
    try{
      fs.writeFileSync(path.join(temp,'package.json'),JSON.stringify({private:true,dependencies:{[pkg]:'1.10.0'}}));
      const r=spawnSync(process.execPath,[npmCli,'install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline'],{cwd:temp,timeout:180000,windowsHide:true});
      if(r.status!==0||!exists(cli(temp))||discoverPi(cli(temp)).source!=='指定 Pi')throw Error('Pi 安装失败，原有配置已保留。请检查 npm 网络。');
      const old=temp+'.old';
      if(fs.existsSync(plugin))fs.renameSync(plugin,old);
      try{fs.renameSync(temp,plugin)}catch(error){if(fs.existsSync(old))fs.renameSync(old,plugin);throw error}
      fs.rmSync(old,{recursive:true,force:true});fs.rmSync(disabled,{force:true});
    }finally{fs.rmSync(temp,{recursive:true,force:true})}
  }else if(action!=='status')throw Error('未知插件操作');
  const {source,version,installed,disabled:off,incompatible}=discoverPi();
  return {source,version,installed,disabled:off,incompatible};
}
