import {nativeWorkFiles} from './native-work-files.mjs';
import {presentDesign,acknowledgeDesign} from './design-review.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {TextDecoder} from 'node:util';
import {projectBytes} from './project-size.mjs';
import {z} from 'zod';
import {layerChange} from './layer-tools.mjs';
import {hash} from './files.mjs';
import {emptyState,readState,persist,checkpoint,describe,revision,retain,diffFiles,diffText,historyLimits} from './author-history.mjs';
import {assetFile} from './content-project.mjs';
import {relatedIssues} from '../runtime/creation-diagnostics.mjs';
import {sceneProgram} from '../runtime/creation-native.mjs';
import {scopedPage} from './creation-query.mjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import {nativeCapabilities,runNative} from './author-native.mjs';

// The scratchpad belongs to a task, never to the project manifest. Only the
// host can move a checkpoint between an isolated Studio copy and its chat.
const MiB=1024*1024;
export const workLimits=Object.freeze({files:2048,fileBytes:64*MiB,totalBytes:128*MiB});
const fileName='.author-work.json';
const decoder=new TextDecoder('utf-8',{fatal:true});
const workspaces=new WeakMap();
const rules='Use work/ for files and static relative .js, .mjs and .ts imports. Each run refreshes read-only project/scene.json, manifest.json, values.json, settings.json, task.json (including any editor selection), assets.json and drawings/. Project media are mounted read-only under assets/ by default. Pass assets to limit the mounted set for a deliberate smaller run. JS/TS: top-level await and return, vb.args, await vb.readText(path), vb.readBytes(path), vb.list(dir), vb.writeText(path,text), vb.writeBytes(path,bytes). history, diff and restore cover work/ only. compare before replacing an edited draft. See video_guide document workspace.';
export function resetWorkspace(owner){workspaces.delete(owner);}
export function runtimeNames(){
  const shell=shellPath();
  const js=shell&&/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))&&fs.lstatSync(shell,{throwIfNoEntry:false})?.isFile();
  return [...(js?['javascript','typescript']:[]),...nativeCapabilities()];
}
// Discovery is local to video_run. It cannot tell which tools the client
// can use, and a probe error must not prevent inspection of the task.
export function runtimeStatus(){
  const runtimeScope='Detected video_run languages only. Client-native tools follow their own permissions.';
  try{return {languages:runtimeNames(),runtimeScope};}
  catch{return {languages:null,runtimeScope,runtimeIssue:'Discovery failed. Retry video_workspace status.'};}
}
function checked(name,prefix='work/'){
  if(typeof name!=='string'||!name.startsWith(prefix)||name.length>768||name.split('/').length>32||
      name.split('/').some(p=>!p||p.startsWith('.')||/[. ]$|[\x00-\x1f\\:*?"<>|]/.test(p)||
        /^(?:aux|con|prn|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(p)))throw Error('文件路径无效，请使用 '+prefix+' 下的相对路径');
  return name;
}
export function verifyWorkFiles(files){
  if(files.size>workLimits.files)throw Error('工作文件数量超过上限，请清理中间文件');
  let bytes=0;
  const names=new Set();
  for(const [name,b] of files){
    checked(name);
    const key=name.normalize('NFC').toLowerCase();
    if(names.has(key))throw Error('工作文件名重复或仅大小写不同');
    names.add(key);
    bytes+=b.length;
    if(b.length>workLimits.fileBytes||bytes>workLimits.totalBytes)throw Error('工作文件过大，请分段处理或清理中间文件');
  }
  for(const key of names){
    for(let p=key.lastIndexOf('/');p>=0;p=key.lastIndexOf('/',p-1))
      if(names.has(key.slice(0,p)))throw Error('工作区目录与文件重名');
  }
  return bytes;
}
export function initializeWorkspace({owner,root,persistent,workspaceFile}){
  if(workspaces.has(owner))return;
  const file=workspaceFile??(persistent?path.join(root,fileName):undefined);
  workspaces.set(owner,{file,...(file?readState(file,verifyWorkFiles):emptyState()),tail:Promise.resolve()});
}
export function connectWorkspace(context,copy,report){
  initializeWorkspace(context);
  const state=workspaces.get(context.owner);
  state.native=nativeWorkFiles(copy,workLimits,report,checked);
  for(const [name,data] of state.files){
    try{state.native.publish(new Map(),new Map([[name,data]]));}
    catch(error){report?.({phase:'mountUnavailable',path:name,issue:error.message});}
  }
}
function importNative(state){
  if(!state.native)return;
  const changed=state.native.discover(state.files);
  if(!changed.length)return;
  const files=new Map(state.files),origins=new Map(state.origins);
  for(const [name,data] of changed){
    files.set(name,data);
    // An external write invalidates any capture or generator proof.
    const prior=origins.get(name);
    origins.set(name,{base:prior?.base,initial:prior?.initial});
  }
  verifyWorkFiles(files);
  const next={...state,files,origins,conflictToken:undefined,
    history:[checkpoint(state,'原生文件同步前',undefined,true),...state.history]};
  next.history=retain(next);
  persist(state.file,next);
  Object.assign(state,{files,origins,history:next.history,conflictToken:undefined});
}
export function workspaceCaptures(owner,pinnedOnly=false){
  const state=workspaces.get(owner),captures=[];
  if(!state)return captures;
  for(const [path,{capture}] of state.origins){
    if(!capture||pinnedOnly&&!capture.pinned)continue;
    const data=state.files.get(path);
    let block;
    captures.push({path,revision:revision(data),...structuredClone(capture),mimeType:imageType(data),
      encodedLength:4*Math.ceil(data.length/3),get block(){return block??=image(data);}});
  }
  return captures;
}
function install(root,name,content){
  const target=path.join(root,name);
  fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
  fs.writeFileSync(target,content,{flag:'wx',mode:0o600});
}
function collect(root){
  const files=new Map();
  let bytes=0,entries=0;
  function walk(dir){
    const folder=path.join(root,dir);
    if(!fs.lstatSync(folder).isDirectory())throw Error('工作区不允许链接或设备文件');
    for(const part of fs.readdirSync(folder,{withFileTypes:true})){
      if(++entries>workLimits.files*2)throw Error('中间目录或文件过多');
      const name=checked(dir+'/'+part.name);
      const file=path.join(root,name);
      const stat=fs.lstatSync(file);
      if(stat.isDirectory()){walk(name);continue;}
      if(!stat.isFile()||stat.nlink!==1)throw Error('工作区不允许链接或设备文件');
      if(stat.size>workLimits.fileBytes||(bytes+=stat.size)>workLimits.totalBytes)throw Error('脚本输出超出工作区容量，本次未写入');
      files.set(name,fs.readFileSync(file));
    }
  }
  walk('work');
  verifyWorkFiles(files);
  return files;
}
function decode(bytes){
  try{return decoder.decode(bytes);}
  catch{throw Error('此文件不是 UTF-8 文本，请用 view 查看图片或用脚本按字节读取');}
}
function imageType(file){
  const mimeType=file.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':
    file[0]===255&&file[1]===216&&file[2]===255?'image/jpeg':
    file.toString('ascii',0,4)==='RIFF'&&file.toString('ascii',8,12)==='WEBP'?'image/webp':null;
  if(!mimeType||file.length>8*MiB)throw Error('请查看 8 MiB 以内的 PNG、JPEG 或 WebP 图片');
  return mimeType;
}
function workMedia(file){
  if(file.toString('ascii',0,4)==='RIFF'&&file.toString('ascii',8,12)==='WAVE')
    return {type:'audio',mimeType:'audio/wav',data:file.toString('base64')};
  return image(file);
}
function image(file){
  return {type:'image',mimeType:imageType(file),data:file.toString('base64')};
}
function reportFiles(ctx,files,changed){
  const reports=[];
  for(const path of changed){
    if(!path.endsWith('.json')||files.get(path).length>projectBytes)continue;
    try{
      const raw=JSON.parse(decode(files.get(path)));
      if(!raw?.objects&&!raw?.compositions)continue;
      const program=sceneProgram(raw,ctx.id),objects=program.objects;
      if(!Array.isArray(objects))continue;
      const diagnostics=relatedIssues(program,ctx.settings);
      const units=objects.some(n=>n?.opacity>0&&n.opacity<1)?'opacity 单位是百分比，例如 0.7 表示 0.7%。70% 请传 70。':undefined;
      reports.push({path,objects:objects.length,extracted:program!==raw||undefined,diagnostics,units});
    }catch(error){
      if(path.endsWith('/scene.json'))reports.push({path,issue:error.message.slice(0,300)});
    }
    if(reports.length===8)break;
  }
  return reports;
}
async function runInCopy(ctx,files,args,signal){
  const {root,manifest,scene,settings,task,assets,drawings}=ctx;
  const {language}=args;
  if(!runtimeNames().includes(language))throw Error('本机没有可隔离运行的 '+language+'，请用 video_workspace status 查看能力');
  const command=language==='ffmpeg'||language==='ffprobe';
  if(command?(args.path!=null||args.source!=null):(args.path!=null)===(args.source!=null))
    throw Error(command?'媒体程序仅使用 args 参数数组':'请在 source 与 path 中选择一种脚本来源');
  const source=args.path?decode(get(files,args.path)):args.source;
  if(!command&&(!source||Buffer.byteLength(source)>2*MiB))throw Error('请提交非空脚本，单脚本最多 2 MiB');
  const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-run-')));
  try{
    for(const dir of ['work','assets','project'])fs.mkdirSync(path.join(temp,dir),{mode:0o700});
    for(const [name,bytes] of files)install(temp,name,bytes);
    for(const [key,value] of Object.entries({settings,task,assets,manifest,values:ctx.values})){
      if(value!==undefined)install(temp,'project/'+key+'.json',JSON.stringify(value));
    }
    install(temp,'project/scene.json',scene??'{"objects":[]}');
    for(const [file,text] of Object.entries(drawings??{}))install(temp,'project/'+checked(file,'drawings/'),text);
    const defaultMount=args.assets===undefined;
    const mounted=defaultMount?(assets??[]).map(f=>f.path):args.assets;
    const allowed=new Set((assets??[]).map(f=>f.path));
    const unavailable=[];
    for(const asset of new Set(mounted??[])){
      signal?.throwIfAborted();
      if(!allowed.has(asset))throw Error('素材不在本次授权范围内');
      let from;
      try{from=assetFile(root,(manifest.publicDir??'public')+'/'+asset);}
      catch(error){if(defaultMount){unavailable.push(asset);continue;}throw error;}
      const to=path.join(temp,checked('assets/'+asset,'assets/'));
      fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});
      await fs.promises.copyFile(from,to,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
    }
    signal?.throwIfAborted();
    const js=['javascript','typescript'].includes(language);
    const run=js?(await import('./author-js.mjs')).runScript:runNative;
    const reads=new Set(args.path?[args.path]:[]),writes=new Set();
    const reply=await run({root:temp,source,entry:args.path,onRead:key=>reads.add(key),onWrite:key=>writes.add(key),args:args.args??[],language,signal});
    signal?.throwIfAborted();
    reply.unavailableAssets=unavailable;
    reply.assets=mounted.filter(name=>!unavailable.includes(name));
    if(reply.code!==0)return {reply,source};
    const next=collect(temp),changed=[];
    for(const [k,v] of next){
      if(files.has(k)&&v.equals(files.get(k)))next.set(k,files.get(k));
      else {changed.push(k);writes.add(k);}
    }
    const removed=[...files.keys()].filter(k=>!next.has(k));
    const scenes=reportFiles(ctx,next,changed);
    const inputs=[...reads].filter(k=>files.has(k)&&!writes.has(k)).map(k=>[k,revision(files.get(k))]);
    return {reply:{...reply,changed,removed,...(scenes.length?{scenes}:{})},next,source,inputs,writes};
  }finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
}
function get(files,name){
  const data=files.get(checked(name));
  if(!data)throw Error('工作文件不存在，请先列出当前工作区');
  return data;
}
function sceneBase(ctx){
  return {sceneRevision:ctx.sceneRevision??hash(ctx.scene??''),sourceHash:hash(ctx.scene??''),
    drawings:Object.fromEntries(Object.entries(ctx.drawings??{}).map(([key,text])=>[key,hash(text)]))};
}
function targetHash(base,target){
  return target==='scene.json'?hash(JSON.stringify([base.sceneRevision,base.sourceHash])):base.drawings[target]??null;
}
function resolveTarget(args,text,id){
  if(args.target==='vidbricks-project.json'){
    const input=JSON.parse(text),scene=sceneProgram(input,id);
    if(scene===input)throw Error('工作稿的提交目标是 scene.json，顶层需要 objects。工程清单由宿主维护');
    return {target:'scene.json',content:JSON.stringify(scene),extracted:true};
  }
  if(args.target!=='scene.json')checked(args.target,'drawings/');
  return {target:args.target,content:text};
}
function compareCurrent(state,ctx,args,data){
  const {target,content,extracted}=resolveTarget(args,decode(data),ctx.id);
  const origin=state.origins.get(args.path),base=sceneBase(ctx);
  const at=targetHash(base,target);
  const issues=[];
  // fileRevision proves which output was selected. It cannot prove that
  // its inputs or the target are still current. Keep that proof ourselves.
  if(!origin?.base)issues.push('工作文件缺少来源版本');
  else{
    if(targetHash(origin.base,'scene.json')!==targetHash(base,'scene.json'))issues.push('生成后场景已修改');
    if(target!=='scene.json'&&targetHash(origin.base,target)!==at)issues.push('生成后绘制模块已修改');
    if(origin.inputs){
      const changed=origin.inputs.filter(([k,v])=>!state.files.has(k)||revision(state.files.get(k))!==v);
      if(changed.length)issues.push('生成输入已变化 '+changed.slice(0,5).map(([k])=>k).join('、'));
    }
    // Even if the generator ran again with a fresh revision, changes made
    // since its previous promotion must not be silently overwritten.
    if(state.applied.has(target)){
      if(state.applied.get(target)!==at)issues.push('上次暂存后另有修改');
    }else if(origin.initial&&targetHash(origin.initial,target)!==at)issues.push('旧版本产物重新生成，目标已有修改');
  }
  const before=target==='scene.json'?ctx.scene??'':ctx.drawings?.[target]??'';
  const token=hash(JSON.stringify([args.path,target,revision(data),base,issues]));
  return {target,content,extracted,before,issues,token};
}

function changedObjects(before,after){
  try{
    const rows=text=>new Map(JSON.parse(text||'{"objects":[]}').objects.map(n=>[n.id,JSON.stringify(n)]));
    const old=rows(before),next=rows(after);
    const removed=[...old.keys()].filter(id=>!next.has(id));
    const changed=[...next.keys()].filter(id=>old.has(id)&&old.get(id)!==next.get(id));
    const added=[...next.keys()].filter(id=>!old.has(id));
    return {added:added.length,removed:removed.length,changed:changed.length,
      removedIds:removed.slice(0,24),changedIds:changed.slice(0,24),addedIds:added.slice(0,24)};
  }catch{/* A partially edited file is still comparable as text. */}
}

function search(files,{query,path,page=1}){
  if(!query)throw Error('请提供非空 query 文本');
  if(path)checked(path);
  const matches=[];
  let total=0;
  for(const [key,bytes] of files){
    if(path&&key!==path&&!key.startsWith(path+'/'))continue;
    let source;
    try{source=decode(bytes);}catch{continue;}
    let start=0,line=1;
    for(let at=source.indexOf(query);at>=0;at=source.indexOf(query,at+query.length)){
      if(total++<20*(page-1))continue;
      if(matches.length===20)return {matches,next:page+1};
      for(let i=start;i<at;i++)if(source[i]==='\n')line++;
      start=at;
      const text=source.slice(Math.max(at-90,0),at+230);
      matches.push({path:key,line,offset:at,text});
    }
  }
  return {matches,total};
}

// Script-generated layer edits follow the exact same schema as inline edits.
// Neither the file nor its generator can change the binding or the user scope.
const {revision:stamp,scope:range,...layerFields}=layerChange;
const editBody=z.object(layerFields).strict();
export async function workspaceEdit(owner,request,signal){
  const {workFile,fileRevision,...outer}=request;
  if(workFile===undefined){
    if(fileRevision!==undefined)throw Error('请指定 workFile');
    return outer;
  }
  if(Object.keys(layerFields).some(name=>outer[name]!==undefined))throw Error('请选择工作文件或直接提交修改内容');
  const state=workspaces.get(owner);
  if(!state)throw Error('此任务尚无工作区文件');
  await state.tail;
  signal?.throwIfAborted();
  if(workspaces.get(owner)!==state)throw Error('工作区已变化，请重新读取');
  importNative(state);
  const bytes=get(state.files,workFile);
  if(fileRevision!==undefined&&fileRevision!==revision(bytes))throw Error('工作文件已变化，请重新读取');
  return {...outer,...editBody.parse(JSON.parse(decode(bytes)))};
}

export async function workspaceTool(context,name,args,signal){
  // Per-task serialization prevents one tool from publishing another's half
  // completed writes. No script ever receives this storage or a project path.
  const {owner,root}=context;
  initializeWorkspace(context);
  const state=workspaces.get(owner);
  const current=()=>{
    signal?.throwIfAborted();
    if(workspaces.get(owner)!==state)throw Error('制作任务已切换，旧工作区操作已取消');
  };
  const live=()=>context.getCurrent?{...context,...context.getCurrent()}:context;
  const run=state.tail.then(async()=>{
    current();
    importNative(state);
    const ctx=live(),{files,file,origins}=state;
    const meta=(k,v)=>{
      const source=state.origins.get(k);
      return {path:k,bytes:v.length,revision:revision(v),sceneRevision:source?.base?.sceneRevision,
        generator:source?.generator,capture:source?.capture};
    };
    const result=(value,details={})=>({content:[{type:'text',text:scopedPage(root,typeof value==='string'?value:JSON.stringify(value),args.page)}],details});
    const commit=(change,snapshot)=>{
      current();
      const next={...state,...change};
      verifyWorkFiles(next.files);
      if(snapshot)next.history=[snapshot,...state.history];
      next.history=retain(next);
      if(snapshot&&change.last?.checkpoint===snapshot.id&&!next.history.includes(snapshot))delete change.last.checkpoint;
      if(change.files)state.native?.publish(files,change.files);
      persist(file,next);
      Object.assign(state,change,{history:next.history,conflictToken:undefined});
    };
    const check=()=>{
      const data=get(files,args.path);
      if(args.fileRevision&&args.fileRevision!==revision(data))throw Error('工作文件已变化，请重新读取');
      return data;
    };
    const put=(key,data,origin)=>{
      commit({files:new Map(files).set(key,data),origins:new Map(origins).set(key,origin)});
      return result(meta(key,data));
    };
    if(name==='video_stage_file'){
      const data=check();
      if(args.sceneRevision&&args.sceneRevision!==ctx.sceneRevision)throw Error('工作稿已变化，或误用了画面 revision。请读取 video_workspace status 的 sceneRevision，对照 project/scene.json 后重试');
      const {target,content,extracted,issues,token}=compareCurrent(state,ctx,args,data);
      if(issues.length&&(!args.conflictToken||token!==args.conflictToken||token!==state.conflictToken))
        throw Error('工作稿已变化：'+issues.join('，')+'。先用 video_workspace 的 compare 对照 path 和 target，保留手改并合并；确认替换时传入本次 conflictToken');
      if(args.conflictToken&&token!==args.conflictToken)throw Error('对比已过期，请重新 compare');
      const reply=await ctx.stage(target,content,ctx.sceneRevision);
      if(reply.isError)return reply;
      current();
      const base=sceneBase(live());
      const applied=new Map(state.applied).set(target,targetHash(base,target));
      commit({applied,origins:new Map(origins).set(args.path,{...origins.get(args.path),base,initial:base})});
      if(extracted)return {...reply,content:[...reply.content,{type:'text',text:'已从单合成清单提取 scene.json。只暂存场景，未写原生清单。'}]};
      return reply;
    }
    if(name==='video_run'){
      const base=sceneBase(ctx);
      const {reply,next,source,inputs,writes}=await runInCopy(ctx,files,args,signal);
      current();
      reply.sceneRevision=base.sceneRevision;
      reply.language=args.language;
      reply.entry=args.path;
      reply.args=args.args;
      const update={last:reply,script:source};
      if(next){
        const records=new Map(origins);
        for(const key of reply.removed)records.delete(key);
        const generator={language:args.language,path:args.path,revision:source?hash(source):undefined};
        const same=[...origins.values()].find(item=>item.generator?.language===args.language&&
          (args.path?item.generator.path===args.path:source&&item.generator.revision===generator.revision));
        const group=new Map();
        for(const key of writes){
          const initial=origins.get(key)?.initial??same?.initial??base;
          if(!group.has(initial))group.set(initial,{base,inputs,generator,initial});
          records.set(key,group.get(initial));
        }
        Object.assign(update,{files:next,origins:records});
      }
      const version=checkpoint({...state,...update},args.path??args.language,base.sceneRevision,true);
      reply.checkpoint=version.id;
      commit(update,version);
      return {...result(reply,{code:reply.code,language:args.language,changed:reply.changed?.length??0,checkpoint:reply.checkpoint}),
        ...(reply.code===0?{}:{isError:true})};
    }
    switch(args.action){
      case 'status':return result({...runtimeStatus(),scope:state.file?'chat':'task',limits:{...workLimits,...historyLimits,scriptBytes:2*MiB,scriptSeconds:30,jsWriteBytes:32*MiB,viewBytes:8*MiB},bytes:verifyWorkFiles(files),
        files:files.size,checkpoints:state.history.length,sceneRevision:ctx.sceneRevision,usage:rules});
      case 'script':
        if(!state.script)throw Error('上次运行没有脚本源码');
        return result(state.script);
      case 'output':
        if(!state.last)throw Error('本轮还没有运行结果');
        return result(state.last);
      case 'list':return result(Array.from(files,([k,v])=>meta(k,v)));
      case 'search':{
        const value=search(files,args);
        return {content:[{type:'text',text:JSON.stringify(value)}],details:{next:value.next}};
      }
      case 'read':{
        const data=check();
        return result(decode(data),meta(args.path,data));
      }
      case 'compare':{
        const data=check();
        const {target,before,content,issues,token}=compareCurrent(state,ctx,args,data);
        state.conflictToken=issues.length?token:undefined;
        return result({path:args.path,target,issues,conflictToken:state.conflictToken,
          objects:target==='scene.json'?changedObjects(before,content):undefined,diff:diffText(before,content)});
      }
      case 'checkpoint':{
        const item=checkpoint(state,args.label||'工作区',ctx.sceneRevision);
        commit({},item);
        return result(describe(item));
      }
      case 'history':return result(state.history.map(describe));
      case 'diff':
      case 'restore':{
        const item=state.history.find(entry=>entry.id===args.checkpoint);
        if(!item)throw Error('找不到实验版本，请先查询 history');
        if(args.action==='diff'){
          if(args.path)checked(args.path);
          return result(diffFiles(item.files,files,args.path));
        }
        if(args.path)throw Error('restore 仅恢复完整工作区，不能指定单个文件');
        const previous=checkpoint(state,'恢复前',ctx.sceneRevision,true);
        commit({files:item.files,origins:item.origins,last:item.last,script:item.script},previous);
        return result({restored:item.id,previous:state.history.includes(previous)?previous.id:undefined,
          files:item.files.size,draftChanged:false});
      }
      case 'pin':
      case 'unpin':{
        const data=check(),prior=origins.get(args.path);
        if(!prior?.capture)throw Error('仅能固定由 capture 取得、未被改写的画面');
        const capture={...prior.capture,pinned:args.action==='pin'};
        commit({origins:new Map(origins).set(args.path,{...prior,capture})});
        return result(meta(args.path,data));
      }
      case 'acknowledge':return acknowledgeDesign(owner,args);
      case 'present':
      case 'view':{
        if(args.path&&args.frames){
          if(args.paths||!ctx.renderDesign)throw Error('请提供临时场景 path 和 frames，或图片 paths');
          const drawings=new Map();
          for(const [key,data] of files)if(key.startsWith('work/drawings/'))
            drawings.set(key.slice('work/'.length),decode(data));
          const rendered=await ctx.renderDesign(JSON.parse(decode(check())),drawings,
            {frames:args.frames,maxEdge:args.maxEdge??720,crop:args.crop});
          current();
          if(args.action==='view')return rendered;
          const images=rendered.content.filter(b=>b.type==='image');
          if(images.length!==args.frames.length)throw Error('请缩小 maxEdge 或精简本组设计稿时刻后重试');
          const shown=await presentDesign(owner,args,images,signal);
          current();
          return shown;
        }
        if(args.action==='present'&&!args.paths?.length)throw Error('请通过 paths 提供设计稿');
        if(args.paths){
          if(args.path||args.fileRevision||!args.paths.length)throw Error('请指定 path 或 paths，fileRevision 只适用于单个文件');
          const reply={content:[],details:{files:[]}};
          let bytes=0;
          const start=args.offset??0;
          if(start>=args.paths.length||start&&args.action==='present')throw Error('请检查图片起始位置，审稿时需提交完整一组');
          for(const key of args.paths.slice(start)){
            const data=get(files,key);
            if((bytes+=data.length)>12*MiB){
              if(args.action==='present'||!reply.details.files.length)throw Error('设计图超过传输预算，请调整分辨率或分组');
              break;
            }
            const info=meta(key,data);
            reply.details.files.push(info);
            reply.content.push({type:'text',text:JSON.stringify(info)},workMedia(data));
          }
          const next=start+reply.details.files.length;
          Object.assign(reply.details,{total:args.paths.length,offset:start,returned:next-start,complete:next===args.paths.length,
            ...(next<args.paths.length?{next}:{})});
          if(next<args.paths.length)reply.content.push({type:'text',text:JSON.stringify({next,total:args.paths.length})});
          if(args.action==='present'){
            const shown=await presentDesign(owner,args,reply.content.filter(b=>b.type==='image'||b.type==='audio'),signal);
            current();
            return shown;
          }
          return reply;
        }
        const data=check(),info=meta(args.path,data),reply=result(info,info);
        reply.content.push(workMedia(data));
        return reply;
      }
      case 'edit':
      case 'write':{
        const key=checked(args.path);
        let content=args.content;
        if(args.action==='edit'){
          const text=decode(check()),{before,after}=args;
          if(!before||typeof after!=='string'||!text.includes(before)||text.indexOf(before)!==text.lastIndexOf(before))
            throw Error('请用 search 获取唯一匹配的 before 原文，再提供 after 文本');
          content=text.replace(before,()=>after);
        }else if(args.fileRevision)check();
        if(typeof content!=='string')throw Error('需要 content 文本');
        const base=sceneBase(ctx),prior=origins.get(key);
        return put(key,Buffer.from(content),{base,initial:prior?.initial??base});
      }
      case 'remove':{
        check();
        const next=new Map(files),records=new Map(origins);
        next.delete(args.path);records.delete(args.path);
        commit({files:next,origins:records});
        return result({removed:args.path});
      }
      case 'capture':{
        const key=checked(args.path);
        if(args.fileRevision)check();
        if(!Number.isSafeInteger(args.frame)||args.frame<0||!args.source)throw Error('请选择 source 和零起始 frame');
        const options=Object.fromEntries(['candidate','original','crop','layer','maxEdge'].filter(k=>args[k]!=null).map(k=>[k,args[k]]));
        const response=await ctx.capture(args.source,args.frame,options);
        if(response.isError)return response;
        const block=response.content.find(b=>b.type==='image');
        if(!block)throw Error('未返回有效画面');
        const data=Buffer.from(block.data,'base64');
        imageType(data);
        const capture={args:{source:args.source,frame:args.frame,...options},details:structuredClone(response.details??{}),
          encodedDigest:hash(block.data),pinned:!!args.pin};
        put(key,data,{base:sceneBase(ctx),capture});
        return {...response,details:{...response.details,captured:key,capture},content:[...response.content,
          {type:'text',text:JSON.stringify(meta(key,data))}]};
      }
      default:throw Error('未知工作区操作');
    }
  });
  state.tail=run.catch(()=>{});
  return run;
}
