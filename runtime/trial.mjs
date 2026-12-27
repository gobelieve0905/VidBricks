import {isAssetPath} from '../src/content.mjs';
import {isProjectData,projectBytes,checkpointBytes} from '../src/project-size.mjs';
import {generated} from './src/generated.mjs';
import {approvedRegistry,stagedArt} from './generated-art.mjs';
export {approvedRegistry};
export {requestScope,changedLayers} from './src/creation-impact.mjs';
export {captureBaseline,startBaseline,verifyBaseline,candidateDigest,rebaseCreation} from './creation-baseline.mjs';
export {preflight,mergeTracks} from './src/linked-tracks.mjs';
export {protectEdits} from './object-tracks.mjs';
import {validateResources} from '../src/resources.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {saveJson,hash} from '../src/files.mjs';
import {assetFile,checkProjectContent} from '../src/content-project.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {validateProject} from './src/contract.mjs';
import {selectScene} from './src/scene.mjs';
import {projectArt} from './project-art.mjs';
import {bundle} from './build.mjs';
import {prepare} from './host.mjs';
import {still,withDeliverySession} from './delivery.mjs';

// Survive module upgrades while a creation request is in flight.
export const creationLocks=new Set();
export const activeChats=new Map();
export function creationFile(directory,id,session){
  const key=session && session!=='legacy'?JSON.stringify([id,session]):id;
  return path.join(localFolder(directory,'creation'),hash(key)+'.json');
}
export function clearCheckpoint(file){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return 0;
  if(!stat.isFile())throw Error('生成记录无效');
  fs.unlinkSync(file);
  return stat.size;
}
const plan='vidbricks-project.json',refine='vidbricks-refine.json';
export function localFolder(root,name) {
  const dir=path.join(root,'.vidbricks');
  for (const location of [dir,path.join(dir,name)]) {
    if(!fs.existsSync(location))fs.mkdirSync(location,{mode:0o700});
    if(!fs.lstatSync(location).isDirectory())throw Error('本地记录目录不可用');
  }
  return path.join(dir,name);
}
export {checkpointBytes};
export function saveCheckpoint(file,data){
  saveJson(file,data,0,checkpointBytes);
}
function localLimit(file){
  const name=path.basename(file),folder=path.basename(path.dirname(file));
  if(isProjectData(name))return projectBytes;
  if(folder==='conversation'&&name==='history.json'||['snapshots','creation'].includes(folder)||
    ['.inspected.json','.query-index.json','.history.json'].includes(name))return checkpointBytes;
  return 16_000_000;
}
// Check the exact compact UTF-8 payload before replacing a readable record.
export function saveLocal(file,data){
  saveJson(file,data,0,localLimit(file));
}
export function readLocalFile(file,encoding) {
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return;
  if(!stat.isFile()||stat.size>localLimit(file))throw Error('本地记录无效');
  return fs.readFileSync(file,encoding);
}
export function readLocal(file,fallback) {
  const text=readLocalFile(file,'utf8');
  return text===undefined?fallback:JSON.parse(text);
}
export function checkDocument(directory,state,doc,id) {
  const {manifest,values}=doc;
  const scene=selectScene(manifest,id);
  const registry=approvedRegistry(directory,state,manifest);
  validateRefinement(values);
  validateProject(registry,manifest,values);
  checkProjectContent(directory,manifest);
  return scene;
}

export function backUp(directory,doc,reason) {
  const id=randomUUID();
  const file=path.join(localFolder(directory,'snapshots'),id+'.json');
  const info={id,date:new Date().toISOString(),reason:reason.slice(0,180),digest:hash(JSON.stringify(doc))};
  saveCheckpoint(file,{info,doc});
  return info;
}
export function snapshots(directory) {
  const dir=localFolder(directory,'snapshots');
  return fs.readdirSync(dir).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))
    .map(name=>readLocal(path.join(dir,name)).info).sort((a,b)=>b.date.localeCompare(a.date));
}
export function restore(directory,id) {
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无效的快照编号');
  const record=readLocal(path.join(localFolder(directory,'snapshots'),id+'.json'));
  if(!record||record.info.digest!==hash(JSON.stringify(record.doc)))throw Error('找不到快照或快照已损坏');
  return record.doc;
}

export async function inCopy(directory,doc,run,extraPaths=[],sources=stagedArt(directory,doc.manifest),sounds=new Map()) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks trial '));
  try {
    const {manifest,values}=doc;
    saveJson(path.join(folder,plan),manifest);
    saveJson(path.join(folder,refine),values);
    // Keep the dependency identity in the isolated candidate identical to
    // the source project. The renderer contract hashes this lock when it is
    // present, so omitting it would make review and delivery disagree.
    for (const name of ['package-lock.json','dependency-lock.json','pnpm-lock.yaml','yarn.lock','bun.lockb']) {
      const source=path.join(directory,name),stat=fs.lstatSync(source,{throwIfNoEntry:false});
      if(stat?.isFile())fs.copyFileSync(source,path.join(folder,name),fs.constants.COPYFILE_EXCL);
    }
    if(manifest.art) {
      const art=projectArt(directory,manifest,sources);
      await bundle(manifest.entry,art);
      if(generated(manifest))await art.includeTypes();
      for(const [name,text] of art.sources) {
        const file=path.join(folder,name);
        fs.mkdirSync(path.dirname(file),{recursive:true});
        fs.writeFileSync(file,text,{flag:'wx'});
      }
    }
    const paths=validateResources(manifest.resources);
    for (const scene of manifest.compositions) for (const row of scene.objects) {
      for(const o of row.content?.asset?.options??[])paths.add(o.path);
      if(row.font)paths.add(row.font);
    }
    for(const rel of extraPaths)paths.add(rel);
    for (const rel of paths) {
      const name=(manifest.publicDir??'public')+'/'+rel;
      if(!isAssetPath(name))throw Error('无效素材路径');
      if(sounds.has(rel)&&/^Media\/VB-(music|sfx)-[a-f0-9]{24}\.wav$/.test(rel)){
        const dst=path.join(folder,name);
        fs.mkdirSync(path.dirname(dst),{recursive:true});
        fs.writeFileSync(dst,sounds.get(rel),{flag:'wx'});
        continue;
      }
      const src=assetFile(directory,name);
      const dst=path.join(folder,name);
      fs.mkdirSync(path.dirname(dst),{recursive:true});
      fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
    }
    return await run(folder);
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
}
export async function sampleDocument(directory,doc,id,at,signal,{check=false,sources}={}) {
  signal?.throwIfAborted();
  return inCopy(directory,doc,async folder=>{
    if(check) {
      const {checkDrawings}=await import('../src/check-drawings.mjs');
      await checkDrawings(folder);
    }
    const snapshot=await prepare({directory:folder,id});
    signal?.throwIfAborted();
    const frames=Array.isArray(at)?at:[at];
    async function capture(session){
      const results=[];
      for(const f of frames){
        const frame=Math.min(snapshot.job.scene.duration-1,f);
        const image=await still(snapshot,frame,{signal,session});
        results.push({frame,src:'data:image/png;base64,'+image.toString('base64')});
      }
      return Array.isArray(at)?results:results[0];
    }
    return frames.length>1?withDeliverySession(capture):capture();
  },[],sources);
}
