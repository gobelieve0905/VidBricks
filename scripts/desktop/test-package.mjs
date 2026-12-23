import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {validTestTag,displayVersion} from '../../runtime/build-identity.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const {version,name}=read(path.resolve(import.meta.dirname,'../../package.json'));
const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'/usr/bin/tar';
const root=path.resolve(import.meta.dirname,'../..');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
export function nextTag({commit,day,existing=[],step=1}){
  if(!/^[a-f0-9]{40}$/.test(commit)||!Number.isSafeInteger(step)||step<1)throw Error('无效的构建参数');
  let maximum=0n;
  for(const entry of existing){
    const id=entry.replace(/^test\//,'');
    if(!id.startsWith(version+'-'))continue;
    const suffix=id.slice(version.length+1);
    const match=/^test-p(\d+)\./.exec(suffix);
    if(match&&validTestTag(suffix)&&BigInt(match[1])>maximum)maximum=BigInt(match[1]);
  }
  const tag='test-p'+(maximum+BigInt(step))+'.'+day+'.'+commit.slice(0,7);
  if(!validTestTag(tag))throw Error('测试包标识无效');
  return tag;
}
export function selectTestTag(ref,{step=1}={}){
  const commit=git('rev-parse','HEAD');
  if(ref!==undefined){
    const prefix='test/'+version+'-';
    const tag=ref.slice(prefix.length);
    if(!ref.startsWith(prefix)||!tag.startsWith('test-p')||!validTestTag(tag)||
      !commit.startsWith(tag.split('.').at(-1))||git('rev-parse','--verify','refs/tags/'+ref+'^{commit}')!==commit)
      throw Error('测试标签必须匹配当前版本、提交及本地 Git 标签');
    return tag;
  }
  const existing=git('tag','--list','test/'+version+'-test-p*').split('\n');
  const output=path.join(root,'qa/test-packages');
  if(fs.existsSync(output))existing.push(...fs.readdirSync(output));
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'})
    .format(new Date()).replaceAll('-','');
  return nextTag({commit,day,existing,step});
}
export function testTag(env=process.env){
  const tag=env.VIDBRICKS_TEST_TAG||undefined;
  if(tag&&!validTestTag(tag))throw Error('测试包标识无效');
  if(env.VIDBRICKS_PREVIEW==='1'&&!tag)throw Error('测试包缺少标识');
  if(env.VIDBRICKS_PREVIEW==='0'&&tag)throw Error('正式包不能带测试标识');
  return tag;
}

// Stamp only the fresh npm pack output. The checkout and dependency versions
// stay unchanged, and every downstream copy uses this exact same archive.
export function stampArchive(file,tag=testTag()){
  if(!tag)return;
  if(!validTestTag(tag))throw Error('测试包标识无效');
  const dir=path.dirname(path.resolve(file));
  const temp=fs.mkdtempSync(path.join(dir,'.test-stamp-'));
  try {
    fs.copyFileSync(file,path.join(temp,'source.tgz'));
    execFileSync(tar,['-xzf','source.tgz'],{cwd:temp});
    const manifest=path.join(temp,'package/package.json');
    const pkg=read(manifest);
    if(pkg.name!==name||pkg.version!==version||pkg.vidbricksTestTag!==undefined)throw Error('需要当前版本的新构建');
    const write=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n');
    write(manifest,{...pkg,vidbricksTestTag:tag});
    const plugin=path.join(temp,'package/plugins/vidbricks/.codex-plugin/plugin.json');
    write(plugin,{...read(plugin),version:displayVersion({version,testTag:tag})});
    execFileSync(tar,['-czf','tagged.tgz','package'],{cwd:temp,env:{...process.env,COPYFILE_DISABLE:'1'}});
    fs.renameSync(path.join(temp,'tagged.tgz'),file);
  }finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})}
}

export function labelPackages(dir,tag=testTag()){
  if(!validTestTag(tag))throw Error('测试包标识无效');
  const cli=name+'-'+version+'.tgz';
  const pkg=JSON.parse(execFileSync(tar,['-xzOf',cli,'package/package.json'],{cwd:dir}));
  if(pkg.vidbricksTestTag!==tag||pkg.version!==version||pkg.name!==name)throw Error('测试标识与内置 CLI 不一致');
  const id=displayVersion({version,testTag:tag});
  const files=[cli,'VidBricks-Codex.zip','VidBricks-Skill-v'+version+'.zip','VidBricks-Skill-v'+version+'.md',
    ...['mac-arm64.dmg','mac-arm64.zip','win-x64-Setup.exe','win-x64-Portable.zip'].map(end=>'VidBricks-'+version+'-'+end)];
  const moves=[];
  for(const item of files){
    const from=path.join(dir,item);
    if(!fs.lstatSync(from,{throwIfNoEntry:false})?.isFile())continue;
    const to=path.join(dir,item.includes(version)?item.replace(version,id):'VidBricks-Codex-'+id+'.zip');
    if(fs.lstatSync(to,{throwIfNoEntry:false}))throw Error('目标已存在 '+to);
    moves.push([from,to]);
  }
  for(const [from,to] of moves)fs.renameSync(from,to);
  console.log(id);
}
if(import.meta.main){
  const [action,file]=process.argv.slice(2);
  if(action==='ci'){
    const ref=process.env.GITHUB_REF_NAME;
    const tagged=process.env.GITHUB_REF_TYPE==='tag'&&ref?.startsWith('test/');
    // A named Git tag is stable across rebuilds. Untagged runs have no shared
    // local output directory. Pair run and attempt without reserving a fixed retry limit.
    let tag;
    if(tagged)tag=selectTestTag(ref);
    else{
      const run=Number(process.env.GITHUB_RUN_NUMBER),attempt=Number(process.env.GITHUB_RUN_ATTEMPT);
      if(![run,attempt].every(n=>Number.isSafeInteger(n)&&n>0))throw Error('工作流运行编号或重试次数无效');
      const diagonal=run+attempt-2;
      tag=selectTestTag(undefined,{step:diagonal*(diagonal+1)/2+attempt});
    }
    fs.appendFileSync(process.env.GITHUB_OUTPUT,'tag='+tag+'\n');
  }else if(action==='stamp')stampArchive(file);
  else if(action==='label')labelPackages(file);
  else if(action==='check'){
    const tag=read(file).vidbricksTestTag;
    if(tag!==testTag())throw Error('应用与 CLI 测试标识不一致');
    process.stdout.write(tag||'');
  }else throw Error('未知构建操作');
}
