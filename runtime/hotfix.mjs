import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import publisher from './hotfix-key.mjs';
import {bundle,root} from './build.mjs';

export const base=JSON.parse(fs.readFileSync(path.join(root,'../package.json'))).version;
const editor=path.join(root,'src/editor');
const limit=1024*1024;
const ui=(zh,en)=>process.env.VIDBRICKS_LANGUAGE==='en'?en:zh;
const allowed=new Set(fs.readdirSync(editor,{withFileTypes:true})
  .filter(item=>item.isFile()&&/^(?:[a-z-]+\.mjs|editor\.css)$/.test(item.name)).map(item=>item.name));

function validate(payload,fresh) {
  if(payload?.format!=='vidbricks-editor-v1'||payload.base!==base||
    !Number.isSafeInteger(payload.sequence)||payload.sequence<1||
    !Number.isSafeInteger(payload.expires)||(fresh&&payload.expires<=Date.now()))
    throw Error(ui('补丁版本不匹配或已过期','Incompatible or expired hotfix'));
  const files=payload.files;
  if(!files||typeof files!=='object'||Array.isArray(files))throw Error('Invalid hotfix files');
  for(const [name,item] of Object.entries(files)){
    if(!allowed.has(name)||typeof item?.source!=='string'||!item.source.trim()||
      Buffer.byteLength(item.source)>256*1024||hash(item.source)!==item.sha256)
      throw Error(ui('补丁文件或摘要无效','Invalid hotfix file or digest'));
  }
  return payload;
}

export function decode(bytes,{key=publisher,fresh=true}={}){
  if(bytes.length>limit)throw Error('Hotfix exceeds 1 MiB');
  const {payload,signature}=JSON.parse(bytes);
  if(typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature)||
    Buffer.from(signature,'base64').toString('base64')!==signature||!verify(null,Buffer.from(JSON.stringify(payload)),key,Buffer.from(signature,'base64')))
    throw Error(ui('编辑器补丁签名无效','Invalid editor hotfix signature'));
  return validate(payload,fresh);
}

// The overlay exists only in the browser editor build. No extraction, module
// imports in Node, dependency installation or changes to project files.
// Derive the permitted imports from the installed editor, never the patch or
// an opened project's drawing modules. Keep this small map for later builds.
let dependencies;
async function editorImports(){
  if(dependencies)return dependencies;
  const imports=new Set();
  await bundle('src/editor/index.mjs',{onInputs(inputs){
    for(const [file,info] of Object.entries(inputs)){
      if(!file.replaceAll('\\','/').startsWith('src/editor/'))continue;
      for(const edge of info.imports)if(edge.original)imports.add(edge.original);
    }
  }});
  dependencies=imports;
  return imports;
}

export async function buildEditor(patch,art={}){
  const files=patch?.files??{};
  const imports=await editorImports();
  const loaded=new Set();
  const overlay={name:'editor-hotfix',setup(build){
    build.onResolve({filter:/.*/,namespace:'file'},args=>{
      if(path.dirname(args.importer)===editor&&Object.hasOwn(files,path.basename(args.importer))&&!imports.has(args.path))
        throw Error(ui('补丁不能引入新依赖','New hotfix dependency denied')+' '+args.path);
    });
    build.onLoad({filter:/\.mjs$/,namespace:'file'},args=>{
      if(path.dirname(args.path)!==editor)return;
      const name=path.basename(args.path);
      if(!Object.hasOwn(files,name))return;
      loaded.add(name);
      return {contents:files[name].source,loader:'js',resolveDir:editor};
    });
  }};
  const result=await bundle('src/editor/index.mjs',{...art,plugins:[overlay,...(art.plugins??[])]});
  for(const name of Object.keys(files)){
    if(name!=='editor.css'&&!loaded.has(name))throw Error(ui('补丁模块未被编辑器加载','Unused hotfix module')+' '+name);
  }
  return result;
}

export async function preflight(patch){
  validate(patch,true);
  const css=patch.files['editor.css'];
  if(css){
    const {transform}=await import('esbuild');
    const {warnings}=await transform(css.source,{loader:'css',logLevel:'silent'});
    if(warnings.length)throw Error(warnings[0].text);
  }
  await buildEditor(patch);
}

function read(file){
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>limit)throw Error('Invalid editor hotfix size or type');
  return fs.readFileSync(file);
}

// Retain the exact verified bytes. Publish a revision only once, even when
// multiple library windows or a CLI are installing concurrently.
function publish(file,bytes,replace=false){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,bytes,{mode:0o600,flag:'wx',flush:true});
    if(replace)fs.renameSync(tmp,file);
    else fs.linkSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
}

async function download(request){
  const url='https://api.github.com/repositories/1498777289/contents/updates/editor/'+base+'.json';
  const response=await request(url,{headers:{Accept:'application/vnd.github.raw+json','User-Agent':'VidBricks'},
    redirect:'error',signal:AbortSignal.timeout(30000)});
  if(response.status!==200||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();
    if(response.status===404)return;
    if(response.status!==200)throw Error('GitHub HTTP '+response.status);
    throw Error('Hotfix exceeds 1 MiB');
  }
  let size=0;
  const data=[];
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>limit)throw Error('Hotfix exceeds 1 MiB');
    data.push(chunk);
  }
  return Buffer.concat(data);
}

// Each installation is an immutable full overlay. A rejection marker preserves
// the high-water mark so a failed update is never installed again automatically.
export function hotfixStore({home=process.env.REMOTION_AGENT_HOME||path.join(os.homedir(),'.remotion-studio-agent'),
  key=publisher,request=fetch}={}){
  const publicKey=typeof key==='string'?createPublicKey(key):key;
  const fingerprint=hash(publicKey.export({type:'spki',format:'der'})).slice(0,24);
  const dir=path.resolve(home,'hotfix',base,fingerprint);
  const pending=path.join(dir,'candidate.json');
  const file=digest=>path.join(dir,digest+'.json');
  const disabled=n=>path.join(dir,'p'+n+'.disabled');
  const receipt=slot=>path.join(dir,'accepted-'+slot+'.json');

  // Only committed receipts count. A partial download or a stray file with a
  // large sequence must neither be loadable nor block future installations.
  function slots(){
    try {
      return fs.readdirSync(dir).filter(f=>/^accepted-[1-9]\d*\.json$/.test(f))
        .map(f=>Number(f.slice(9,-5))).filter(Number.isSafeInteger).sort((a,b)=>b-a);
    }catch(err){if(err.code==='ENOENT')return [];throw err;}
  }
  function record(slot){
    const {sequence,digest}=JSON.parse(read(receipt(slot)));
    if(!Number.isSafeInteger(sequence)||sequence<1||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))
      throw Error('Invalid hotfix receipt');
    return {sequence,digest};
  }
  const highest=list=>list.length?record(list[0]).sequence:0;
  function rollback(n){
    if(!Number.isSafeInteger(n)||n<1||current()?.sequence!==n)throw Error('Invalid editor hotfix revision');
    saveJson(disabled(n),{disabled:true});
  }
  let cached,stamp;
  function current(excluded){
    try {
      for(const slot of slots()){
        try {
          const {sequence,digest}=record(slot);
          if(excluded?.has(sequence)||fs.existsSync(disabled(sequence)))continue;
          const target=file(digest);
          const stat=fs.lstatSync(target);
          const id=[sequence,digest,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
          if(stamp===id)return cached;
          const bytes=read(target);
          if(hash(bytes)!==digest)continue;
          // Expiry limits new installations. An accepted offline copy remains usable.
          const patch=decode(bytes,{key:publicKey,fresh:false});
          if(patch.sequence!==sequence)continue;
          cached=patch;stamp=id;
          return patch;
        }catch { /* Skip a damaged copy and recheck the last signed revision. */ }
      }
    }catch { /* Storage failure must not prevent opening a project. */ }
  }
  function status(){
    const sequence=current()?.sequence??0;
    return {version:base+(sequence?'-p'+sequence:''),sequence,highest:highest(slots())};
  }
  async function install(input){
    if(input.length>limit)throw Error('Hotfix exceeds 1 MiB');
    const bytes=Buffer.from(input);
    const patch=decode(bytes,{key:publicKey});
    const {sequence}=patch;
    const guard=list=>{
      if(sequence<=highest(list))throw Error(ui('已处理该补丁或更高版本','Hotfix already superseded'));
    };
    guard(slots());
    await preflight(patch);
    const digest=hash(bytes);
    publish(file(digest),bytes,true);
    // Atomically claim the next slot. A competing process must recheck the
    // winning sequence before it can publish a subsequent revision.
    for(let attempt=0;attempt<8;attempt++){
      const list=slots();
      guard(list);
      validate(patch,true);
      const next=(list[0]??0)+1;
      if(!Number.isSafeInteger(next))throw Error('Invalid hotfix journal');
      try {
        publish(receipt(next),JSON.stringify({sequence,digest}));
        return status();
      }catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw Error(ui('其他窗口正在安装，请重新检查','Concurrent hotfix installation. Check again.'));
  }
  async function check(){
    const bytes=await download(request);
    const info=status();
    if(bytes){
      const patch=decode(bytes,{key:publicKey,fresh:false});
      const {sequence}=patch;
      if(sequence>info.highest){
        validate(patch,true);
        // A manual check stages data only. The desktop rechecks user consent
        // after the download before authorizing activation by digest.
        publish(pending,bytes,true);
        return {version:base+'-p'+sequence,digest:hash(bytes)};
      }
    }
    if(info.highest>info.sequence){
      info.message=ui('补丁已回退，当前 v','Hotfix reverted · v')+info.version;
    }
    return info;
  }
  async function activate(digest){
    const bytes=read(pending);
    if(hash(bytes)!==digest)throw Error(ui('候选补丁已变化，请重新检查','Hotfix changed. Check again.'));
    return install(bytes);
  }
  return {current,check,activate,install,rollback,status};
}

export async function hotfixCommand(action='status',arg,store=hotfixStore()){
  if(action==='status')return store.status();
  if(action==='check')return store.check();
  if(action==='update'){
    const candidate=await store.check();
    return candidate.digest?store.activate(candidate.digest):candidate;
  }
  if(action==='activate')return store.activate(arg);
  if(action==='install'&&arg)return store.install(read(arg));
  if(action==='rollback'){
    const patch=store.current();
    if(patch)store.rollback(patch.sequence);
    return store.status();
  }
  throw Error('vidbricks hotfix status | check | update | install <file> | rollback');
}
