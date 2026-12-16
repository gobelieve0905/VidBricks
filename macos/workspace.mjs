import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';

const resources = path.dirname(fileURLToPath(import.meta.url));
const agent = path.join(resources,'agent/bin.mjs');
const archive = path.join(resources,'agent.tgz');
const npm = path.join(resources,'npm/bin/npm-cli.js');
const file = name => fs.statSync(name,{throwIfNoEntry:false})?.isFile() === true;
const send = data => process.stdout.write(JSON.stringify(data)+'\n');
const fail = message => {throw new Error(message)};
function read(root,name,optional=false) {
  const p=path.join(root,name);
  if (!file(p)) {
    if(optional)return null;
    fail('这个文件夹没有 package.json。请选择包含该文件的 Remotion 工程文件夹。');
  }
  try {return JSON.parse(fs.readFileSync(p,'utf8'));}
  catch {fail(`${name} 无法读取，请检查文件内容和访问权限。`);}
}
function local(root,name) {
  if (typeof name!=='string'||!name||name.startsWith('-')||path.isAbsolute(name)||/[\0\r\n]/.test(name)) return false;
  const p=path.resolve(root,name);
  return p.startsWith(root+path.sep) && fs.existsSync(p) && fs.realpathSync(p).startsWith(root+path.sep);
}
const entryFile = (root,name) => local(root,name)&&/\.[cm]?[jt]sx?$/.test(name)&&file(path.resolve(root,name));
// Read conventional Studio entry arguments as data. Never execute the project's npm scripts.
function studioHints(pkg){
  return Object.values(pkg.scripts??{}).flatMap(s=>{
    if(typeof s!=='string') return [];
    const match=s.match(/(?:^|\s)(?:remotion|remotion-studio-agent)\s+studio\s+([^\s;&|]+)([^;&|]*)/);
    if(!match)return [];
    const unquote=x=>x?.replace(/^['"]|['"]$/g,'');
    return [{entry:unquote(match[1]),publicDir:unquote(match[2].match(/\s--public-dir(?:=|\s+)(\S+)/)?.[1])}];
  });
}
export function inspect(folder,override){
  if(!fs.existsSync(folder))fail('找不到工程文件夹，可能已移动。请重新选择。');
  const root=fs.realpathSync(folder);
  const pkg=read(root,'package.json');
  const spec=read(root,'remotion-agent-project.json',true);
  const deps={...pkg?.dependencies,...pkg?.devDependencies};
  if (!deps.remotion && !file(path.join(root,'node_modules/remotion/package.json'))) fail('没有找到 Remotion。请选择视频工程的根目录，而不是 MP4、素材目录或上级文件夹。');
  const hints=studioHints(pkg);
  const names=['src/index','src/remotion/index','remotion/index','src/entry','index'].flatMap(base=>['tsx','jsx','ts','js'].map(ext=>`${base}.${ext}`));
  const candidates=[...hints.map(h=>h.entry),...names];
  const entry=override || spec?.entry || candidates.find(n=>entryFile(root,n));
  if(!entryFile(root,entry))return {pick:true};
  const selected=path.relative(root,path.resolve(root,entry));
  const publicDir=spec?.publicDir??hints.find(h=>path.resolve(root,h.entry)===path.join(root,selected))?.publicDir;
  if(publicDir && (!local(root,publicDir)||!fs.statSync(path.resolve(root,publicDir)).isDirectory()))fail('找不到指定的公开素材目录。请检查工程是否完整。');
  const required=['remotion','@remotion/cli','react','react-dom'];
  const missing=[...new Set([...required,...Object.keys(deps)])].filter(name=>!file(path.join(root,'node_modules',name,'package.json')));
  if(missing.some(name=>!deps[name]))fail('工程缺少 Remotion、React 或 Studio 依赖声明。请使用完整的 Remotion 工程。');
  if(missing.length && ['yarn.lock','pnpm-lock.yaml','bun.lock','bun.lockb'].some(n=>file(path.join(root,n)))&&!file(path.join(root,'package-lock.json')))fail('该工程使用其他包管理器。当前只可自动安装 npm 工程，请选择已备好依赖的版本。');
  const id=spec?.compositions?.[0]?.id;
  return {entry:`./${selected.split(path.sep).join('/')}`,publicDir,install:!!missing.length,editable:!!spec,composition:typeof id==='string'&&/^[\w-]+$/.test(id)?id:undefined};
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
        else fail('内置依赖包含意外的链接或特殊文件，请重新安装应用。');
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
async function createFromTemplate(folder){
  let created=false;
  try {
    send({progress:'正在创建标准工程…'});
    fs.mkdirSync(folder);
    created=true;
    // Copy only the packaged project. Dependencies go through the same checks as imports.
    for (const name of ['package.json','package-lock.json','remotion-agent-project.json',
      'remotion-agent-refine.json','src','public','vendor','README.md']) {
      await fs.promises.cp(path.join(base,name),path.join(folder,name),{recursive:true,errorOnExist:true,force:false});
    }
  } catch (error) {
    if (!created && error.code==='EEXIST') fail('这个名称已被使用，请换个名字。不会覆盖原文件。');
    fail(`创建工程失败：${error.message}`);
  }
}
let active;
function stopActive(){
  if (!active) return;
  // Windows terminates a process on SIGTERM without running its JS handlers.
  if (active.connected) active.disconnect();
  else active.kill();
}
function run(root,args,output){
  active=spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:output?['ignore','pipe','inherit','ipc']:['ignore','ignore','inherit'],env:{...process.env,PATH:[path.dirname(process.execPath),process.env.PATH].filter(Boolean).join(path.delimiter)}});
  if(output)createInterface({input:active.stdout}).on('line',output);
  return once(active,'exit').then(([code])=>{active=null;return code;});
}
async function main(){
  const [mode,folder,override]=process.argv.slice(2);
  if(mode==='clients'){
    const {prepareClients}=await import('./agent/src/client-plugins.mjs');
    return send(prepareClients(folder));
  }
  if(mode==='plugin'){
    const {managePi}=await import('./agent/src/pi-runtime.mjs');
    return send(managePi(folder,npm));
  }
  if(mode==='inspect')return send(inspect(folder,override));
  if(!['new','open','install'].includes(mode))fail('无法识别的操作。');
  if(mode==='new')await createFromTemplate(folder);
  cancellation.signal.throwIfAborted();
  let plan=inspect(folder,override);
  if(plan.pick)fail('入口已更改，请重新选择工程。');
  if(plan.install){
    if(mode==='open')fail('依赖发生变化，请重新打开工程确认安装。');
    const lock=path.join(folder,'package-lock.json');
    const standard=path.join(base,'package-lock.json');
    const archivePath=path.join(folder,'vendor',`remotion-studio-agent-${read(path.join(resources,'agent'),'package.json').version}.tgz`);
    if(!fs.existsSync(path.join(folder,'node_modules'))&&file(lock)&&file(standard)&&file(archivePath)&&
       fs.readFileSync(lock).equals(fs.readFileSync(standard))&&fs.readFileSync(archivePath).equals(fs.readFileSync(archive))&&
       JSON.stringify(read(folder,'package.json').dependencies)===JSON.stringify(read(base,'package.json').dependencies)){
      send({progress:'正在使用内置 Remotion 初始化工程…'});
      const stage=fs.mkdtempSync(path.join(folder,'.remotion-runtime-'));
      try{
        const source=path.join(base,'node_modules'),dest=path.join(stage,'node_modules');
        if(process.platform==='win32'){
          await copyWindowsRuntime(source,dest,percent=>send({progress:`正在准备内置依赖… ${percent}%`}),cancellation.signal);
        }else{
          await fs.promises.cp(source,dest,{recursive:true,verbatimSymlinks:true,mode:fs.constants.COPYFILE_FICLONE});
        }
        cancellation.signal.throwIfAborted();
        fs.renameSync(path.join(stage,'node_modules'),path.join(folder,'node_modules'));
      }finally{fs.rmSync(stage,{recursive:true,force:true})}
    }else{
    if(mode==='new')fail('内置样板校验失败，请重新完整解压或安装应用。');
    send({progress:'正在准备依赖，首次安装可能需要几分钟…'});
    const fresh=!fs.existsSync(path.join(folder,'node_modules')) && file(path.join(folder,'package-lock.json'));
    const flags=[fresh?'ci':'install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1'];
    if(await run(folder,[npm,...flags])!==0)fail('依赖安装失败。请检查网络、磁盘空间，以及工程里的 vendor 文件夹是否完整，再重新打开。');
    }
    plan=inspect(folder,override);
    if(plan.install||plan.pick)fail('依赖仍不完整，请检查工程是否包含全部本地素材包和依赖。');
  }
  cancellation.signal.throwIfAborted();
  send({progress:'正在启动 Studio…'});
  const args=[agent,'studio',plan.entry,'--no-open'];
  if(plan.publicDir)args.push(`--public-dir=${plan.publicDir}`);
  let ready=false,reason='无法启动 Studio。请检查工程入口和 Remotion 版本。';
  const timer=setTimeout(()=>{reason='启动超时。请检查工程后重试。';stopActive();},90000);
  const code=await run(folder,args,line=>{
    if(line.includes('后台版本不同'))reason=' 旧版后台仍在运行。请先保存工作，再运行新版附带的 remotion-studio-agent stop，或重新登录系统。';
    const m=line.match(/^Remotion Agent Studio: (http:\/\/localhost:\d+\/#remotion-agent=[a-f0-9]{64})$/);
    if(!m||ready)return;
    clearTimeout(timer);ready=true;
    const url=new URL(m[1]);if(plan.composition)url.pathname='/'+plan.composition;
    send({ready:url.href});
  });
  clearTimeout(timer);
  if(!ready||code!==0)fail(`${reason}（退出码：${code ?? '已停止'}）`);
}
if(process.argv[1] && path.relative(process.argv[1],fileURLToPath(import.meta.url))===''){
  const stop=()=>{cancellation.abort();stopActive();};
  process.once('SIGTERM',stop);
  const monitor=['new','open','install'].includes(process.argv[2]);
  if(monitor)process.stdin.on('end',stop).resume();
  main().catch(error=>{send({error:error.message});process.exitCode=1;}).finally(()=>{if(monitor)process.stdin.pause();});
}
