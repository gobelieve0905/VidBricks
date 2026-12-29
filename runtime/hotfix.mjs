import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {hash,saveJson} from '../src/files.mjs';
import {stateDir} from '../src/state.mjs';
import {nodeFiles,probeNode} from './node-hotfix.mjs';
import publisher from './hotfix-key.mjs';
import {bundle,root} from './build.mjs';

export const base=JSON.parse(fs.readFileSync(path.join(root,'../package.json'))).version;
const editor=path.join(root,'src/editor');
const limit=1024*1024;
const ui=(zh,en)=>process.env.VIDBRICKS_LANGUAGE==='en'?en:zh;
const allowed=new Set(fs.readdirSync(editor,{withFileTypes:true})
  .filter(item=>item.isFile()&&/^(?:[a-z-]+\.mjs|editor\.css)$/.test(item.name)).map(item=>item.name));

function validate(payload,fresh) {
  const modern=payload?.format==='vidbricks-hotfix-v2';
  if((!modern&&payload?.format!=='vidbricks-editor-v1')||payload.base!==base||
    !Number.isSafeInteger(payload.sequence)||payload.sequence<1||
    !Number.isSafeInteger(payload.expires)||(fresh&&payload.expires<=Date.now()))
    throw Error(ui('补丁版本不匹配或已过期','Incompatible or expired hotfix'));
  const {files,rollout,revoke}=payload;
  if(rollout!==undefined&&(!modern||!Number.isInteger(rollout)||rollout<0||rollout>100))
    throw Error('Invalid hotfix rollout');
  if(revoke!==undefined&&(!modern||!Array.isArray(revoke)||!revoke.length||revoke.length>256||
    new Set(revoke).size!==revoke.length||revoke.some(n=>!Number.isSafeInteger(n)||n<1||n>=payload.sequence)))
    throw Error('Invalid hotfix revocation');
  if(!files||typeof files!=='object'||Array.isArray(files))throw Error('Invalid hotfix files');
  for(const [name,item] of Object.entries(files)){
    if((!allowed.has(name)&&!(modern&&nodeFiles.has(name)))||typeof item?.source!=='string'||!item.source.trim()||
      Buffer.byteLength(item.source)>256*1024||hash(item.source)!==item.sha256)
      throw Error(ui('补丁文件或摘要无效','Invalid hotfix file or digest'));
  }
  return payload;
}

export function decode(bytes,{key=publisher,fresh=true}={}){
  if(bytes.length>limit)throw Error('Hotfix exceeds 1 MiB');
  let payload,signature;
  try {({payload,signature}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}
  catch {throw Error(ui('补丁格式无效，未安装，请稍后重试','Invalid hotfix JSON. Not installed. Retry later'));}
  if(typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature)||
    Buffer.from(signature,'base64').toString('base64')!==signature||!verify(null,Buffer.from(JSON.stringify(payload)),key,Buffer.from(signature,'base64')))
    throw Error(ui('编辑器补丁签名无效','Invalid editor hotfix signature'));
  validate(payload,fresh);
  // current() reuses this object after verifying the file. No caller may
  // change code or policy between verification and the lazy Node import.
  for(const item of Object.values(payload.files))Object.freeze(item);
  Object.freeze(payload.files);
  if(payload.revoke)Object.freeze(payload.revoke);
  return Object.freeze(payload);
}

// Keep Node sources out of the browser build.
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

export const hasEditor=patch=>patch&&Object.keys(patch.files).some(name=>allowed.has(name));

export async function buildEditor(patch,art={}){
  const files=Object.fromEntries(Object.entries(patch?.files??{}).filter(([name])=>allowed.has(name)));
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

export async function preflight(patch,options){
  validate(patch,true);
  const css=patch.files['editor.css'];
  if(css){
    const {transform}=await import('esbuild');
    const {warnings}=await transform(css.source,{loader:'css',logLevel:'silent'});
    if(warnings.length)throw Error(warnings[0].text);
  }
  if(hasEditor(patch))await buildEditor(patch);
  await probeNode(patch,options);
}

function read(file){
  const before=fs.lstatSync(file);
  if(!before.isFile()||before.size>limit)throw Error('Invalid hotfix size or type');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const stat=fs.fstatSync(fd);
    if(!stat.isFile()||stat.size>limit||stat.ino!==before.ino||stat.dev!==before.dev)
      throw Error('Hotfix file changed');
    const bytes=Buffer.alloc(stat.size);
    let offset=0;
    while(offset<bytes.length){
      const n=fs.readSync(fd,bytes,offset,bytes.length-offset,null);
      if(!n)throw Error('Truncated hotfix file');
      offset+=n;
    }
    return bytes;
  }finally{fs.closeSync(fd);}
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

function httpFailure({status,headers}){
  const retry=headers.get('retry-after'),reset=headers.get('x-ratelimit-reset');
  const code=' (HTTP '+status+')';
  if(status===429||status===403&&(headers.get('x-ratelimit-remaining')==='0'||retry)){
    const now=Date.now();
    const at=retry?(/^\d+$/.test(retry)?now+Number(retry)*1000:Date.parse(retry)):Number(reset)*1000;
    const time=new Date(at);
    const when=at>now&&Number.isFinite(time.getTime())?
      time.toLocaleString(ui('zh-CN','en-GB'),{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'';
    return ui('请求限流','Rate limited')+code+(when?ui('，请在 '+when+' 后重试',' · retry after '+when):ui('，请稍后重试',' · retry later'));
  }
  if(status===403)return ui('访问被拒绝，请检查网络或代理','Access denied. Check network or proxy')+code;
  return ui('下载失败，请稍后重试','Download failed. Retry later')+code;
}

async function download(request,timeout){
  const file='updates/editor/'+base+'.json';
  const sources=[
    ['GitHub Raw','https://raw.githubusercontent.com/gobelieve0905/VidBricks/main/'+file,'application/json'],
    ['GitHub API','https://api.github.com/repositories/1498777289/contents/'+file,'application/vnd.github.raw+json']
  ];
  const deadline=Date.now()+timeout,failures=[];
  const tooLarge=Error(ui('补丁超过 1 MiB，已拒绝','Hotfix exceeds 1 MiB'));
  for(const [name,url,accept] of sources){
    const signal=AbortSignal.timeout(Math.max(1,Math.ceil((deadline-Date.now())/(sources.length-failures.length))));
    try{
      const response=await request(url,{headers:{Accept:accept,'User-Agent':'VidBricks'},redirect:'error',signal});
      if(response.status!==200){
        await response.body?.cancel();
        if(response.status===404)return;
        failures.push(name+' · '+httpFailure(response));
        continue;
      }
      let size=0;
      const data=[];
      if(Number(response.headers.get('content-length'))>limit){
        await response.body?.cancel();
        throw tooLarge;
      }
      for await(const chunk of response.body){
        size+=chunk.length;
        if(size>limit)throw tooLarge;
        data.push(chunk);
      }
      return Buffer.concat(data);
    }catch(error){
      if(error===tooLarge)throw error;
      const timedOut=signal.aborted||error.name==='TimeoutError';
      failures.push(name+' · '+(timedOut?ui('连接超时','Timed out'):ui('连接失败，请检查网络或代理','Connection failed. Check network or proxy')));
    }
  }
  throw Error(failures.join(' / '));
}

// Each installation is an immutable full overlay. A rejection marker preserves
// the high-water mark so a failed update is never installed again automatically.
// Keep hotfix state on the same writable, stable root as the daemon and Agent
// Host. `stateDir` already falls back when the user's home is read-only.
export function hotfixStore({home=process.env.VIDBRICKS_HOME||stateDir,
  key=publisher,request=fetch}={}){
  const publicKey=typeof key==='string'?createPublicKey(key):key;
  const fingerprint=hash(publicKey.export({type:'spki',format:'der'})).slice(0,24);
  const dir=path.resolve(home,'hotfix',base,fingerprint);
  // The configured home may itself be a relocated directory. Never follow
  // links inside the hotfix tree to read, publish or overwrite other files.
  function storage(){
    for(const folder of [path.dirname(path.dirname(dir)),path.dirname(dir),dir]){
      const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
      if(stat&&!stat.isDirectory())throw Error('Invalid hotfix directory');
    }
  }
  const marked=file=>Boolean(fs.lstatSync(file,{throwIfNoEntry:false}));
  const legacy=path.join(dir,'candidate.json');
  const candidate=n=>path.join(dir,'candidate-'+n+'.json');
  const file=digest=>path.join(dir,digest+'.json');
  const disabled=n=>path.join(dir,'p'+n+'.disabled');
  const revoked=n=>path.join(dir,'p'+n+'.revoked');
  const cohort=path.join(dir,'cohort');
  const receipt=slot=>path.join(dir,'accepted-'+slot+'.json');

  // A random local bucket is shared by all processes, including concurrent
  // first checks. Never send a machine identifier or a bucket to GitHub.
  function bucket(create=true){
    if(create&&!marked(cohort)){
      try {publish(cohort,randomUUID());}catch(error){if(error.code!=='EEXIST')throw error;}
    }
    const seed=read(cohort);
    if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(seed.toString()))throw Error('Invalid hotfix cohort');
    return parseInt(hash(seed).slice(0,8),16)%100;
  }
  function eligible(patch,create=true){
    return patch.rollout===undefined||patch.rollout===100||patch.rollout>0&&bucket(create)<patch.rollout;
  }
  const withdrawal=patch=>patch.revoke&&patch.rollout===0&&!Object.keys(patch.files).length;
  function revoke(patch){
    for(const n of (patch.revoke??[]).toSorted((a,b)=>a-b)){
      if(!marked(revoked(n)))saveJson(revoked(n),{by:patch.sequence,at:Date.now()});
    }
  }
  // Diagnostic writes never block recovery or include exception text,
  // project paths, signed source code, prompts or model responses.
  function note(action,outcome,sequence){
    try {storage();saveJson(path.join(dir,'last-'+action+'.json'),{at:Date.now(),outcome,sequence});}catch{}
  }

  // Only committed receipts count. A partial download or a stray file with a
  // large sequence must neither be loadable nor block future installations.
  function entries(){
    storage();
    try {return fs.readdirSync(dir);}
    catch(err){if(err.code==='ENOENT')return [];throw err;}
  }
  const slots=()=>entries().filter(f=>/^accepted-[1-9]\d*\.json$/.test(f))
    .map(f=>Number(f.slice(9,-5))).filter(Number.isSafeInteger).sort((a,b)=>b-a);

  // A slower check in another window must not replace a newer offer.
  // Publish once per sequence, then prune only strictly older candidates.
  const candidates=()=>entries().filter(f=>/^candidate-[1-9]\d*\.json$/.test(f))
    .map(f=>Number(f.slice(10,-5))).filter(Number.isSafeInteger).sort((a,b)=>b-a);
  function pending(){
    const [n]=candidates();
    return n?candidate(n):legacy;
  }
  function stageCandidate(bytes,patch){
    const {sequence}=patch;
    const changed=()=>Error(ui('候选补丁已变化，请重新检查','Hotfix changed. Check again.'));
    const [latest]=candidates();
    if(latest>sequence)throw changed();
    if(!latest&&marked(legacy)){
      let old;
      try {old=decode(read(legacy),{key:publicKey,fresh:false});}catch{}
      if(old?.sequence>sequence)throw changed();
    }
    const target=candidate(sequence);
    try {publish(target,bytes);}
    catch(error){
      if(error.code!=='EEXIST')throw error;
      let previous,existing;
      try {
        existing=read(target);
        previous=decode(existing,{key:publicKey,fresh:false});
      }catch{ /* Replace a damaged candidate with the newly verified bytes. */ }
      if(!previous)publish(target,bytes,true);
      else {
        if(JSON.stringify(previous)!==JSON.stringify(patch))throw changed();
        bytes=existing;
      }
    }
    const list=candidates();
    if(list[0]!==sequence||marked(revoked(sequence)))throw changed();
    for(const n of list.slice(1)){
      try {fs.unlinkSync(candidate(n));}catch{}
    }
    return hash(bytes);
  }
  function consent(digest){
    const bytes=read(pending());
    if(hash(bytes)!==digest)throw Error(ui('候选补丁已变化，请重新检查','Hotfix changed. Check again.'));
    return bytes;
  }
  function record(slot){
    let sequence,digest;
    try {({sequence,digest}=JSON.parse(read(receipt(slot))));}
    catch {throw Error('Invalid hotfix receipt');}
    if(!Number.isSafeInteger(sequence)||sequence<1||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))
      throw Error('Invalid hotfix receipt');
    return {sequence,digest};
  }
  const highest=list=>list.length?record(list[0]).sequence:0;
  function rollback(n,reason='manual'){
    if(!Number.isSafeInteger(n)||n<1||current()?.sequence!==n)throw Error('Invalid editor hotfix revision');
    saveJson(disabled(n),{disabled:true,reason,at:Date.now()});
  }
  let cached,stamp;
  function current(excluded){
    try {
      for(const slot of slots()){
        try {
          const {sequence,digest}=record(slot);
          if(excluded?.has(sequence)||marked(disabled(sequence))||marked(revoked(sequence)))continue;
          const target=file(digest);
          const stat=fs.lstatSync(target);
          const id=[sequence,digest,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
          if(stamp===id){
            if(eligible(cached,false))return cached;
            continue;
          }
          const bytes=read(target);
          if(hash(bytes)!==digest)continue;
          // Expiry limits new installations. An accepted offline copy remains usable.
          const patch=decode(bytes,{key:publicKey,fresh:false});
          if(patch.sequence!==sequence||!eligible(patch,false))continue;
          cached=patch;stamp=id;
          return patch;
        }catch { /* Skip a damaged copy and recheck the last signed revision. */ }
      }
    }catch { /* Storage failure must not prevent opening a project. */ }
  }
  function status(){
    const sequence=current()?.sequence??0;
    const info={version:base+(sequence?'-p'+sequence:''),sequence};
    const list=slots();
    try {info.highest=highest(list);}
    catch {
      // Never lower the anti-replay watermark just because a receipt broke.
      info.highest=null;
      info.message=ui('补丁记录损坏，请运行 hotfix diagnose','Damaged hotfix journal. Run hotfix diagnose.');
    }
    return info;
  }
  // Local metadata is not signed. Only emit our own bounded fields and codes.
  const reasons=new Set(['manual','node-init','editor-build','editor-boot','local-boot']);
  const outcomes=new Set([...reasons,'withdrawal','revocations-checked','outside-rollout','staged','processed','none',
    'installed','candidate-failed','verify-failed','policy-failed','preflight-failed','publish-failed',
    'download-failed','storage-failed','expiry-failed']);
  function diagnose(){
    const active=current();
    const result={base,publisher:fingerprint,sequence:active?.sequence??0,highest:0,
      files:Object.keys(active?.files??{}),revisions:[],revoked:[]};
    const metadata=file=>{
      try{return JSON.parse(read(file))??{};}catch{return {};}
    };
    try {
      const list=slots();
      result.revoked=entries().filter(f=>/^p[1-9]\d*\.revoked$/.test(f)).map(f=>Number(f.slice(1,-8))).sort((a,b)=>a-b);
      for(const slot of list){
        const row={slot};
        result.revisions.push(row);
        try {
          const {sequence,digest}=record(slot);
          row.sequence=sequence;
          if(slot===list[0])result.highest=sequence;
          if(marked(revoked(sequence)))row.state='revoked';
          else if(marked(disabled(sequence))){
            row.state='disabled';
            const {reason}=metadata(disabled(sequence));
            if(reasons.has(reason))row.reason=reason;
          }else {
            const bytes=read(file(digest));
            if(hash(bytes)!==digest)throw Error();
            const patch=decode(bytes,{key:publicKey,fresh:false});
            if(patch.sequence!==sequence)throw Error();
            row.state=!eligible(patch,false)?'outside-rollout':sequence===result.sequence?'active':'available';
          }
        }catch(err){row.state=err.code==='ENOENT'?'missing':'invalid';}
      }
      if(list.length&&!result.highest)result.highest=null;
      if(marked(cohort)){
        try {result.bucket=bucket(false);}catch{result.error='cohort';}
      }
      const staged=pending();
      if(marked(staged)){
        try {
          const patch=decode(read(staged),{key:publicKey,fresh:false});
          const {sequence,expires,rollout=100}=patch;
          result.candidate={sequence,expires,rollout,state:marked(revoked(sequence))?'revoked':
            result.highest===null?'blocked':sequence<=result.highest?'superseded':expires<=Date.now()?'expired':
            eligible(patch,false)?'staged':'outside-rollout'};
        }catch {result.candidate={state:'invalid'};}
      }
      for(const action of ['check','install','fallback']){
        const {at,outcome,sequence}=metadata(path.join(dir,'last-'+action+'.json'));
        if(Number.isSafeInteger(at)&&outcomes.has(outcome)){
          result[action]={at,outcome};
          if(Number.isSafeInteger(sequence)&&sequence>0)result[action].sequence=sequence;
        }
      }
    }catch(err){if(err.code!=='ENOENT')result.error='storage';}
    return result;
  }
  async function install(input,expected){
    let stage='verify',n;
    try {
      return await commit(input,expected,(next,sequence)=>{stage=next;n=sequence;});
    }catch(error){
      if(fs.existsSync(dir))note('install',stage+'-failed',n);
      throw error;
    }
  }
  async function commit(input,expected,step){
    if(input.length>limit)throw Error('Hotfix exceeds 1 MiB');
    const bytes=Buffer.from(input);
    const patch=decode(bytes,{key:publicKey});
    const {sequence}=patch;
    step('policy',sequence);
    storage();
    revoke(patch);
    if(withdrawal(patch)){
      note('install','withdrawal',sequence);
      return status();
    }
    if(!eligible(patch))throw Error(ui('不在本次灰度范围','Outside hotfix rollout'));
    const guard=list=>{
      if(marked(revoked(sequence)))throw Error(ui('补丁已撤回','Hotfix revoked'));
      if(sequence<=highest(list))throw Error(ui('已处理该补丁或更高版本','Hotfix already superseded'));
    };
    guard(slots());
    step('preflight',sequence);
    await preflight(patch);
    storage();
    if(expected){
      step('candidate',sequence);
      consent(expected);
    }
    step('policy',sequence);
    if(!eligible(patch))throw Error(ui('不在本次灰度范围','Outside hotfix rollout'));
    step('publish',sequence);
    guard(slots());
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
        if(marked(revoked(sequence)))throw Error(ui('补丁已撤回','Hotfix revoked'));
        note('install','installed',sequence);
        return status();
      }catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw Error(ui('其他窗口正在安装，请重新检查','Concurrent hotfix installation. Check again.'));
  }
  async function check({revocationsOnly=false}={}){
    let stage='download',sequence;
    try {
      if(revocationsOnly&&!slots().length&&!marked(pending()))return status();
      const bytes=await download(request,revocationsOnly?5000:30000);
      stage='verify';
      const patch=bytes&&decode(bytes,{key:publicKey,fresh:false});
      sequence=patch?.sequence;
      stage='storage';
      // Revocations are signed, unconditional safety instructions. Apply
      // before filtering rollout, even when manual activation is pending.
      storage();
      const before=current()?.sequence;
      if(patch?.revoke&&patch.expires>Date.now())revoke(patch);
      const info=status();
      if(before&&patch?.revoke?.includes(before)&&info.sequence!==before)
        info.message=ui('补丁已撤回，当前 v','Hotfix withdrawn · v')+info.version;
      else if(info.highest>info.sequence)
        info.message=ui('补丁已回退，当前 v','Hotfix reverted · v')+info.version;
      if(revocationsOnly){
        if(patch?.revoke){
          stage='expiry';
          validate(patch,true);
        }
        note('check',patch?.revoke?'withdrawal':'revocations-checked',sequence);
        return info;
      }
      if(info.highest===null){
        note('check','storage-failed',sequence);
        return info;
      }
      if(patch&&sequence>info.highest&&!marked(revoked(sequence))){
        stage='expiry';
        validate(patch,true);
        stage='storage';
        if(!eligible(patch)){
          const withdrawn=withdrawal(patch);
          note('check',withdrawn?'withdrawal':'outside-rollout',sequence);
          info.message??=withdrawn?ui('已检查补丁撤回记录','Revocations checked'):ui('暂未进入本次灰度范围','Outside current rollout');
          return info;
        }
        stage='candidate';
        const digest=stageCandidate(bytes,patch);
        note('check','staged',sequence);
        const candidate={version:base+'-p'+sequence,digest};
        if(Object.keys(patch.files).some(name=>nodeFiles.has(name)))
          candidate.message=ui('发现 Node 业务补丁 ','Node hotfix available · ')+candidate.version;
        return candidate;
      }
      note('check',patch?'processed':'none',sequence);
      return info;
    }catch(error){
      note('check',stage+'-failed',sequence);
      throw error;
    }
  }
  async function activate(digest){
    let bytes;
    try {
      bytes=consent(digest);
    }catch(error){
      note('install','candidate-failed');
      throw error;
    }
    return install(bytes,digest);
  }
  return {current,check,activate,install,rollback,status,diagnose,
    fallback:(sequence,reason)=>note('fallback',reason,sequence)};
}

export async function hotfixCommand(action='status',arg,store=hotfixStore()){
  if(action==='status')return store.status();
  if(action==='diagnose')return store.diagnose();
  if(action==='check')return store.check();
  if(action==='revocations')return store.check({revocationsOnly:true});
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
  throw Error('vidbricks hotfix status | diagnose | check | update | install <file> | rollback');
}
