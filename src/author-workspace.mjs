import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {TextDecoder} from 'node:util';
import {projectBytes} from './project-size.mjs';
import {hash,saveJson} from './files.mjs';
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
const backupLimit=180*MiB;
const fileName='.author-work.json';
const decoder=new TextDecoder('utf-8',{fatal:true});
const workspaces=new WeakMap();
const rules='Use paths under work/ (including scripts, analysis, previews and generated sources). Read-only project/scene.json, settings.json, task.json, assets.json and drawings/ are refreshed every run. Select original project paths in assets to mount them below assets/. JS/TS: top-level await and return, vb.args, await vb.readText(path), vb.readBytes(path), vb.list(dir), vb.writeText(path,text), vb.writeBytes(path,bytes). See video_guide document workspace.';
export function resetWorkspace(owner){workspaces.delete(owner);}
export function runtimeNames(){
  const shell=shellPath();
  const js=shell&&/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))&&fs.lstatSync(shell,{throwIfNoEntry:false})?.isFile();
  return [...(js?['javascript','typescript']:[]),...nativeCapabilities()];
}
function checked(name,prefix='work/'){
  if(typeof name!=='string'||!name.startsWith(prefix)||name.length>768||name.split('/').length>32||
      name.split('/').some(p=>!p||p.startsWith('.')||/[. ]$|[\x00-\x1f\\:*?"<>|]/.test(p)||
        /^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(p)))throw Error('文件路径无效，请使用 '+prefix+' 下的相对路径');
  return name;
}
function verify(files){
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
function readState(file){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return new Map();
  if(!stat.isFile()||stat.nlink!==1||stat.size>backupLimit)throw Error('工作区记录不可用');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(data.version!==1||!Array.isArray(data.entries)||data.entries.length>workLimits.files)throw Error('工作区记录版本无效');
  const files=new Map(data.entries.map(([name,data])=>[checked(name),Buffer.from(data,'base64')]));
  verify(files);
  return files;
}
function persist(file,files){
  if(file)saveJson(file,{version:1,entries:Array.from(files,([k,b])=>[k,b.toString('base64')])},0);
}
export async function withAuthorFiles(args,privateFile,run){
  if(!args.studio||!args.author||!fs.existsSync(path.join(args.cwd,'.studio.json')))return run();
  const config=JSON.parse(fs.readFileSync(path.join(args.cwd,'.studio.json'),'utf8'));
  if(!config.author||config.local||config.adEdit)return run();
  const file=path.join(args.cwd,fileName);
  // Repeated model turns in the same isolated folder resume the committed copy.
  const initial=fs.lstatSync(privateFile,{throwIfNoEntry:false});
  if(args.resetWorkspace&&fs.existsSync(file))persist(file,new Map());
  else if(initial&&!args.resetWorkspace&&!fs.existsSync(file))persist(file,readState(privateFile));
  const start=fs.lstatSync(file,{throwIfNoEntry:false});
  try{return await run();}
  finally{
    // Even a cancelled turn may have useful, fully committed research.
    const latest=fs.lstatSync(file,{throwIfNoEntry:false});
    if(latest?.ino!==start?.ino||latest?.mtimeMs!==start?.mtimeMs||args.resetWorkspace){
      const now=fs.lstatSync(privateFile,{throwIfNoEntry:false});
      if(args.workspaceCurrent?.()===false||now?.ino!==initial?.ino||now?.mtimeMs!==initial?.mtimeMs)args.report?.({phase:'commentary',text:'工作区已在另一窗口更新，保留已有记录'});
      else persist(privateFile,latest?readState(file):new Map());
    }
  }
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
  verify(files);
  return files;
}
function decode(bytes){
  try{return decoder.decode(bytes);}
  catch{throw Error('此文件不是 UTF-8 文本，请用 view 查看图片或用脚本按字节读取');}
}
function image(file){
  const mimeType=file.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':
    file[0]===255&&file[1]===216&&file[2]===255?'image/jpeg':
    file.toString('ascii',0,4)==='RIFF'&&file.toString('ascii',8,12)==='WEBP'?'image/webp':null;
  if(!mimeType||file.length>8*MiB)throw Error('请查看 8 MiB 以内的 PNG、JPEG 或 WebP 图片');
  return {type:'image',mimeType,data:file.toString('base64')};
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
    for(const [key,value] of Object.entries({settings,task,assets}))install(temp,'project/'+key+'.json',JSON.stringify(value));
    install(temp,'project/scene.json',scene??'{"objects":[]}');
    for(const [file,text] of Object.entries(drawings??{}))install(temp,'project/'+checked(file,'drawings/'),text);
    const allowed=new Set(assets.map(f=>f.path));
    for(const asset of new Set(args.assets??[])){
      signal?.throwIfAborted();
      if(!allowed.has(asset))throw Error('素材不在本次授权范围内');
      const from=assetFile(root,(manifest.publicDir??'public')+'/'+asset);
      const to=path.join(temp,checked('assets/'+asset,'assets/'));
      fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});
      await fs.promises.copyFile(from,to,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
    }
    signal?.throwIfAborted();
    const run=['javascript','typescript'].includes(language)?(await import('./author-js.mjs')).runScript:runNative;
    const reply=await run({root:temp,source,args:args.args??[],language,signal});
    signal?.throwIfAborted();
    if(reply.code!==0)return {reply,source};
    const next=collect(temp);
    const changed=[...next].filter(([k,v])=>!v.equals(files.get(k)??Buffer.from([]))||!files.has(k)).map(([k])=>k);
    const removed=[...files.keys()].filter(k=>!next.has(k));
    const scenes=reportFiles(ctx,next,changed);
    return {reply:{...reply,changed,removed,...(scenes.length?{scenes}:{})},next,source};
  }finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
}
function get(files,name){
  const data=files.get(checked(name));
  if(!data)throw Error('工作文件不存在，请先列出当前工作区');
  return data;
}
export async function workspaceTool(ctx,name,args,signal){
  // Per-task serialization prevents one tool from publishing another's half
  // completed writes. No script ever receives this storage or a project path.
  const {owner,root,persistent}=ctx;
  if(!workspaces.has(owner)){
    const file=persistent?path.join(root,fileName):undefined;
    workspaces.set(owner,{file,files:file?readState(file):new Map(),tail:Promise.resolve()});
  }
  const state=workspaces.get(owner);
  const current=()=>{
    signal?.throwIfAborted();
    if(workspaces.get(owner)!==state)throw Error('制作任务已切换，旧工作区操作已取消');
  };
  const run=state.tail.then(async()=>{
    current();
    const {files,file}=state;
    const meta=(k,v)=>({path:k,bytes:v.length,revision:hash(v)});
    const result=(value,details={})=>({content:[{type:'text',text:scopedPage(root,typeof value==='string'?value:JSON.stringify(value),args.page)}],details});
    const commit=next=>{
      current();
      verify(next);
      persist(file,next);
      state.files=next;
    };
    const check=()=>{
      const data=get(files,args.path);
      if(args.fileRevision&&args.fileRevision!==hash(data))throw Error('工作文件已变化，请重新读取');
      return data;
    };
    if(name==='video_stage_file'){
      const data=decode(check());
      if(args.sceneRevision&&args.sceneRevision!==ctx.sceneRevision)throw Error('工作稿已变化，或误用了画面 revision。请读取 video_workspace status 的 sceneRevision，对照 project/scene.json 后重试');
      if(args.target==='vidbricks-project.json'){
        const input=JSON.parse(data);
        const scene=sceneProgram(input,ctx.id);
        if(scene===input)throw Error('工作稿的提交目标是 scene.json，顶层需要 objects。工程清单由宿主维护');
        const reply=await ctx.stage('scene.json',JSON.stringify(scene),args.sceneRevision);
        return {...reply,content:[...reply.content,{type:'text',text:'已从单合成清单提取 scene.json。只暂存场景，未写原生清单。'}]};
      }
      return ctx.stage(args.target,data,args.sceneRevision);
    }
    if(name==='video_run'){
      const {reply,next,source}=await runInCopy(ctx,files,args,signal);
      current();
      if(next)commit(next);
      reply.sceneRevision=ctx.sceneRevision;
      state.last=reply;
      state.script=source;
      return {...result(reply,{code:reply.code,language:args.language,changed:reply.changed?.length??0}),
        ...(reply.code===0?{}:{isError:true})};
    }
    switch(args.action){
      case 'status':return result({languages:runtimeNames(),scope:persistent?'chat':'task',limits:{...workLimits,scriptBytes:2*MiB,scriptSeconds:30,jsWriteBytes:32*MiB,viewBytes:8*MiB},bytes:verify(files),
        files:files.size,sceneRevision:ctx.sceneRevision,usage:rules});
      case 'script':
        if(!state.script)throw Error('上次运行没有脚本源码');
        return result(state.script);
      case 'output':
        if(!state.last)throw Error('本轮还没有运行结果');
        return result(state.last);
      case 'list':return result(Array.from(files,([k,v])=>meta(k,v)));
      case 'read':{
        const data=check();
        return result(decode(data),meta(args.path,data));
      }
      case 'view':{
        if(args.paths){
          if(args.path||args.fileRevision||!args.paths.length)throw Error('请指定 path 或 paths，fileRevision 只适用于单个文件');
          const reply={content:[],details:{}};
          let bytes=0;
          for(const key of args.paths){
            const data=get(files,key);
            if((bytes+=data.length)>12*MiB||reply.content.length>=24)throw Error('单次对比最多 12 张、合计 12 MiB，请分批查看');
            reply.content.push({type:'text',text:JSON.stringify(meta(key,data))},image(data));
          }
          return reply;
        }
        const data=check(),reply=result(meta(args.path,data));
        reply.content.push(image(data));
        return reply;
      }
      case 'write':{
        const key=checked(args.path);
        if(args.fileRevision)check();
        if(typeof args.content!=='string')throw Error('需要 content 文本');
        const data=Buffer.from(args.content);
        commit(new Map(files).set(key,data));
        return result(meta(key,data));
      }
      case 'remove':{
        check();
        const next=new Map(files);next.delete(args.path);commit(next);
        return result({removed:args.path});
      }
      case 'capture':{
        const key=checked(args.path);
        if(args.fileRevision)check();
        if(!Number.isSafeInteger(args.frame)||args.frame<0||!args.source)throw Error('请选择 source 和零起始 frame');
        const response=await ctx.capture(args.source,args.frame);
        if(response.isError)return response;
        const block=response.content.find(b=>b.type==='image');
        if(!block)throw Error('未返回有效画面');
        const data=Buffer.from(block.data,'base64');
        commit(new Map(files).set(key,data));
        return {...response,details:{...response.details,captured:key},content:[...response.content,
          {type:'text',text:JSON.stringify(meta(key,data))}]};
      }
      default:throw Error('未知工作区操作');
    }
  });
  state.tail=run.catch(()=>{});
  return run;
}
