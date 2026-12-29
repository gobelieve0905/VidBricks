import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {projectText,hash,sourceText} from '../src/files.mjs';
import {assetFile} from '../src/content-project.mjs';
import {isAssetPath} from '../src/content.mjs';
import {validateResources} from '../src/resources.mjs';
import {sanitizeChoice,editionKey,isMaster} from './src/editions.mjs';
import {bundle} from './build.mjs';
import {projectArt} from './project-art.mjs';
import {stagedArt} from './generated-art.mjs';
import {fileDigest} from './creation-baseline.mjs';
import {lease} from './version-usage.mjs';
import {publishVersion,versionFile,checkedFile,historyPath,readVersion} from './version-store.mjs';
import {privateTempDirectory} from '../src/state.mjs';

const project='vidbricks-project.json',refine='vidbricks-refine.json';
const encode=value=>Buffer.from(projectText(value));
function permitted(file){
  if(!historyPath(file))throw Error('历史不允许此文件 '+file);
}
function safeText(data){
  if(/-----BEGIN [^\n]*PRIVATE KEY-----|\bBearer\s+[\w.-]{8,}|\bsk-[a-zA-Z0-9_-]{16,}|["']?(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)["']?\s*[:=]\s*["'][^"']+["']/i.test(data))
    throw Error('历史内容疑似包含凭据，请移除后再登记');
}
export function dependencies(manifest,values){
  const assets=validateResources(manifest.resources);
  function visit(value){
    if(!value||typeof value!=='object')return;
    if(typeof value.font==='string')assets.add(value.font);
    if(typeof value.asset==='string')assets.add(value.asset);
    if(value.asset?.default)assets.add(value.asset.default);
    for(const option of value.asset?.options??[])assets.add(option.path);
    if(Array.isArray(value.path)&&['font','asset'].includes(value.path.at(-1))&&typeof value.value==='string')assets.add(value.value);
    for(const child of Object.values(value))visit(child);
  }
  visit(manifest.compositions);
  visit(values);
  return assets;
}

function store(root,name,source){
  permitted(name);
  const memory=Buffer.isBuffer(source);
  if(memory||name.endsWith('.svg'))safeText(memory?source.toString():fs.readFileSync(source,'utf8'));
  const digest=memory?hash(source):fileDigest(source);
  const file={path:name,digest,size:memory?source.length:fs.statSync(source).size};
  const dest=versionFile(root,digest);
  if(!fs.lstatSync(dest,{throwIfNoEntry:false})){
    const temp=dest+'.'+randomUUID()+'.tmp';
    try{
      if(memory)fs.writeFileSync(temp,source,{flag:'wx',mode:0o600});
      else fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
      if(fileDigest(temp)!==digest)throw Error('归档期间文件已变化 '+name);
      // Link only the private, verified copy. Never link a mutable original.
      try{fs.linkSync(temp,dest);}catch(e){if(e.code!=='EEXIST')throw e;}
    }finally{fs.rmSync(temp,{force:true});}
  }
  return file;
}
const stamp=root=>hash(JSON.stringify([sourceText(root,project),sourceText(root,refine)]));
export async function captureVersion(root,doc,options){
  const release=lease(root,'write');
  try{return await capture(root,doc,options);}finally{release();}
}
async function capture(root,doc,{manual={},source='named',name='检查点',pinned=false,parent,restoredFrom,view,signal}={}){
  if(view){
    const choice=sanitizeChoice(doc,view.id,view.choice);
    if(editionKey(choice)!==editionKey(view.choice))throw Error('创意版本已变化');
    view=isMaster(choice)?undefined:{id:view.id,choice};
  }
  const original=stamp(root);
  const {manifest,values}=structuredClone({manifest:doc.manifest,values:doc.values});
  if(manifest.runtimeVersion!==1||manifest.entry!=='src/index.tsx')throw Error('历史暂不支持该运行时');
  const dir=manifest.publicDir??'public';
  if(!isAssetPath(dir)||/^(src|vendor|node_modules|exports)(\/|$)/i.test(dir))throw Error('非法历史素材目录');
  const assets=dependencies(manifest,values);
  const pending=stagedArt(root,manifest);
  const files=[],missing=[],checks=[];
  signal?.throwIfAborted();
  if(manifest.art){
    const art=projectArt(root,manifest,pending);
    await bundle(manifest.entry,art);
    await art.includeTypes();
    for(const [key,text] of art.sources){
      files.push(store(root,key,Buffer.from(text)));
      if(!pending?.has(key))checks.push(()=>sourceText(root,key)===text);
      for(const match of text.matchAll(/["']\/assets\/([^"'?#]+)["']/g))assets.add(decodeURIComponent(match[1]));
      if(/(?:fetch\s*\(|(?:src|href)\s*=\s*["']https?:|\x60\/assets\/\$\{)/i.test(text))missing.push(key+' 含未确认的外部或动态引用');
    }
  }
  for(const file of [...assets].sort()){
    signal?.throwIfAborted();
    permitted('media/'+file);
    const resolve=()=>assetFile(root,dir+'/'+file);
    const row=store(root,'media/'+file,resolve());
    checks.push(()=>fileDigest(resolve())===row.digest);
    files.push(row);
  }
  for(const [file,value] of [[project,manifest],[refine,values],['manual.json',manual]])
    files.push(store(root,file,encode(value)));
  if(missing.length&&source==='protect')throw Error('保护点缺少依赖 '+missing.join('、'));
  if(original!==stamp(root)||checks.some(check=>!check())||JSON.stringify([manifest,values])!==JSON.stringify([doc.manifest,doc.values]))
    throw Error('登记历史时工程已变化，请刷新后重试');
  signal?.throwIfAborted();
  return publishVersion(root,{source,name,pinned,parent,restoredFrom,view,files,missing,runtimeVersion:manifest.runtimeVersion,
    revision:hash(JSON.stringify(files))});
}

export async function withVersion(root,id,run){
  const release=lease(root,id);
  try{return await isolated(root,id,run);}finally{release();}
}
async function isolated(root,id,run){
  const record=readVersion(root,id);
  if(record.status!=='complete'||record.missing?.length)throw Error('仅文档或缺少依赖的历史不能作为完整版本恢复');
  const folder=privateTempDirectory('vb-history-');
  try{
    const sources=new Map(record.files.map(f=>[f.path,checkedFile(root,f)]));
    const parse=name=>JSON.parse(fs.readFileSync(sources.get(name),'utf8'));
    const doc={manifest:parse(project),values:parse(refine)};
    const dir=doc.manifest.publicDir??'public';
    if(!isAssetPath(dir)||/^(src|vendor|node_modules|exports)(\/|$)/i.test(dir))throw Error('非法历史素材目录');
    for(const [file,source] of sources){
      const dest=path.join(folder,file.startsWith('media/')?dir+'/'+file.slice(6):file);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
    }
    return await run(folder,doc,sources.has('manual.json')?parse('manual.json'):{},record);
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
}
