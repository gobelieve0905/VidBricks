import fs from 'node:fs';
import path from 'node:path';
import {stageAsset,pendingAsset,assetFile,checkProjectContent} from '../src/content-project.mjs';
import {readVersion,checkedFile} from './version-store.mjs';
import {withVersion,dependencies} from './version-files.mjs';
import {lease} from './version-usage.mjs';
import {rememberArt,stagedArt,retainDraft} from './generated-art.mjs';
import {fileDigest} from './creation-baseline.mjs';
import {generated} from './src/generated.mjs';
import {sourceText,hash} from '../src/files.mjs';

function remap(doc,paths){
  const replace=s=>paths.get(s)??s;
  function visit(node){
    if(!node||typeof node!=='object')return;
    for(const key of ['asset','font','preview'])if(typeof node[key]==='string')node[key]=replace(node[key]);
    if(node.asset?.default)node.asset.default=replace(node.asset.default);
    for(const row of node.asset?.options??[])row.path=replace(row.path);
    for(const key of ['assets','requiredAssets'])if(Array.isArray(node[key]))node[key]=node[key].map(replace);
    if(Array.isArray(node.path)&&['font','asset'].includes(node.path.at(-1)))node.value=replace(node.value);
    for(const child of Object.values(node))visit(child);
  }
  const resources=doc.manifest.resources;
  if(resources?.assets)resources.assets=Object.fromEntries(Object.entries(resources.assets).map(([k,v])=>[replace(k),v]));
  visit(doc);
}

export async function restoreDraft(root,id,signal){
  const point=readVersion(root,id);
  if(point.status==='document')return {next:point.doc};
  return withVersion(root,id,async(folder,next,manual,record)=>{
    signal?.throwIfAborted();
    const {manifest}=next,dir=manifest.publicDir??'public';
    checkProjectContent(folder,manifest);
    const paths=new Map(),sources=new Map();
    for(const file of record.files){
      if(file.path.startsWith('media/')){
        const old=file.path.slice(6);
        let same=false;
        try{same=fileDigest(assetFile(root,dir+'/'+old))===file.digest;}catch{}
        if(same)continue;
        const name='vb-history/'+file.digest+path.extname(old);
        const target=dir+'/'+name;
        stageAsset(root,target,()=>checkedFile(root,file));
        if(fileDigest(assetFile(root,target))!==file.digest)throw Error('恢复路径已被占用 '+name);
        paths.set(old,name);
      }else if(file.path.startsWith('src/'))sources.set(file.path,sourceText(folder,file.path));
    }
    remap(next,paths);
    const files=new Map();
    if(manifest.art){
      if(!sources.has(manifest.art))throw Error('历史绘制入口缺失');
      const prefix='src/ai-'+hash(JSON.stringify([record.revision,...paths])).slice(0,32)+'/';
      // Rebase a self-contained drawing without nesting another archive on each restore.
      const previous=path.posix.dirname(manifest.art)+'/';
      const contained=generated(manifest)&&[...sources.keys()].every(key=>key.startsWith(previous));
      for(const [key,text] of sources){
        const code=text.replace(/(["'])\/assets\/([^"'?#]+)/g,(all,quote,url)=>{
          const name=paths.get(decodeURIComponent(url));
          return name?quote+'/assets/'+name:all;
        });
        files.set(prefix+(contained?key.slice(previous.length):'archive/'+key.slice(4)),code);
      }
      const entry='./archive/'+manifest.art.slice(4).replace(/\.[jt]sx?$/,'');
      manifest.art=prefix+'index.tsx';
      if(!contained)files.set(manifest.art,'export {default} from '+JSON.stringify(entry)+';');
      delete manifest.agentBase;
    }
    retainDraft(root,id,()=>lease(root,id));
    rememberArt(root,manifest,files);
    return {next,manual,restoredFrom:id};
  });
}

// Only referenced pending files are materialized. Exclusive creation also
// protects a file that appeared between preview and save.
export function persistAssets(root,manifest,values,save){
  const created=[];
  try{
    const paths=dependencies(manifest,values);
    for(const text of stagedArt(root,manifest)?.values()??[])
      for(const match of text.matchAll(/["']\/assets\/([^"'?#]+)["']/g))paths.add(decodeURIComponent(match[1]));
    for(const name of paths){
      const key=(manifest.publicDir??'public')+'/'+name;
      const resolve=pendingAsset(root,key);
      if(!resolve)continue;
      const source=resolve(),target=path.join(root,key);
      const actual=assetFile(root,key);
      if(actual!==source){
        if(fileDigest(actual)!==path.basename(source))throw Error('恢复素材已变化 '+name);
        continue;
      }
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
      created.push([target,path.basename(source)]);
      if(fileDigest(target)!==path.basename(source))throw Error('恢复素材校验失败');
    }
    return save();
  }catch(error){
    for(const [target,digest] of created)if(fs.lstatSync(target,{throwIfNoEntry:false})?.isFile()&&fileDigest(target)===digest)fs.unlinkSync(target);
    throw error;
  }
}

export function verifyRestore(root,id){
  if(!id)return;
  const record=readVersion(root,id);
  if(record.status!=='complete')throw Error('恢复来源缺失');
  for(const file of record.files)checkedFile(root,file);
}
