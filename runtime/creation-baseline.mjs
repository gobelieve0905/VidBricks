import {propertyChanges} from './src/manual-edits.mjs';
import {mergeTracks} from './src/linked-tracks.mjs';
import {same} from '../src/changes.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {assetFile} from '../src/content-project.mjs';
import {hash} from '../src/files.mjs';
import {validateResources} from '../src/resources.mjs';
import {stagedArt} from './generated-art.mjs';

const digest=value=>hash(JSON.stringify(value));
export function fileDigest(file){
  const stream=createHash('sha256'),buffer=Buffer.allocUnsafe(256*1024);
  const fd=fs.openSync(file,'r');
  try{
    for(;;){
      const n=fs.readSync(fd,buffer);
      if(!n)return stream.digest('hex');
      stream.update(buffer.subarray(0,n));
    }
  }finally{fs.closeSync(fd);}
}

// Baselines are kept by the host, outside the author's working copy.
function fingerprint(manifest,files){
  return digest([manifest.resources,manifest.components,manifest.art,manifest.publicDir,files]);
}
function resources(root,manifest,paths,record){
  const files=paths.map(p=>[p,fileDigest(assetFile(root,(manifest.publicDir??'public')+'/'+p))]);
  const pending=stagedArt(root,manifest);
  if(manifest.art){
    const src=path.join(root,'src');
    const scan=dir=>{
      for(const ent of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
        if(ent.isSymbolicLink())continue;
        const name=path.join(dir,ent.name);
        if(ent.isDirectory())scan(name);
        else if(ent.isFile()&&/\.[cm]?[jt]sx?$/i.test(name))files.push([path.relative(root,name),fileDigest(name)]);
      }
    };
    if(fs.lstatSync(src,{throwIfNoEntry:false})?.isDirectory())scan(src);
    for(const [key,text] of pending??[])files.push([key,hash(text)]);
  }
  record?.(files);
  return fingerprint(manifest,files);
}
export function captureBaseline(root,body,media=[],record){
  const {doc,version,revision,prompt,id}=body;
  const paths=validateResources(doc.manifest.resources);
  for(const scene of doc.manifest.compositions)for(const n of scene.objects){
    if(n.font)paths.add(n.font);
    for(const o of n.content?.asset?.options??[])paths.add(o.path);
  }
  for(const item of media)paths.add(item.path);
  const list=[...paths].sort();
  return {doc:structuredClone(doc),id,version,revision,request:digest([prompt,body.files,body.resources]),
    paths:list,resources:resources(root,doc.manifest,list,record)};
}

// The result determines which library entries matter. Keep their ORIGINAL
// hashes, including scripts and explicitly referenced inputs, across review.
export function startBaseline(root,body,media){
  let original;
  const base=captureBaseline(root,body,media,files=>{original=files;});
  return plan=>{
    const used=new Set([...(body.files??[]),...(plan.report?.assets??[])]);
    for(const file of plan.files??[])if(file.reference||file.required)used.add(file.path);
    for(const scene of [...base.doc.manifest.compositions,...(plan.scene?[plan.scene]:[])]){
      for(const row of [...scene.objects,...(scene.dormantLayers??[])]){
        if(row.font)used.add(row.font);
        for(const option of row.content?.asset?.options??[])used.add(option.path);
      }
    }
    const paths=base.paths.filter(p=>used.has(p));
    const files=original.slice(0,base.paths.length).filter(([p])=>used.has(p));
    for(const file of plan.generatedSounds??[])if(!base.paths.includes(file.path)){
      paths.push(file.path);
      files.push([file.path,fileDigest(assetFile(root,(base.doc.manifest.publicDir??'public')+'/'+file.path))]);
    }
    files.push(...original.slice(base.paths.length));
    return {...base,paths,resources:fingerprint(base.doc.manifest,files)};
  };
}
export function verifyBaseline(root,base,body){
  if(body.id!==base.id||body.version!==base.version||body.revision!==base.revision||digest(body.doc)!==digest(base.doc))
    throw Error('草稿或版本已变化，已保留本地修改，请重新预览');
  if(resources(root,body.doc.manifest,base.paths)!==base.resources)throw Error('生成期间素材或绘制脚本已变化，请重新预览');
}
export const candidateDigest=run=>digest([run.run,run.digest,run.intent?.revision,run.baseline,run.request,run.assertions,run.scene,run.drawings,run.program,run.final,run.impact,run.proposal,run.conflict,run.previewOnly,run.previewDigest,
  ...(run.checkConfig?[run.checkConfig,run.selectedResources]:[]),
  ...(run.stage?[run.stage,run.interruption,run.report?.quality]:[])]);

// Compare effective fields (including region and family overrides), then
// replay the original proposal through all scope, binding and lock checks.
export function rebaseCreation(root,run,body){
  const {baseline:base,impact,proposal}=run,{id,doc}=body;
  if(!base||!proposal||!impact||base.id!==id||run.previewOnly||!run.final)
    throw Error('该方案无法安全重算，请重新生成');
  const old=base.doc.manifest.compositions.find(s=>s.id===id),live=doc.manifest.compositions.find(s=>s.id===id);
  if(!live||resources(root,doc.manifest,base.paths)!==base.resources)
    throw Error('素材或绘制脚本已变化，请重新预览');
  if(!same(old.timing,live.timing)||!same(old.trackIds,live.trackIds)||!same(old.trackState,live.trackState)||
     !same(old.playback,live.playback)||!same(old.effectDefinitions,live.effectDefinitions)||!same(old.lineage,live.lineage))
    throw Error('轨道、事件或共享效果依赖已变化，保留本地修改，请重新预览');
  const touched=new Map();
  for(const e of impact.entries)if(e.kind!=='outside'){
    if(!touched.has(e.id))touched.set(e.id,[]);
    touched.get(e.id).push(e);
  }
  for(const key of impact.scope.ids??[])if(!touched.has(key))touched.set(key,[]);
  for(const c of propertyChanges(base.doc,doc,id)){
    if(!touched.has(c.layer))continue;
    const key=c.path[0];
    if(impact.scope.kind!=='visual'||['exists','component','parent','name','role','family','from','to','shift','in','out'].includes(key)||
      touched.get(c.layer).some(e=>{
        if(e.from>=c.to||c.from>=e.to)return false;
        const [field,sub]=e.path;
        if(field==='content')return sub===key;
        if(field==='props')return key===field&&c.path[1]===sub;
        if(field==='keys'&&impact.scope.channels)return key==='keys'&&impact.scope.channels.includes(c.path[2]);
        return field===key||field==='pivot'&&['x','y'].includes(key)||field==='size'&&key==='scale';
      }))throw Error(c.layer+' 第 '+c.from+' 帧 '+c.path.join('.')+' 已在本地修改，拒绝覆盖，请重新预览');
  }
  let report;
  const final=mergeTracks(doc,id,proposal,run.request,r=>{report=r;});
  if(!same(report?.scope,impact.scope))throw Error('修改目标已变化，请重新选择');
  const next={...run,digest:digest(doc),baseline:{...base,doc:structuredClone(doc),version:body.version,revision:body.revision},
    scene:final.manifest.compositions.find(s=>s.id===id),impact:report,final};
  next.candidate=candidateDigest(next);
  if(Buffer.byteLength(JSON.stringify(next,null,2))>15_900_000)throw Error('重算后候选过大，原预览已保留');
  return next;
}
