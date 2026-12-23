import {validateModule} from './src/rule-module.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {pack,unpack,digest} from './src/resource-package.mjs';
import {checkEffect} from './src/effects.mjs';
import {validateLayerScene,validateLayers} from '../src/layers.mjs';
import {resourceFacts} from '../src/resources.mjs';
import {isAssetPath} from '../src/content.mjs';
import {stateDir} from '../src/state.mjs';
import {saveJson} from '../src/files.mjs';
import {assetFile} from '../src/content-project.mjs';
import {capturePart,builtins,partBindings} from './src/portable-part.mjs';
export {capturePart};
import {checkDocument,readLocal,localFolder,inCopy} from './trial.mjs';
import {importMedia,mediaType} from './media-library.mjs';

function exportDirectory(directory){
  const folder=path.join(directory,'Exports');
  if(!fs.existsSync(folder))fs.mkdirSync(folder,{mode:0o700});
  if(!fs.lstatSync(folder).isDirectory())throw Error('工程 Exports 目录不可用');
  return folder;
}

const key=/^[0-9a-f-]{36}$/;
const shelf=path.join(stateDir,'resource-library');
const recentFile=directory=>path.join(localFolder(directory,'resources'),'recent.json');
export function recentResources(dir){
  try{
    const result=readLocal(recentFile(dir),[]);
    return result.filter(t=>['asset','component'].includes(t?.type)&&typeof t.key==='string').slice(0,40);
  }catch{return [];}
}
const summary=({id,name,kind,at,files})=>({id,name,kind,at,count:files.length});
export async function resourceStore(directory,state,body){
  const {action,id}=body;
  if(!['verifyModule','recent','export','prepareShare','inspect','import','drawing','projectImport','read','copy','reveal','list','take'].includes(action))
    throw Error('未知资源操作');
  if(action==='verifyModule'){
    const {part}=body;
    validateModule(part);
    const {importPart}=await import('./src/editor/custom-parts.mjs');
    const {prepare}=await import('./host.mjs');
    const {replay}=await import('./src/rule-engine.mjs');
    const {width,height,fps}=part;
    const scene={id:'ModuleCheck',layerEntry:'src/Stage.tsx',layerVersion:1,animationVersion:1,width,height,fps,
      objects:[],timing:{duration:part.logic.duration,events:[]}};
    const manifest={runtimeVersion:1,entry:'src/index.tsx',positionVersion:2,contentVersion:1,timingVersion:1,
      publicDir:state.job.manifest.publicDir??'public',componentVersions:{},compositions:[scene]};
    const files=part.assets.map(file=>{
      if(!isAssetPath(file)||!mediaType(file))throw Error('模块素材无效');
      return {path:file,name:path.posix.basename(file),kind:mediaType(file).split('/')[0]};
    });
    const values={positions:{},scales:{},timing:{},landings:{}};
    const {doc}=importPart({manifest,values},scene,0,{part,files,name:'模块验收'});
    return inCopy(directory,doc,async folder=>{
      const opened=await prepare({directory:folder,id:scene.id});
      const saved=opened.job.manifest.compositions[0];
      const runs=replay(saved.playback,saved.timing.duration);
      const events=runs.flatMap(r=>r.world.events);
      if(events.length!==part.logic.cases.length||events.some((e,i)=>{
        const row=saved.timing.events[i];
        return row?.id!==e.id||row.base!==e.f||row.result!==e.result||
          JSON.stringify(row.sources)!==JSON.stringify(e.sources)||JSON.stringify(row.targets)!==JSON.stringify(e.targets);
      }))throw Error('模块重开后事件与插入结果不一致');
      return {verified:true,count:events.length};
    });
  }
  if(action==='recent'){
    const items=body.items;
    if(!Array.isArray(items)||items.length>40||items.some(x=>!['asset','component'].includes(x.type)||typeof x.key!=='string'||x.key.length>512))throw Error('无效资源');
    const unique=new Map();
    for(const {key,type} of [...items,...recentResources(directory)])if(!unique.has(type+key))unique.set(type+key,{type,key});
    saveJson(recentFile(directory),[...unique.values()].slice(0,40));return {};
  }
  if(action==='projectImport'){
    return installBundle(directory,state.job.manifest,body.data);
  }
  if(action==='drawing'){
    checkDocument(directory,state,body.doc,body.composition);
    const {stageDrawing}=await import('./src/portable-drawing.mjs');
    return stageDrawing(directory,body.doc,body.part);
  }
  if(action==='export'||action==='prepareShare'){
    const items=await Promise.all(body.items.map(async t=>{
      if(!t.instance)return t;
      const scene=checkDocument(directory,state,body.doc,body.composition);
      const part=capturePart(scene,body.doc,t.instance,true);
      const {captureDrawing}=await import('./src/portable-drawing.mjs');
      part.drawing=await captureDrawing(directory,body.doc.manifest,part);
      return {name:t.name,part};
    }));
    const anchors=items.flatMap(({name,part})=>(part?.bindings??[]).map(b=>name+' · '+b.slot+' · '+b.name));
    if(anchors.length&&body.reviewAnchors)return {anchors};
    const fonts=[...new Set(items.flatMap(refs).filter(f=>mediaType(f)?.startsWith('font/')))];
    if(fonts.length&&!body.includeFonts)return {fonts};
    return exportBundle(directory,state.job.manifest,items,body.name,action==='prepareShare');
  }
  if(action==='inspect'||action==='import'){
    let data;
    try{data=unpack(Buffer.from(body.bytes,'base64'));}
    catch(err){
      if(err instanceof SyntaxError||err instanceof RangeError||err.code)
        throw Error('资源包损坏或解压后超过 64 MiB，请重新导出或拆分后重试');
      throw err;
    }
    validateBundle(data);
    if(action==='inspect')return data.items.map(t=>({name:t.name,kind:kind(t),...resourceFacts(t),drawing:!!t.part?.drawing,
      version:t.effect?.version??t.part?.version??'1.0.0',hash:resourceHash(t,data.media),count:refs(t).length}));
    return installBundle(directory,state.job.manifest,data,body.selected);
  }
  if(action==='reveal'||action==='copy'||action==='read'){
    if(!/^[^/\\:]+\.vb(component|effect|pack)$/.test(body.file))throw Error('无效资源文件');
    const file=assetFile(exportDirectory(directory),body.file);
    if(action==='read')return {bytes:fs.readFileSync(file,'base64')};
    if(process.platform==='darwin'){
      if(action==='reveal')execFileSync('/usr/bin/open',['-R',file]);
      else execFileSync('/usr/bin/osascript',['-e','on run argv','-e','set the clipboard to (POSIX file (item 1 of argv) as alias)','-e','end run',file]);
    }else if(process.platform==='win32'){
      const command=action==='reveal'?`Start-Process explorer.exe -ArgumentList ('/select,"'+$env:VB_PACK+'"')`:'Set-Clipboard -LiteralPath $env:VB_PACK';
      execFileSync('powershell.exe',['-NoProfile','-STA','-Command',command],{env:{...process.env,VB_PACK:file},windowsHide:true});
    }else throw Error('请在导出目录中操作');
    return {};
  }
  // Legacy storage is read-only. No new shared records are created.
  if(!fs.lstatSync(shelf,{throwIfNoEntry:false})?.isDirectory())return [];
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
  if(typeof id!=='string'||!key.test(id)||!fs.lstatSync(path.join(shelf,id)).isDirectory())throw Error('找不到旧版资源');
  const record=readLocal(entry(id));
  if(record?.id!==id)throw Error('无效旧版资源');
  if(action!=='take')throw Error('未知资源操作');
  const files=[];
  for(const [i,file] of record.files.entries()){
    const src=assetFile(shelf,id+'/'+i);
    files.push(await importMedia(directory,manifest,file.name,fs.createReadStream(src),{reuse:false}));
  }
  return {files,part:record.part,name:record.name,meta:record.meta};
}

const kind=t=>t.part?'component':t.effect?'effect':'asset';
const refs=t=>t.part?.assets??(t.path?[t.path]:[]);
const resourceHash=(t,media)=>digest(JSON.stringify([t.name,t.part,t.effect,t.path,t.category,t.dependencies,...refs(t).map(k=>digest(media.find(m=>m.file===k).bytes))]));
function validateBundle({items,media}){
  if(!Array.isArray(items)||!items.length||items.length>512||!Array.isArray(media)||media.length>1024)throw Error('资源数量无效');
  if(Buffer.byteLength(JSON.stringify(items))>3000000)throw Error('资源定义超过 3 MB，请拆分导入');
  const paths=new Set();
  for(const {file,bytes} of media){
    if(!isAssetPath(file)||!mediaType(file)||paths.has(file)||typeof bytes!=='string')throw Error('无效媒体依赖');
    paths.add(file);
  }
  for(const item of items){
    const {name,part,effect,path:file,category,dependencies}=item;
    if(category!=null&&(typeof category!=='string'||!category.trim()||category.length>160)||
      dependencies!==undefined&&(!Array.isArray(dependencies)||dependencies.some(d=>typeof d!=='string'||!d||d.length>160)))
      throw Error('资源分类或依赖标识无效');
    if(typeof name!=='string'||/[\x00-\x1f]/.test(name)||!name.trim()||name.length>160||[part,effect,file].filter(Boolean).length!==1)throw Error('资源描述无效');
    if(effect)checkEffect(effect);
    if(part){
      if(!Array.isArray(part.layers)||!part.layers.length||part.layers.length>2000||!Array.isArray(part.assets)||
        ![part.fps,part.width,part.height].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(part.start))throw Error('组件结构无效');
      if(part.logic!==undefined)validateModule(part);
      validateLayerScene({id:'Package',animationVersion:1,objects:part.layers.map(t=>t.layer)});
      if(part.drawing&&(!Array.isArray(part.drawing.components)||!part.drawing.components.length||
        typeof part.drawing.source!=='string'||Buffer.byteLength(part.drawing.source)>240000))throw Error('绘制代码无效');
      partBindings(part);
      if(new Set(part.assets).size!==part.assets.length)throw Error('重复媒体依赖');
      const ids=new Set(part.layers.map(t=>t.layer.id));
      if(ids.size!==part.layers.length||!ids.has(part.root))throw Error('组件标识冲突');
      const parents=new Map(part.layers.map(t=>[t.layer.id,t.layer.parentId]));
      if(parents.get(part.root)!=null)throw Error('组件根节点无效');
      for(const {layer,effects=[],position,scale} of part.layers){
        let parent=layer.id;
        for(let depth=0;parent!==part.root;depth++){
          if(depth>99||!parents.has(parent))throw Error('组件层级断开或循环');
          parent=parents.get(parent);
        }
        if(layer.effects||!Array.isArray(effects)||position&&(!Array.isArray(position)||position.length!==2||!position.every(Number.isFinite))||
          scale!==undefined&&(!Number.isFinite(scale)||scale<0||scale>400))throw Error('组件变换无效');
        if(layer.keys)validateLayers({Package:{components:{},edits:{node:{keys:layer.keys}}}});
        if(!builtins.has(layer.component)&&!part.drawing?.components?.some(c=>c.name===layer.component)||
          layer.parentId&&!ids.has(layer.parentId)||layer.anchor&&!ids.has(layer.anchor)||
          layer.font&&(!part.assets.includes(layer.font)||!mediaType(layer.font)?.startsWith('font/'))||
          layer.content?.asset&&(!part.assets.includes(layer.content.asset.default)||layer.content.asset.options?.some(o=>!part.assets.includes(o.path)))||effects.length>32)throw Error('组件含不支持的依赖');
        if(!Array.isArray(effects)||effects.some(f=>f?.shared!==undefined))throw Error('组件效果包含无效的跨工程共享关系，请在原工程重新导出');
        effects.forEach(checkEffect);
      }
    }
    for(const key of refs({part,path:file}))if(!paths.has(key))throw Error('缺少依赖 '+key);
  }
}
export function exportBundle(directory,manifest,items,name,forReview=false){
  if(forReview&&items.some(t=>t.part?.drawing))throw Error('公共组件库暂不接受带自定义绘制源码的组件');
  let size=0;
  const media=[...new Set(items.flatMap(refs))].map(file=>{
    const source=assetFile(directory,(manifest.publicDir??'public')+'/'+file);
    size+=fs.statSync(source).size;
    if(size>46*1024*1024)throw Error('媒体超过 46 MiB，请拆分资源包');
    return {file,bytes:fs.readFileSync(source,'base64')};
  });
  const data={items:items.map(t=>t.path?t:{...t,category:resourceFacts(t).category,summary:resourceFacts(t)}),media};
  validateBundle(data);
  const bytes=pack(data);
  const stem=(name||items[0].name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,60).trim()||'VidBricks';
  const base=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)|^\./i.test(stem)?'_'+stem:stem;
  const ext=items.length===1&&kind(items[0])!=='asset'?kind(items[0]):'pack';
  if(forReview){
    if(bytes.length>10*1024*1024)throw Error('投稿文件不能超过 10 MiB，请减少选中的资源');
    // V1 stores the uncompressed manifest size in its single ZIP header.
    if(bytes.readUInt32LE(22)>16*1024*1024)throw Error('投稿资源包解压后不能超过 16 MiB');
    return {file:base+'.vb'+ext,size:bytes.length,bytes:bytes.toString('base64'),
      contents:{items:items.map(t=>t.name),media:media.map(t=>t.file)}};
  }
  const dir=exportDirectory(directory);
  for(let n=1;n<10000;n++){
    const file=base+(n===1?'':' ('+n+')')+'.vb'+ext;
    const location=path.join(dir,file);
    try{fs.writeFileSync(location,bytes,{flag:'wx'});return {file,location,size:bytes.length};}
    catch(e){if(e.code!=='EEXIST')throw e;}
  }
  throw Error('同名文件过多');
}
export async function installBundle(directory,manifest,data,selected){
  validateBundle(data);
  const items=data.items.filter((_,i)=>!selected||selected.includes(i)),needed=new Set(items.flatMap(refs));
  const files=new Map(),created=[];
  const selectedSize=Buffer.byteLength(JSON.stringify(items,null,2));
  if(selectedSize>3800000)throw Error('资源清单超过可保存范围，请分批导入');
  try{
    for(const {file,bytes} of data.media){
      if(!needed.has(file))continue;
      const item=await importMedia(directory,manifest,path.posix.basename(file),Readable.from([Buffer.from(bytes,'base64')]),{fonts:true});
      if(!item.reused)created.push(assetFile(directory,(manifest.publicDir??'public')+'/'+item.path));
      files.set(file,item);
    }
    const resources=items.map(t=>{
      const hash=resourceHash(t,data.media);
      if(t.path)return {name:t.name,hash,path:files.get(t.path).path};
      const metadata={name:t.name,hash,category:resourceFacts(t).category,dependencies:t.dependencies};
      if(t.effect)return {...metadata,effect:t.effect,summary:resourceFacts(t)};
      const part=structuredClone(t.part);
      for(const {layer} of part.layers){
        const asset=layer.content?.asset;
        if(asset){
          asset.default=files.get(asset.default).path;
          for(const o of asset.options??[])o.path=files.get(o.path).path;
        }
        if(layer.font)layer.font=files.get(layer.font).path;
      }
      part.assets=part.assets.map(k=>files.get(k).path);
      return {...metadata,part,summary:resourceFacts({...metadata,part})};
    });
    const existing=manifest.resources?.portable??[];
    const incoming=resources.filter(r=>!r.path&&!existing.some(t=>t.hash===r.hash));
    const estimate={...manifest,resources:{...manifest.resources,portable:[...existing,...incoming]}};
    if(Buffer.byteLength(JSON.stringify(estimate,null,2))>3999000)throw Error('工程清单将超过 4 MB，请减少导入项');
    return {items:resources,files:[...files.values()].filter(f=>f.kind!=='font')};
  }catch(e){
    for(const file of created)fs.rmSync(file,{force:true});
    throw e;
  }
}
