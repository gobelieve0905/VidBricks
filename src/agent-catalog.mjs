// User-owned launchers. Discovery is deliberately inert: no shell profiles,
// login commands, client configuration or model requests during enumeration.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash,readJson,saveJson} from './files.mjs';
import {stateDir} from './state.mjs';

const clients=[
  ['claude','Claude Code','claude','@anthropic-ai/claude-code'],
  ['codex','Codex','codex','@openai/codex'],
  ['gemini','Gemini CLI','acp','@google/gemini-cli',['--acp']],
  ['opencode','OpenCode','acp','opencode-ai',['acp']],
  ['pi','Pi','pi','@earendil-works/pi-coding-agent']
];
export const protocols=['acp','claude','codex','pi'];
const ids=/^[a-z][a-z0-9_-]{0,47}$/;
const clean=s=>typeof s==='string'&&!!s.trim()&&s.length<4096&&!/[\0\r\n]/.test(s);
const stat=file=>{try{return fs.statSync(file);}catch{return null;}};
const isFile=file=>!!stat(file)?.isFile();
const settings=()=>path.join(stateDir,'agent-connections.json');
const userHome=()=>os.homedir();
const appBin=path.dirname(fileURLToPath(new URL('../bin.mjs',import.meta.url)));
function connections(){
  let data;
  try{data=readJson(settings());}catch(e){if(e.code==='ENOENT')return {links:[]};throw Error('无法读取 Agent 连接列表');}
  if(!Array.isArray(data?.links))throw Error('Agent 连接列表无效');
  return data;
}

// Include GUI launch environments with a minimal PATH. Do not search the open
// project, project-local node_modules, shell aliases, or the current directory.
export function searchFolders({platform=process.platform,env=process.env,home=userHome(),list=dir=>{
  try{return fs.readdirSync(dir);}catch{return [];}
}}={}){
  const win=platform==='win32',p=win?path.win32:path.posix;
  const dirs=[],seen=new Set();
  function add(root,...parts){
    if(!root||!p.isAbsolute(root))return;
    const dir=p.normalize(p.join(root,...parts)),key=win?dir.toLowerCase():dir;
    if(!seen.has(key)&&!/(^|[\\/])node_modules[\\/]\.bin([\\/]|$)/i.test(dir)){
      seen.add(key);dirs.push(dir);
    }
  }
  for(const item of (env.PATH??env.Path??'').split(p.delimiter))add(item.replace(/^"|"$/g,''));
  add(home,'.local','bin');add(home,'.codex-cli','bin');add(home,'.opencode','bin');
  add(home,'.bun','bin');add(home,'.volta','bin');add(home,'.cargo','bin');
  if(win){
    add(env.APPDATA,'npm');add(env.LOCALAPPDATA,'pnpm');add(env.LOCALAPPDATA,'Volta','bin');
    add(env.LOCALAPPDATA,'Microsoft','WindowsApps');add(home,'scoop','shims');
    add(env.ProgramFiles,'nodejs');add(env.NVM_SYMLINK);
  }else{
    add('/opt/homebrew/bin');add('/usr/local/bin');add('/usr/bin');add(home,'Library','pnpm');
    add(home,'.npm-global','bin');add(home,'.asdf','shims');
    if(platform==='darwin')for(const root of ['/Applications',p.join(home,'Applications')]){
      add(root,'Codex.app','Contents','Resources');
      add(root,'ChatGPT.app','Contents','Resources','codex-cli','CodexCLI.app','Contents','MacOS');
    }
    const versions=p.join(env.NVM_DIR||p.join(home,'.nvm'),'versions','node');
    for(const version of list(versions).filter(v=>/^v[\d.]+$/.test(v)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true})))
      add(versions,version,'bin');
  }
  for(const extra of [env.PNPM_HOME,env.VOLTA_HOME&&p.join(env.VOLTA_HOME,'bin'),env.npm_config_prefix&&p.join(env.npm_config_prefix,win?'':'bin')])add(extra);
  return dirs;
}

export function profile(input){
  const {id,name=id,protocol,command,args=[],wsl}=input??{};
  if(typeof id!=='string'||!ids.test(id)||clients.some(c=>c[0]===id)||id==='external'||!clean(name)||name.length>90||
    !protocols.includes(protocol)||!clean(command)||!Array.isArray(args)||!args.every(clean))throw Error('请指定唯一连接名、原生协议和可执行文件');
  if(wsl!==undefined){
    if(!clean(wsl)||wsl.startsWith('-')||!path.posix.isAbsolute(command))throw Error('WSL 需要发行版名称和 Linux 绝对路径');
  }else if(!path.isAbsolute(command))throw Error('请指定 Agent 启动器的绝对路径');
  // Profiles are only connection descriptors, never a place to store secrets.
  if(args.some(s=>/--(?:api[-_]?key|token|auth|password|secret)(?:$|=)|Bearer\s|sk-[\w-]{10}/i.test(s)))
    throw Error('请在原生客户端中管理登录信息');
  return {id,name,protocol,command,args,...(wsl?{wsl}:{})};
}
// Only the native settings UI / explicit local CLI can register an executable.
// No path or argument vector is accepted from an editor, project, or MCP call.
export function linkAgent(entry){
  const item=profile(entry),data=connections();
  if(data.links.some(row=>row.id===item.id))throw Error('连接名已存在，请先移除原连接');
  if(!item.wsl&&!isFile(item.command))throw Error('未找到指定的本机 Agent');
  data.links.push(item);saveJson(settings(),data);return item.id;
}
export function unlinkAgent(id){
  const data=connections();
  if(!data.links.some(p=>p.id===id))throw Error('未找到自定义连接');
  data.links=data.links.filter(p=>p.id!==id);
  if(data.choice?.id===id)delete data.choice;
  saveJson(settings(),data);
}
export function preferAgent(id,catalog=agentCatalog()){
  const data=connections();
  if(!id)delete data.choice;
  else{
    const item=catalog.agents.find(p=>p.id===id&&p.available);
    if(!item)throw Error('指定的 Agent 不可用');
    data.choice={id,identity:item.identity};
  }
  saveJson(settings(),data);
}

function usable(file){
  if(!isFile(file))return false;
  if(process.platform==='win32'||/\.[cm]?js$/i.test(file))return true;
  try{fs.accessSync(file,fs.constants.X_OK);return true;}catch{return false;}
}
function moduleEntry(file,pkg,id){
  if(!pkg)return;
  const folder=path.join(path.dirname(file),'node_modules',pkg);
  try{
    const bin=readJson(path.join(folder,'package.json')).bin;
    const rel=typeof bin==='string'?bin:bin?.[id];
    if(typeof rel!=='string')return;
    const main=path.resolve(folder,rel);
    if(!main.startsWith(folder+path.sep)||!isFile(main))return;
    if(/\.[cm]?js$/i.test(main))return main;
    // Some npm packages expose a Node entry point without a file extension.
    if(path.extname(main))return;
    const fd=fs.openSync(main,'r'),buf=Buffer.alloc(256);
    try{
      const count=fs.readSync(fd,buf,0,buf.length,0);
      if(/^#![^\n]*[\/ ]node(?:\s|$)/.test(buf.toString('utf8',0,count)))return main;
    }finally{fs.closeSync(fd);}
  }catch{}
}
export function nativeLauncher(file,pkg,id,dirs=searchFolders(),platform=process.platform){
  const windows=platform==='win32',parent=path.dirname(file);
  const wrapper=windows&&/\.cmd$/i.test(file);
  if(!isFile(file))return;
  if(wrapper){
    // npm wrappers point to JS. Do not feed arbitrary user arguments to cmd.exe.
    const match=clients.find(([key])=>key===path.basename(file,path.extname(file)).toLowerCase());
    const entry=moduleEntry(file,pkg??match?.[3],match?.[0]??id);
    if(!entry)return;
    file=entry;
  }
  const js=wrapper||/\.[cm]?js$/i.test(file);
  if(!js){
    if(windows?!/\.(exe|com)$/i.test(file):!usable(file))return;
    return {command:file,prefix:[]};
  }
  const node=[parent,path.dirname(file),...dirs].map(d=>path.join(d,windows?'node.exe':'node')).find(windows?isFile:usable);
  return {command:node||process.execPath,prefix:[file]};
}

function installedApps(home,env){
  const folders=process.platform==='darwin'?['/Applications',path.join(home,'Applications')]:
    process.platform==='win32'?[env.ProgramFiles,env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs'),env.LOCALAPPDATA].filter(Boolean):[];
  const result=[];
  for(const name of ['Claude','Codex','ChatGPT','Gemini','OpenCode']){
    if(folders.some(dir=>stat(path.join(dir,process.platform==='darwin'?name+'.app':name))?.isDirectory()))result.push(name);
  }
  return result;
}

export function agentCatalog({env=process.env,home=userHome(),cwd,executable,agent,settings:options=connections()}={}){
  const win=process.platform==='win32';
  const canonical=file=>{
    let name=path.resolve(file);
    try{name=fs.realpathSync(name);}catch{}
    return win?name.toLowerCase():name;
  };
  const here=cwd&&canonical(cwd),privateBin=canonical(path.resolve(appBin,'../runtime'));
  const project=here&&here!==canonical(home)&&here!==path.parse(here).root;
  function allowed(file){
    const key=canonical(file);
    return key!==privateBin&&key!==here&&!(project&&key.startsWith(here+path.sep));
  }
  const dirs=searchFolders({env,home}).filter(allowed);
  const agents=[],launchers=new Map();
  function add({id,name,protocol,command:file,args=[],wsl},pkg,custom=false){
    const special=wsl&&win&&env.SystemRoot?path.join(env.SystemRoot,'System32','wsl.exe'):null;
    const cmd=wsl?special&&usable(special)&&{command:special,prefix:['--distribution',wsl,'--cd','.', '--exec',file]}:
      file&&path.isAbsolute(file)&&nativeLauncher(file,pkg,id,dirs);
    let resolved;
    try{if(file&&!wsl)resolved=fs.realpathSync(file);}catch{}
    const identity=hash(JSON.stringify([protocol,file,resolved,args,wsl,cmd?.command,cmd?.prefix]));
    const entry={id,name,protocol,identity,available:!!cmd,custom,location:file,wsl,
      status:cmd?'detected':file&&path.isAbsolute(file)&&isFile(file)?'unsupported':'missing'};
    if(cmd){
      const nativePath=wsl?[]:[path.dirname(cmd.command),path.dirname(file)];
      if(!wsl&&!cmd.prefix.length&&!win){
        // POSIX npm links use /usr/bin/env node. Restore only the selected
        // launcher's runtime path if the GUI inherited a minimal PATH.
        const nodeDir=dirs.find(d=>usable(path.join(d,'node')));
        if(nodeDir)nativePath.push(nodeDir);
      }
      launchers.set(id,{...entry,...cmd,prefix:[...cmd.prefix,...args],nativePath,dirs});
    }
    agents.push(entry);
  }
  for(const [id,name,protocol,pkg,args] of clients){
    const custom=id==='pi'&&executable&&executable!=='pi'?executable:env['VIDBRICKS_'+id.toUpperCase()];
    const explicit=custom&&custom!==id?custom:undefined;
    // An unavailable explicit launcher must not silently select another account.
    if(explicit){
      add({id,name,protocol,command:explicit,args},pkg);
      continue;
    }
    const candidates=new Map();
    if(!(id==='pi'&&env.VIDBRICKS_SYSTEM_PI==='off'))for(const dir of dirs){
      for(const filename of win?[id+'.exe',id+'.cmd']:[id]){
        const file=path.join(dir,filename);
        if(!usable(file)||!allowed(file))continue;
        const real=canonical(file);
        if(!candidates.has(real))candidates.set(real,file);
      }
    }
    const files=[...candidates.values()];
    add({id,name,protocol,command:files[0],args},pkg);
    for(const file of files.slice(1)){
      const key=id+'-'+hash(file).slice(0,10);
      if(options.links?.some(link=>link.id===key))continue;
      const parent=path.dirname(file);
      const suffix=path.basename(parent)==='bin'?path.basename(path.dirname(parent)):path.basename(parent);
      add({id:key,name:name+' · '+suffix,protocol,command:file,args},pkg);
    }
  }
  for(const item of options.links??[])add(profile(item),null,true);
  agents.sort((a,b)=>a.name.localeCompare(b.name,'en'));
  agents.push({id:'external',name:'Agent APP / Terminal',protocol:'external',identity:'external',available:true,status:'external'});
  const choice=options.choice;
  const explicit=agent||env.VIDBRICKS_AGENT||(executable?'pi':undefined);
  const preferred=explicit??(agents.find(p=>p.available&&p.id===choice?.id&&p.identity===choice.identity)?.id??'');
  const visible={agents,apps:installedApps(home,env),preferred,explicit:!!explicit,missingPreference:!!(choice&&!explicit&&!preferred)};
  // Callers can only serialize the public list, never launcher arguments.
  return Object.defineProperty(visible,'resolve',{value(id=preferred,identity){
    if(!id)throw Error('请先选择本机 Agent 或连接外部会话');
    const row=id==='external'?agents.at(-1):launchers.get(id);
    if(!row)throw Error('所选 Agent 不可用，请重新检测或指定启动器');
    if(identity&&identity!==row.identity)throw Error('Agent 启动路径已变化，请重新选择');
    return row;
  }});
}

// Preserve the user's environment. The desktop/npm wrappers can prepend the
// private VidBricks runtime or a project .bin; these must not shadow the client.
export function agentEnvironment(entry,source=process.env,cwd){
  const env={...source};
  if(cwd&&!entry.wsl&&process.platform!=='win32')env.PWD=path.resolve(cwd);
  const key=Object.keys(env).find(k=>k.toLowerCase()==='path')||'PATH';
  if(process.platform==='win32')for(const k of Object.keys(env))if(k!==key&&k.toLowerCase()==='path')delete env[k];
  const runtime=path.resolve(appBin,'../runtime');
  if(env.npm_execpath&&path.resolve(env.npm_execpath)===path.resolve(appBin,'../npm/bin/npm-cli.js'))delete env.npm_execpath;
  const cleanPath=s=>process.platform==='win32'?path.resolve(s).toLowerCase():path.resolve(s);
  const current=[...(env[key]||'').split(path.delimiter),...entry.nativePath??[]].filter(s=>{
    const dir=s.replace(/^"|"$/g,'');
    return path.isAbsolute(dir)&&cleanPath(dir)!==cleanPath(runtime)&&!/(^|[\\/])node_modules[\\/]\.bin[\\/]?$/i.test(dir);
  });
  env[key]=[...new Set(current)].join(path.delimiter);
  return env;
}

export function agentArguments(entry,cwd){
  if(!entry.wsl)return entry.prefix;
  if(!path.posix.isAbsolute(cwd)||/[\r\n\0]/.test(cwd))throw Error('WSL 需要有效的工程工作目录');
  const args=entry.prefix.slice();
  args[args.indexOf('--cd')+1]=cwd;
  return args;
}

// The OS file chooser and CLI are trusted local controls. The web editor
// only ever sends an ID from the catalog and never invokes these operations.
export function desktopAgents(action='status',value){
  if(action==='use')preferAgent(value);
  else if(action==='unlink')unlinkAgent(value);
  else if(protocols.includes(action)){
    const id='local-'+hash(JSON.stringify([value,action])).slice(0,12);
    const base=path.basename(value).replace(/\.(?:cmd|exe|com|[cm]?js)$/i,'').toLowerCase();
    const match=clients.find(([key,,protocol])=>key===base&&protocol===action);
    const name=(match?.[1]??path.basename(value))+' ('+action.toUpperCase()+')';
    const item=profile({id,name,protocol:action,command:value,args:match?.[4]});
    if(!nativeLauncher(item.command,null,item.id,searchFolders()))
      throw Error('请选择可执行文件或 JS 启动器 / Select an executable or JavaScript entry point');
    if(!agentCatalog().agents.some(a=>a.id===id))linkAgent(item);
  }else if(action!=='status')throw Error('未知连接操作');
  const {agents,preferred,apps}=agentCatalog();
  const entries=agents.filter(a=>a.available||a.custom);
  const list=entries.filter(a=>a.available&&a.protocol!=='external').map(a=>a.name);
  const source=list.join(' · ')||(process.env.VIDBRICKS_LANGUAGE==='en'?'Terminal or app handoff':'终端或 APP 交接');
  return {source,preferred,agents:entries,apps};
}
