import {parentDelta} from '../../../src/transform.mjs';
import {custom,partKey} from './custom-parts.mjs';
import {visualSlot,contentValue,setContentValue} from '../../../src/content.mjs';
import {duplicateLayers,editLayers,layerGraph,layerFrame,sampleLayer,changePose} from '../../../src/layers.mjs';
import {ui} from '../../../src/language.mjs';
import {shotAt} from '../insert.mjs';

const names={
  Shape:'形状',Disc:'圆盘',Tile:'卡片',Group:'对象组',Folder:'图层组',Title:'标题文字',Artwork:'图片',Video:'视频',
  Music:'音频',AgentSfx:'动作音效',Backdrop:'背景',Platform:'展示台',Ribbon:'飘带'};
export const componentName=(key,meta)=>meta?.name||ui(names[key]??key,key.replace(/([a-z])([A-Z])/g,'$1 $2'));
export function indexLibrary(scene,bound,values,files,resources={}){
  const assets=new Map(),components=new Map(),texts=[],byLayer=new Map();
  const connect=(file,n)=>{
    if(!file||file.rows.includes(n))return;
    file.rows.push(n);
    if(!byLayer.has(n.id))byLayer.set(n.id,[]);
    byLayer.get(n.id).push(file);
  };
  const declared=new Map();
  for(const file of files.values()){
    const meta=resources.assets?.[file.path]??{};
    if(meta.removed)continue;
    const folder=meta.folder??file.path.split('/').slice(0,-1).join('/');
    const item={...file,name:meta.name??file.name??file.path,key:file.path,folder,meta,rows:[],type:'asset'};
    assets.set(file.path,item);
    for(const id of meta.layers??[]){
      if(!declared.has(id))declared.set(id,[]);
      declared.get(id).push(item);
    }
  }
  for(const n of bound.graph.all){
    if(n.removed)continue;
    const key=partKey(n),meta=Object.hasOwn(resources.components??{},key)?resources.components[key]:{};
    if(!components.has(key))components.set(key,{key,type:'component',name:key===n.component?componentName(key,meta):meta.name||n.name,meta,rows:[],
      category:meta.category??(custom(n)?ui('我的组件','My components'):n.family.startsWith('vb-slot-')?ui('组件子层','Part layers'):n.group?ui('组合','Groups'):n.audio?ui('声音','Audio'):
        n.content?.text!==undefined?ui('文字','Text'):ui('画面','Visuals'))});
    components.get(key).rows.push(n);
    if(n.content?.asset)for(const span of spans(scene,values,n))connect(assets.get(span.path),n);
    for(const path of meta.assets??resources.components?.[n.component]?.assets??[])connect(assets.get(path),n);
    for(const item of declared.get(n.id)??[])connect(item,n);
    if(n.content?.text!==undefined||n.props?.text!==undefined){
      const field=bound.describe(n.id).controls.find(c=>c.key==='text');
      if(field)texts.push({key:n.id,name:field.value||ui('空文本','Empty text'),type:'text',rows:[n]});
    }
  }
  return {assets,components,texts,byLayer};
}

export function compatibleMedia(n,kind){
  const original=n?.content?.asset?.kind;
  return original===kind||(visualSlot(n)&&['image','video'].includes(kind));
}
export function editableAsset(bound,n,kind){
  return n&&!n.locked&&!n.disabled&&!n.removed&&![n,...bound.graph.ancestors(n)].some(row=>row.protect?.includes('asset'))&&compatibleMedia(n,kind)&&
    bound.describe(n.id).controls.some(c=>c.key==='asset');
}
// Resolve the last active region for each span, including resets to defaults.
function spans(scene,values,n,range={}){
  const from=Math.max(n.cutIn,range.from??0),to=Math.min(n.cutOut,range.to??Infinity);
  if(from>=to)return [];
  const edges=new Set([from,to]),overrides=[];
  for(const r of scene.regions??[]){
    if(r.to<=from||r.from>=to)continue;
    for(const {path,value} of r.changes){
      if(path[0]!=='content'||path[1]!==n.id||path[2]!=='asset')continue;
      overrides.push({...r,path:value??n.content.asset.default});
      edges.add(Math.max(from,r.from));edges.add(Math.min(to,r.to));
    }
  }
  const frames=[...edges].sort((a,b)=>a-b);
  return frames.slice(0,-1).map((at,i)=>({from:at,to:frames[i+1],
    path:overrides.findLast(r=>at>=r.from&&at<r.to)?.path??contentValue(values,n,'asset')}));
}
function mediaRange(scene,values,frame,scope){
  if(scope==='shot')return shotAt(scene,values,frame);
  if(scope?.kind!=='range')return {};
  const {from,to}=scope;
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||from>=to||to>(scene.timing?.duration??scene.duration))
    throw Error(ui('换源帧区间无效','Invalid replacement range'));
  return {from,to};
}
export function usageTargets(state,scene,item,scope){
  const range=mediaRange(scene,state.draft,state.frame,scope);
  return item.rows.filter(n=>editableAsset(state.bound,n,item.kind)&&
    spans(scene,state.draft,n,range).some(s=>s.path===item.path));
}

// Extend only the target slot's compatible media options. The instance override
// stays keyed by layer ID even when several instances share one definition.
export function replaceMedia({current,bound,frame},scene,ids,file,old,scope,crop){
  const rows=[...new Set(ids)].map(id=>bound.graph.nodes.get(id));
  if(!rows.length||!rows.every(n=>editableAsset(bound,n,file.kind)))throw Error(ui('请选择兼容且未锁定的图层','Choose compatible unlocked layers'));
  if(file.kind==='audio'&&file.duration>0&&rows.some(n=>!n.props?.loop&&n.props?.trimBefore>=Math.ceil(file.duration*scene.fps)))
    throw Error(ui('起播位置超过新音源时长，请先调小源偏移。','Source offset exceeds the new audio duration.'));
  const sources=new Set(rows.map(n=>n.source));
  const part=current.manifest.compositions.find(s=>s.id===scene.id);
  const objects=part.objects.map(n=>{
    const slot=n.content?.asset;
    if(!sources.has(n.id)||!slot)return n;
    const existing=slot.options.find(o=>o.path===file.path);
    const timed=['audio','video'].includes(file.kind)&&Number.isFinite(file.duration)&&file.duration>0;
    if(existing&&!timed)return n;
    const option=existing?{...existing}:{path:file.path,name:(file.name||file.path).slice(0,160)};
    if(slot.kind!==file.kind)option.kind=file.kind;
    if(timed)option.duration=file.duration;
    const options=existing?slot.options.map(o=>o===existing?option:o):[...slot.options,option];
    return {...n,content:{...n.content,asset:{...slot,options}}};
  });
  let values=current.values;
  const range=mediaRange(scene,values,frame,scope);
  const windows=new Map(),globalIds=new Set();
  for(const n of rows){
    const all=spans(scene,values,n,range);
    const matched=all.filter(s=>!old||s.path===old);
    const global=matched.length===all.length&&matched.length&&matched[0].from===n.cutIn&&matched.at(-1).to===n.cutOut;
    if(global){
      values=setContentValue(values,n,'asset',file.path);
      if(crop)values=editLayers(scene,values,{[n.id]:{crop}});
      globalIds.add(n.id);
      continue;
    }
    for(const {from,to} of matched){
      const key=from+'/'+to;
      if(!windows.has(key))windows.set(key,{from,to,changes:[]});
      windows.get(key).changes.push({path:['content',n.id,'asset'],value:file.path});
    }
  }
  const next={...part,objects};
  if(part.regions||windows.size){
    const regions=(part.regions??[]).map(r=>({...r,changes:r.changes.filter(({path})=>
      !(path[0]==='content'&&globalIds.has(path[1])&&path[2]==='asset'))})).filter(r=>r.changes.length);
    next.regions=[...regions,...windows.values()];
  }
  const manifest={...current.manifest,compositions:current.manifest.compositions.map(s=>s===part?next:s)};
  if(manifest.componentVersions&&rows.some(n=>n.content.asset.kind!==file.kind)){
    manifest.componentVersions={...manifest.componentVersions,[file.kind==='video'?'Video':'Artwork']:1};
  }
  return {manifest,values};
}

export function copyInstances(scene,values,ids,frame,pivot){
  const copy=duplicateLayers(scene,values,ids,{full:true});
  if(frame===undefined)return copy;
  const graph=layerGraph(scene,copy.values);
  const roots=copy.ids.map(id=>graph.nodes.get(id));
  const delta=frame-Math.min(...roots.map(n=>n.cutIn));
  const edits=Object.fromEntries(roots.map(n=>[n.id,{shift:(n.shift??0)+delta}]));
  let next=editLayers(scene,copy.values,edits);
  if(pivot){
    const shifted=layerGraph(scene,next),rows=layerFrame(shifted,next,frame).nodes;
    const visuals=copy.ids.map(id=>shifted.nodes.get(id)).filter(n=>!n.audio);
    const anchor=rows.get(visuals[0]?.id)?.tr.pivot;
    for(const n of visuals){
      const pose=sampleLayer(n,next,frame);
      const [dx,dy]=parentDelta(rows.get(n.id).tr,pivot[0]-anchor[0],pivot[1]-anchor[1]);
      next=changePose(next,scene,n,frame,{x:pose.x+dx,y:pose.y+dy});
    }
  }
  return {...copy,values:next};
}
