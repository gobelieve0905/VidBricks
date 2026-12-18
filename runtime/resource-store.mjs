import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {stateDir} from '../src/state.mjs';
import {saveJson,hash} from '../src/files.mjs';
import {assetFile} from '../src/content-project.mjs';
import {layerGraph} from '../src/layers.mjs';
import {contentValue} from '../src/content.mjs';
import {checkDocument,readLocal} from './trial.mjs';
import {importMedia,listMedia} from './media-library.mjs';

const key=/^[0-9a-f-]{36}$/;
const shelf=path.join(stateDir,'resource-library');
const recentFile=directory=>path.join(stateDir,'resource-history',hash(path.resolve(directory))+'.json');
export function recentResources(dir){
  try{
    const result=readLocal(recentFile(dir),[]);
    return result.filter(t=>['asset','component'].includes(t?.type)&&typeof t.key==='string').slice(0,40);
  }catch{return [];}
}
const summary=({id,name,kind,at,files})=>({id,name,kind,at,count:files.length});
const builtins=new Set(['Artwork','Video','Music','AgentSfx','Title','Tile','Shape','Disc','Group','Backdrop','Platform']);

// Portable components carry data and current media only. Never transfer scripts
// or evaluate code from another project.
export function capturePart(scene,doc,id){
  const graph=layerGraph(scene,doc.values),root=graph.nodes.get(id);
  if(!root||root.removed||!root.group||!root.family.startsWith('vb-part-'))throw Error('请选择自定义组件');
  const members=new Set(graph.all.filter(n=>!n.removed&&(n===root||graph.ancestors(n).includes(root))).map(n=>n.id));
  for(const row of graph.all)if(!row.removed&&row.related&&members.has(row.anchorId))members.add(row.id);
  const assets=new Set(),layers=[];
  for(const n of graph.all){
    if(!members.has(n.id))continue;
    if(!builtins.has(n.component)||doc.manifest.components?.some(c=>c.name===n.component)||n.font||n.eventId||
      (n.anchor&&!members.has(n.anchorId))||(n!==root&&n.parentId&&!members.has(n.parentId)&&!n.related))
      throw Error('组件依赖工程绘制代码、字体或外部锚点，无法独立复用 · '+n.name);
    const layer={};
    for(const k of ['id','component','group','name','pivot','size','keys','animation','timeMode','sync','audio','opacity',
      'props','crop','typography','hidden','scalable','mediaDuration','related','anchorRole','from','to','in','out','shift','order'])
      if(n[k]!==undefined)layer[k]=n[k];
    if(n!==root)layer.parentId=members.has(n.parentId)?n.parentId:root.id;
    if(n.link)layer.link=(n.batch??'')+'/'+n.link;
    if(n.anchorId)layer.anchor=n.anchorId;
    if(n.content){
      layer.content={};
      for(const k of Object.keys(n.content)){
        const value=contentValue(doc.values,n,k);
        if(k==='asset'){
          assets.add(value);layer.content.asset={kind:n.mediaKind??n.content.asset.kind,default:value};
          if(n.component==='Artwork')delete layer.props;
        }else layer.content[k]=value;
      }
    }
    layers.push({layer,position:doc.values.positions?.[n.id],scale:doc.values.scales?.[n.id]});
  }
  return {layers,root:id,start:root.cutIn-root.offset+(root.shift??0),width:scene.width,height:scene.height,fps:scene.fps,assets:[...assets]};
}

export async function resourceStore(directory,state,body){
  const {action,id}=body;
  if(action==='recent'){
    const items=body.items;
    if(!Array.isArray(items)||items.length>40||items.some(x=>!['asset','component'].includes(x.type)||typeof x.key!=='string'||x.key.length>512))throw Error('无效资源');
    const unique=new Map();
    for(const {key,type} of [...items,...recentResources(directory)])if(!unique.has(type+key))unique.set(type+key,{type,key});
    saveJson(recentFile(directory),[...unique.values()].slice(0,40));return {};
  }
  fs.mkdirSync(shelf,{recursive:true,mode:0o700});
  if(!fs.lstatSync(shelf).isDirectory())throw Error('公共库不可用');
  const entry=key=>path.join(shelf,key,'record.json');
  if(action==='list'){
    const items=[];
    for(const d of fs.readdirSync(shelf,{withFileTypes:true})){
      if(!d.isDirectory()||!key.test(d.name))continue;
      const record=readLocal(entry(d.name));
      if(record)items.push(summary(record));
    }
    return items.sort((a,b)=>b.at-a.at);
  }
  const manifest=state.job.manifest;
  if(action==='share'){
    const media=new Map(listMedia(directory,manifest).map(f=>[f.path,f]));
    let part;
    if(body.instance){
      const scene=checkDocument(directory,state,body.doc,body.composition);
      part=capturePart(scene,body.doc,body.instance);
    }
    const files=(part?.assets??[body.path]).map(file=>{
      if(!media.has(file))throw Error('未找到工程素材');
      return media.get(file);
    });
    const id=randomUUID(),dir=path.join(shelf,id);
    fs.mkdirSync(dir,{mode:0o700});
    try{
      for(const [i,file] of files.entries()){
        const source=assetFile(directory,(manifest.publicDir??'public')+'/'+file.path);
        if(fs.statSync(source).size>1024**3)throw Error('单个素材不能超过 1 GiB');
        await fs.promises.copyFile(source,path.join(dir,String(i)),fs.constants.COPYFILE_EXCL);
      }
      const meta=body.meta?{folder:body.meta.folder,usage:body.meta.usage,tags:body.meta.tags}:undefined;
      const record={id,meta,name:String(body.name||files[0]?.name||'Component').slice(0,160),at:Date.now(),
        kind:part?'component':files[0].kind,files,part};
      saveJson(entry(id),record);return summary(record);
    }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
  }
  if(typeof id!=='string'||!key.test(id)||!fs.lstatSync(path.join(shelf,id)).isDirectory())throw Error('找不到公共资源');
  const record=readLocal(entry(id));
  if(record?.id!==id)throw Error('无效公共资源');
  if(action==='remove'){
    fs.rmSync(path.join(shelf,id),{recursive:true});return {};
  }
  if(action!=='take')throw Error('未知资源操作');
  const files=[];
  for(const [i,file] of record.files.entries()){
    const src=assetFile(shelf,id+'/'+i);
    files.push(await importMedia(directory,manifest,file.name,fs.createReadStream(src),{reuse:false}));
  }
  return {files,part:record.part,name:record.name,meta:record.meta};
}
