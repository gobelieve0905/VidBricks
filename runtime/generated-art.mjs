import path from 'node:path';
import fs from 'node:fs';
import {hash,sourceText} from '../src/files.mjs';
import {workspacePath} from '../src/project-workspace.mjs';
import {schema} from './src/schema.mjs';
import {generated} from './src/generated.mjs';

import {releaseAssets} from '../src/content-project.mjs';

const revisions=new Map();
const key=manifest=>JSON.stringify([manifest.art,manifest.components,manifest.agentComponents,manifest.agentBase]);
const table=root=>{
  if(!revisions.has(root))revisions.set(root,new Map());
  return revisions.get(root);
};
export function rememberArt(root,manifest,files=new Map()){
  table(root).set(key(manifest),files);
}
const editors=new Map(),holds=new Map();
export function retainDraft(root,id,acquire){
  if(!editors.has(root))return;
  if(!holds.has(root))holds.set(root,new Map());
  const active=holds.get(root);
  if(!active.has(id))active.set(id,acquire());
}
export function retainArt(root){
  editors.set(root,(editors.get(root)??0)+1);
  return ()=>{
    const count=editors.get(root)-1;
    if(count)editors.set(root,count);
    else {editors.delete(root);revisions.delete(root);releaseAssets(root);
      for(const release of holds.get(root)?.values()??[])release();
      holds.delete(root);}
  };
}
export function stagedArt(root,manifest){return revisions.get(root)?.get(key(manifest));}
export function approvedRegistry(root,state,manifest){
  const base=state.job.manifest;
  for(const k of ['entry','runtimeVersion','publicDir'])
    if(base[k]!==manifest[k])throw Error('草稿组件版本与工程不符 '+k);
  if(key(base)===key(manifest))return state.registry;
  if(!stagedArt(root,manifest))throw Error('草稿组件版本与工程不符，请重新生成或载入工程');
  // Schema callbacks are inert. Keep host audio cues without loading draft artwork.
  const registry=new Map(schema(manifest));
  for(const [name,entry] of state.registry??[]){
    if(entry.cue&&registry.get(name)?.cue)registry.set(name,entry);
  }
  return registry;
}

// Keep writes in a fresh namespace. The model cannot choose a destination
// in the original project or supply the glue module that imports other art.
export function drawingPath(name){
  return typeof name==='string'&&/^drawings\/(?:[\w-]+\/)*[\w-]+\.[jt]sx?$/.test(name)&&!/^drawings\/index\.tsx$/i.test(name);
}
export function readDrawings(root){
  const files={};
  let size=0;
  function scan(name){
    const folder=workspacePath(root,name,true);
    if(!fs.existsSync(folder))return;
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      const file=name+'/'+entry.name;
      if(entry.isDirectory()){scan(file);continue;}
      if(!entry.isFile()||!drawingPath(file))throw Error('不支持的组件文件 '+file);
      const text=sourceText(root,file);
      size+=Buffer.byteLength(text);
      if(Object.keys(files).length>=64||size>1500000)throw Error('请精简组件，最多 64 个源码文件、合计 1.5 MB');
      files[file]=text;
    }
  }
  scan('drawings');
  return files;
}
export function attachDrawings(root,next,program,files={},target,priorSources){
  const names=Object.keys(files);
  if(!names.length&&!program.components?.length)return {next};
  if(new Set(names.map(n=>n.toLowerCase())).size!==names.length||names.some(n=>/^drawings\/art\.[jt]sx?$/i.test(n)&&n!=='drawings/art.tsx'))
    throw Error('组件文件名冲突，入口请使用 drawings/art.tsx');
  if(!files['drawings/art.tsx']||!Array.isArray(program.components)||!program.components.length)
    throw Error('请写入 drawings/art.tsx 并在 scene.json 的 components 声明新组件');
  const {manifest}=next;
  const custom=program.components.map(({name,version=1,props={},content={},renderer})=>{
    if(typeof name!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)||version!==1)throw Error('组件名称或版本无效 '+name);
    return {name,version,props,content,...(renderer?{renderer}:{})};
  });
  const owned=new Set(custom.map(c=>c.name));
  const old=manifest.components??[];
  for(const c of old)if(owned.has(c.name)){
    if(!generated(manifest)||!manifest.agentComponents?.includes(c.name)||
      manifest.compositions.some(scene=>scene.id!==target&&scene.objects.some(o=>o.component===c.name)))
      throw Error('不能覆盖现有共享组件，请使用新名称 '+c.name);
  }
  // Replacing the entire set should not execute obsolete module initializers
  // or keep adding another wrapper to every successive render.
  const replace=generated(manifest)&&Array.isArray(manifest.agentComponents)&&
    manifest.agentComponents.every(name=>owned.has(name))&&Object.hasOwn(manifest,'agentBase');
  const original=replace?manifest.agentBase:manifest.art;
  if(original&&!/^src\/(?:[\w.-]+\/)*[\w.-]+\.[jt]sx?$/.test(original))throw Error('工程原始绘制入口无效');
  const prefix='src/ai-'+hash(JSON.stringify([original,custom,files])).slice(0,32)+'/';
  const sources=replace?new Map():new Map(priorSources??stagedArt(root,manifest));
  for(const [name,source] of Object.entries(files)){
    if(!drawingPath(name)||typeof source!=='string'||Buffer.byteLength(source)>256000)throw Error('组件路径或大小无效 '+name);
    sources.set(prefix+name.slice(9),source);
  }
  const base=original?'import original from '+JSON.stringify('../'+original.slice(4).replace(/\.[jt]sx?$/,''))+';':'const original={};';
  const entry=prefix+'index.tsx';
  sources.set(entry,[base,"import parts from './art';",'export default {...original,'+
    custom.map(c=>c.name+':parts.'+c.name).join(',')+'};'].join('\n'));
  const updated={...manifest,agentBase:generated(manifest)?manifest.agentBase:manifest.art??null,art:entry,components:[...old.filter(c=>!owned.has(c.name)),...custom],
    agentComponents:[...new Set([...(manifest.agentComponents??[]),...owned])]};
  if(updated.componentVersions)updated.componentVersions={...updated.componentVersions,...Object.fromEntries(custom.map(c=>[c.name,1]))};
  schema(updated);
  return {next:{...next,manifest:updated},sources};
}

// Only a previously reviewed set of bytes can be saved. No source string
// from /save is ever executed or written. Roll back just our new files on error.
export function persistArt(root,state,manifest,save){
  const registry=approvedRegistry(root,state,manifest);
  const sources=stagedArt(root,manifest)??new Map(),created=[];
  try{
    for(const [name,source] of sources){
      const file=workspacePath(root,name);
      if(fs.existsSync(file)){
        if(sourceText(root,name)!==source)throw Error('组件文件已变化 '+name);
        continue;
      }
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,source,{flag:'wx'});
      created.push([file,source]);
    }
    return save(registry);
  }catch(error){
    for(const [file,source] of created.reverse()){
      if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')===source)fs.unlinkSync(file);
    }
    throw error;
  }
}
