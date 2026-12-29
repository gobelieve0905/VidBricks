import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createProject} from './scaffold.mjs';
import {importMedia} from '../runtime/media-library.mjs';
import {readJson} from './files.mjs';
import {isAssetPath} from './content.mjs';
import {checkPositionProject} from './position-check.mjs';
import {checkDesktopProject} from './migration.mjs';
import {analyzeVideoObjects} from './local-video-analysis.mjs';
import {decompositionSourcePlan} from './decomposition-request.mjs';
import {reconstructCodeSource,snapshotCodeSource,codeSourceReconstructionProvider} from './code-source-reconstruction.mjs';
import {privateTempDirectory} from './state.mjs';

export const decompositionModes=Object.freeze(['exact','reconstruct','hybrid']);
export const decompositionLayerLevels=Object.freeze(['L0','L1','L2','L3']);
export const decompositionStatuses=Object.freeze(['pending','analyzing','draft','partial','verified','blocked']);
export const representationKinds=Object.freeze(['source-backed','reconstructed','structural-only']);
export const editabilityStatuses=Object.freeze(['verified','partial','unverified','not-editable']);
export const recognitionStatuses=Object.freeze(['observed','inferred','unknown']);
export {decompositionLevelOptions,decompositionSourceOptions,decompositionIntake,decompositionQuestionText,isDecompositionRequest,parseDecompositionChoices,resolveDecompositionChoices} from './decomposition-request.mjs';
export {reconstructCodeSource,snapshotCodeSource,codeSourceReconstructionProvider} from './code-source-reconstruction.mjs';

function oneOf(value,values,label) {
  if(!values.includes(value))throw Error(`${label}无效：${value}`);
  return value;
}

export function classifyDecompositionElement({representation='structural-only',editability='unverified',confidence=null,bakedReason=null}={}) {
  oneOf(representation,representationKinds,'元素表示方式');
  oneOf(editability,editabilityStatuses,'元素可编辑状态');
  if(confidence!==null&&(!Number.isFinite(confidence)||confidence<0||confidence>1))
    throw Error('元素置信度必须在 0 到 1 之间');
  if(representation==='source-backed'&&editability==='verified')
    throw Error('source-backed 元素只能整体编辑，不能标记为已验证的独立编辑');
  if(representation==='structural-only'&&editability==='verified')
    throw Error('structural-only 元素不能标记为已验证');
  if(representation==='source-backed'&&!bakedReason) bakedReason='原视频已经合成，未提供可分离原件';
  return {representation,editability,confidence,bakedReason};
}

function finiteBox(value) {
  const box=Array.isArray(value)?value:{x:value?.x,y:value?.y,width:value?.width,height:value?.height};
  if(!Array.isArray(box)&&!value)return;
  const [x,y,width,height]=Array.isArray(box)?box:[box.x,box.y,box.width,box.height];
  if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0||x<0||y<0)
    throw Error('识别元素的边界框无效');
  return {x,y,width,height};
}

function frameRange(element,frameCount) {
  const raw=element.sourceFrameRange??[element.from??0,element.to??frameCount];
  if(!Array.isArray(raw)||raw.length!==2||!raw.every(Number.isSafeInteger)||raw[0]<0||raw[1]<=raw[0]||raw[1]>frameCount)
    throw Error('识别元素的帧范围无效');
  return [raw[0],raw[1]];
}

function aggregateRecognition(analysis) {
  if(Array.isArray(analysis.elements))return analysis.elements;
  const rows=new Map();
  for(const observation of analysis.observations??[]) {
    if(!Number.isSafeInteger(observation.frame)||!Array.isArray(observation.elements))continue;
    for(const item of observation.elements) {
      if(!item?.id)continue;
      const row=rows.get(item.id)??{...item,evidence:[]};
      const bbox=finiteBox(item.bbox??item.bounds);
      if(bbox&&!row.bbox)row.bbox=bbox;
      row.evidence.push({frame:observation.frame,...bbox?{bbox}:{},...(item.visible===undefined?{}:{visible:!!item.visible})});
      rows.set(item.id,row);
    }
  }
  return [...rows.values()];
}

function normalizeAnalysisAsset(value) {
  if(typeof value!=='string'||path.isAbsolute(value)||/^[A-Za-z]:[\\/]/.test(value))return value;
  return value.replaceAll('\\','/');
}

function normalizeTracking(value,range,width,height) {
  if(!value)return;
  const rows=value.observations??value.frames;
  if(!Array.isArray(rows)||rows.length<2)return;
  const observations=rows.map(row=>{
    const frame=Number.isSafeInteger(row?.frame)?row.frame:row?.f;
    const bbox=finiteBox(row?.bbox??row?.bounds);
    if(!Number.isSafeInteger(frame)||frame<range[0]||frame>=range[1]||!bbox||bbox.x+bbox.width>width||bbox.y+bbox.height>height)
      throw Error('识别元素的跟踪观测无效');
    const confidence=row.confidence===undefined||row.confidence===null?null:Number(row.confidence);
    if(confidence!==null&&(!Number.isFinite(confidence)||confidence<0||confidence>1))throw Error('识别元素的跟踪置信度无效');
    return {frame,bbox,visible:row.visible!==false,confidence};
  });
  for(let i=1;i<observations.length;i++)if(observations[i].frame<=observations[i-1].frame)throw Error('识别元素的跟踪帧必须递增');
  const layer=Number.isSafeInteger(value.layer?.zIndex)?{zIndex:value.layer.zIndex,
    role:value.layer.role??'tracked-object',parentId:value.layer.parentId??null}:undefined;
  return {provider:value.provider??'local-tracker',status:value.status??'tracked',method:value.method??'observations',observations,...layer?{layer}:{}};
}

// Recognition is deliberately an adapter boundary. A model, a human labeler,
// or a local detector may produce the same evidence-shaped JSON. This function
// validates and normalizes that evidence without claiming that a baked pixel
// region is independently editable.
export function recognizeDecompositionObjects({analysis,sourceDigest,frameCount,width,height,assetBase}={}) {
  if(!analysis||typeof analysis!=='object')throw Error('缺少对象识别结果');
  if(analysis.sourceDigest&&sourceDigest&&analysis.sourceDigest!==sourceDigest)
    throw Error('对象识别结果与源视频版本不一致');
  const elements=aggregateRecognition(analysis);
  if(!elements.length&&analysis.provider!=='local-frame-difference')throw Error('对象识别结果没有元素');
  const ids=new Set();
  const normalized=elements.map((item,index)=>{
    const id=String(item.id??'').trim();
    if(!id||ids.has(id))throw Error('识别结果含重复或空元素 ID '+id);
    if(id==='source-video')throw Error('识别结果不能占用保真基底 ID');
    ids.add(id);
    const range=frameRange(item,frameCount);
    const bbox=finiteBox(item.bbox??item.bounds);
    if(bbox&&(bbox.x+bbox.width>width||bbox.y+bbox.height>height))throw Error('识别元素超出画布 '+id);
    const status=item.recognitionStatus??item.status??'observed';
    oneOf(status,recognitionStatuses,'识别状态');
    const confidence=item.confidence===undefined?null:Number(item.confidence);
    if(confidence!==null&&(!Number.isFinite(confidence)||confidence<0||confidence>1))throw Error('识别置信度无效 '+id);
    const asset=normalizeAnalysisAsset(typeof item.asset==='object'?item.asset?.path:item.asset);
    const kind=item.kind??(item.text!==undefined?'text':asset&&/\.(mp4|m4v|webm|mov)$/i.test(asset)?'video':asset?'image':'unknown');
    const representation=item.representation??(asset||item.text!==undefined||kind==='shape'?'reconstructed':'structural-only');
    const editability=item.editability??'unverified';
    const evidence=Array.isArray(item.evidence)?item.evidence.map(row=>({
      frame:row.frame,bbox:row.bbox?finiteBox(row.bbox):undefined,source:row.source??analysis.provider??'analysis'
    })):[];
    const tracking=normalizeTracking(item.tracking,range,width,height);
    return {id,name:item.name??id,kind,component:item.component??null,parentId:item.parentId??null,
      bbox,sourceFrameRange:range,confidence,recognitionStatus:status,representation,editability,
      asset,assetBase:item.assetBase??assetBase,text:item.text,color:item.color,props:item.props,
      evidence,controls:item.controls??[],tracking};
  });
  return {schemaVersion:1,provider:analysis.provider??'external-analysis',sourceDigest:sourceDigest??analysis.sourceDigest??null,
    frames:analysis.frames??normalized.flatMap(row=>row.evidence.map(e=>e.frame)).filter(Number.isSafeInteger),
    status:'observed',elements:normalized};
}

export function createDecompositionManifest({source,sourceDigest,width,height,fps,duration,mode='hybrid',layerLevel='L3',sourceMode='auto',codeSource,status='pending',elements=[],issues=[]}={}) {
  oneOf(mode,decompositionModes,'拆解模式');
  oneOf(layerLevel,decompositionLayerLevels,'拆解层级');
  oneOf(status,decompositionStatuses,'拆解状态');
  const sourcePlan=decompositionSourcePlan({sourceMode,codeSource,codeSourceAvailable:codeSource===undefined?false:true});
  if(!source||typeof source!=='string')throw Error('拆解清单缺少源素材');
  if(![width,height,fps,duration].every(Number.isFinite)||width<=0||height<=0||fps<=0||duration<=0)
    throw Error('拆解清单缺少有效的合成规格');
  if(!Array.isArray(elements)||!Array.isArray(issues))throw Error('拆解清单的元素或问题列表无效');
  return {
    schemaVersion:1,
    task:'video-decomposition',
    status,
    mode,
    layerLevel,
    sourceMode:sourcePlan.mode,
    sourceStrategy:sourcePlan.action,
    source:{path:source,digest:sourceDigest??null,width,height,fps,duration,
      ...(sourcePlan.codeSource||sourcePlan.available!==undefined?{code:sourcePlan}:{} )},
    elements:elements.map(element=>({
      id:element.id,name:element.name??element.id,sourceFrameRange:element.sourceFrameRange??null,
      parentId:element.parentId??null,component:element.component??null,
      ...classifyDecompositionElement(element),
      evidence:element.evidence??[]
    })),
    audio:{representation:'source-backed',editability:'not-editable',tracks:[],bakedReason:'输入视频只提供混合音频，未提供分轨'},
    fidelity:{status:mode==='exact'?'pending':'unverified',sourcePreserved:true},
    editability:{status:'unverified',verifiedIds:[],pendingIds:[]},
    issues:[...issues]
  };
}

export function decompositionDelivery(manifest) {
  if(!manifest||manifest.task!=='video-decomposition')throw Error('无效的拆解清单');
  const elements=manifest.elements??[];
  const editable=elements.filter(element=>element.editability==='verified').length;
  const pending=elements.filter(element=>element.editability!=='verified').length;
  return {
    importable:manifest.status!=='blocked',
    editable:editable>0,
    fidelity:manifest.fidelity?.status==='verified',
    sourceMode:manifest.sourceMode??'auto',
    sourceStrategy:manifest.sourceStrategy??'auto',
    counts:{elements:elements.length,editable,pending},
    status:manifest.status
  };
}

function projectAsset(root,manifest,relative) {
  if(!relative||!isAssetPath(relative))return;
  const location=path.join(root,manifest.publicDir??'public',relative);
  return fs.lstatSync(location,{throwIfNoEntry:false})?.isFile()?relative:undefined;
}

async function materializeReconstructionAsset(root,manifest,element) {
  if(!element.asset||element.kind==='text'||element.kind==='shape')return;
  const existing=projectAsset(root,manifest,element.asset);
  if(existing)return existing;
  const base=element.assetBase&&path.resolve(element.assetBase);
  const source=path.isAbsolute(element.asset)?element.asset:path.resolve(base??root,element.asset);
  if(!fs.lstatSync(source,{throwIfNoEntry:false})?.isFile())throw Error('找不到重建素材 '+element.asset);
  const item=await importMedia(root,manifest,path.basename(source),fs.createReadStream(source));
  return item.path;
}

function reconstructedObject(element,asset,frameCount) {
  const [from,to]=element.sourceFrameRange;
  const box=element.bbox;
  const pivot=box?[box.x+box.width/2,box.y+box.height/2]:[0,0];
  const size=box?[box.width,box.height]:undefined;
  const component=element.component??(element.kind==='video'?'Video':element.kind==='text'?'Title':element.kind==='shape'?'Shape':'Artwork');
  if(!['Artwork','Video','Title','Shape'].includes(component))throw Error('重建组件未注册 '+component);
  const object={id:element.id,name:element.name,component,parentId:element.parentId??undefined,pivot,scalable:true,
    ...(size?{size}:{}),from,to:Math.min(frameCount,to)};
  const observations=element.tracking?.observations??[];
  if(observations.length>1)object.keys=observations.map(row=>({f:row.frame,
    x:row.bbox.x+row.bbox.width/2-pivot[0],y:row.bbox.y+row.bbox.height/2-pivot[1],
    scaleX:box?row.bbox.width/box.width*100:100,scaleY:box?row.bbox.height/box.height*100:100,
    opacity:row.visible===false?0:100,ease:'linear'}));
  if(element.kind==='text')object.content={text:String(element.text??''),color:element.color??'#FFFFFF'};
  else if(element.kind==='shape')object.props={...(element.props??{}),...(element.color?{tint:element.color}:{})};
  else if(asset)object.content={asset:{kind:element.kind==='video'?'video':'image',default:asset,options:[{name:element.name,path:asset}]}};
  return object;
}

export function writeDecompositionChecks(root,checks) {
  if(!checks||checks.task!=='video-decomposition-checks')throw Error('无效的拆解验证清单');
  const project=readJson(path.join(root,'vidbricks-project.json'));
  const composition=project.compositions?.[0]?.id;
  if(!composition)throw Error('拆解验证缺少合成');
  const actions=checks.elements.filter(row=>Number.isSafeInteger(row.frame))
    .map(row=>({composition,id:row.id,op:'move',value:row.edit?.delta??[1,0],frame:row.frame}));
  const actionFile=path.join(root,'vidbricks-checks.json');
  if(actions.length)fs.writeFileSync(actionFile,JSON.stringify(actions,null,2)+'\n');
  else if(fs.existsSync(actionFile))fs.rmSync(actionFile);
  fs.writeFileSync(path.join(root,'vidbricks-decomposition-checks.json'),JSON.stringify({...checks,composition},null,2)+'\n');
}

export function readDecompositionChecks(root) {
  const file=path.join(root,'vidbricks-decomposition-checks.json');
  if(!fs.existsSync(file))return null;
  const checks=readJson(file);
  if(checks?.task!=='video-decomposition-checks'||checks.schemaVersion!==1)throw Error('不支持的拆解验证清单版本');
  return checks;
}

export async function rebuildDecomposition({root,recognition,mode='hybrid',keepSourceVideo=false}={}) {
  oneOf(mode,decompositionModes,'拆解模式');
  const manifest=readDecompositionManifest(root);
  if(!manifest)throw Error('缺少拆解清单');
  const project=readJson(path.join(root,'vidbricks-project.json'));
  const scene=project.compositions?.[0];
  if(!scene)throw Error('工程缺少合成');
  const frameCount=scene.timing?.duration??scene.duration;
  const source=scene.objects.find(row=>row.id==='source-video');
  if(!source)throw Error('工程缺少保真基底');
  // Code-aware reconstruction can hide the baked MP4 under editable layers.
  // Hybrid mode deliberately keeps it visible as the fidelity fallback while
  // the source-backed anchor remains available for inspection and replacement.
  const rebuildLayers=mode!=='exact';
  const preserveSource=rebuildLayers&&keepSourceVideo===true;
  source.hidden=rebuildLayers&&!preserveSource;
  source.role=rebuildLayers&&!preserveSource?'reference':'source';
  const oldIds=new Set((recognition?.elements??[]).map(row=>row.id));
  scene.objects=scene.objects.filter(row=>row.id==='source-video'||!oldIds.has(row.id));
  const knownParents=new Set(scene.objects.map(row=>row.id));
  for(const row of recognition?.elements??[])knownParents.add(row.id);
  const elements=[];
  const issues=[];
  const trackedIds=[];
  if(!(recognition?.elements?.length))issues.push({code:'NO_TRACKED_OBJECTS',message:'本地分析没有检测到跨帧变化对象，保留可导入基底并等待补充识别结果'});
  for(const candidate of recognition?.elements??[]) {
    const element={...candidate};
    if(!rebuildLayers) {
      element.representation='source-backed';
      element.editability='not-editable';
      element.bakedReason='exact 模式保留原视频，不生成独立重建图层';
      const {assetBase,...portable}=element;
      if(portable.asset&&(path.isAbsolute(portable.asset)||/^[A-Za-z]:[\\/]/.test(portable.asset)))delete portable.asset;
      elements.push(portable);
      continue;
    }
    try {
      if(element.parentId==='source-video')throw Error('重建元素不能挂在保真基底下');
      if(element.parentId&&!knownParents.has(element.parentId))throw Error('找不到重建元素父级 '+element.parentId);
      const asset=await materializeReconstructionAsset(root,manifest,element);
      element.asset=asset??element.asset;
      const object=reconstructedObject(element,asset,frameCount);
      if(element.representation!=='structural-only'&&(object.content||object.props||element.kind==='shape')) {
        scene.objects.push(object);
        if(element.tracking?.observations?.length>1)trackedIds.push(element.id);
        element.representation='reconstructed';
      } else {
        element.representation='structural-only';
        element.editability='unverified';
        element.bakedReason='识别到了对象边界，但没有可重建的独立素材或文字参数';
        issues.push({code:'RECONSTRUCTION_MISSING_ASSET',elementId:element.id,message:element.bakedReason});
      }
    } catch(error) {
      element.representation='structural-only';
      element.editability='unverified';
      element.bakedReason=error.message;
      issues.push({code:'RECONSTRUCTION_FAILED',elementId:element.id,message:error.message});
    }
    const {assetBase,...portable}=element;
    if(portable.asset&&(path.isAbsolute(portable.asset)||/^[A-Za-z]:[\\/]/.test(portable.asset)))delete portable.asset;
    elements.push(portable);
  }
  scene.trackIds=[...new Set(trackedIds.filter(id=>scene.objects.some(row=>row.id===id)))];
  for(const row of elements)classifyDecompositionElement(row);
  project.componentVersions={...(project.componentVersions??{}),Artwork:1,Video:1,Title:1,Shape:1};
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(project,null,2)+'\n');
  const persistedRecognition={...recognition,elements:elements.map(row=>({...row}))};
  const next={...manifest,status:issues.length?'partial':'draft',elements:[manifest.elements.find(row=>row.id==='source-video'),...elements],
    recognition:persistedRecognition,reconstruction:{status:issues.length?'partial':'draft',mode,anchorVisibility:preserveSource?'visible':rebuildLayers?'hidden':'visible',elementIds:elements.map(row=>row.id)},
    editability:{status:'unverified',verifiedIds:[],pendingIds:elements.map(row=>row.id)},
    issues:[...manifest.issues.filter(row=>!['DECOMPOSITION_PENDING','RECONSTRUCTION_MISSING_ASSET','RECONSTRUCTION_FAILED'].includes(row.code)),...issues]};
  writeDecompositionManifest(root,next);
  return {project,manifest:next,delivery:decompositionDelivery(next)};
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function mutateElement(root,id,edit) {
  const file=path.join(root,'vidbricks-project.json');
  const project=readJson(file),row=project.compositions?.[0]?.objects?.find(item=>item.id===id);
  if(!row)throw Error('找不到重建图层 '+id);
  if(edit==='hide')row.hidden=true;
  else {
    const pivot=Array.isArray(row.pivot)?row.pivot:[0,0];
    row.pivot=[pivot[0]+1,pivot[1]];
  }
  fs.writeFileSync(file,JSON.stringify(project,null,2)+'\n');
}

async function renderDecompositionFrame(directory,frame) {
  const {prepare,still}=await import('../runtime/host.mjs');
  const snapshot=await prepare({directory,mode:'check'});
  return still({...snapshot,transport:'memory-pipe'},frame);
}

async function temporaryProject(root,mutate,run) {
  const directory=privateTempDirectory('vidbricks-decomposition-check-');
  try {
    fs.cpSync(root,directory,{recursive:true});
    for(const item of mutate?(Array.isArray(mutate)?mutate:[mutate]):[])mutateElement(directory,item.id,item.edit);
    return await run(directory);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
}

function verificationFrames(element,scene,{frame,frames}={}) {
  const duration=Math.max(1,scene.timing?.duration??scene.duration??1);
  const [from,to]=element.sourceFrameRange??[0,duration];
  const end=Math.min(duration,Math.max(from+1,to));
  let candidates;
  if(Array.isArray(frames)&&frames.length)candidates=frames;
  else if(Number.isSafeInteger(frame))candidates=[frame];
  else if(element.tracking?.observations?.length) {
    const tracked=element.tracking.observations.map(row=>row.frame);
    const limit=12;
    candidates=tracked.length<=limit?tracked:Array.from({length:limit},(_,index)=>tracked[Math.round(index*(tracked.length-1)/(limit-1))]);
  }
  else {
    const last=end-1;
    candidates=[from,from+Math.floor((last-from)/2),last];
  }
  const visible=new Map((element.tracking?.observations??[]).map(row=>[row.frame,row.visible!==false]));
  return [...new Set(candidates.filter(Number.isSafeInteger).map(value=>Math.min(end-1,Math.max(from,value))))]
    .filter(value=>visible.get(value)!==false);
}

export async function verifyDecompositionElements({root,render=renderDecompositionFrame,frame,frames}={}) {
  const manifest=readDecompositionManifest(root);
  if(!manifest)throw Error('缺少拆解清单');
  const project=readJson(path.join(root,'vidbricks-project.json'));
  const scene=project.compositions?.[0];
  const candidates=manifest.elements.filter(row=>row.id!=='source-video'&&row.representation==='reconstructed');
  const checks=[];
  for(const element of candidates) {
    const verifyFrames=verificationFrames(element,scene,{frame,frames});
    const frameChecks=[];
    for(const at of verifyFrames) {
      const before=await temporaryProject(root,null,directory=>render(directory,at));
      const edited=await temporaryProject(root,{id:element.id,edit:'move'},directory=>render(directory,at));
      const hiddenBefore=await temporaryProject(root,{id:element.id,edit:'hide'},directory=>render(directory,at));
      const hiddenEdited=await temporaryProject(root,[{id:element.id,edit:'move'},{id:element.id,edit:'hide'}],directory=>render(directory,at));
      const beforeDigest=sha256(before),editedDigest=sha256(edited),backgroundBeforeDigest=sha256(hiddenBefore),backgroundEditedDigest=sha256(hiddenEdited);
      const changed=beforeDigest!==editedDigest,unchanged=backgroundBeforeDigest===backgroundEditedDigest;
      const status=changed&&unchanged?'verified':changed?'partial':'unverified';
      frameChecks.push({frame:at,edit:{kind:'move',delta:[1,0]},beforeDigest,editedDigest,
        backgroundBeforeDigest,backgroundEditedDigest,changed,unchanged,status});
    }
    const first=frameChecks[0];
    const verified=frameChecks.length>0&&frameChecks.every(row=>row.status==='verified');
    const status=verified?'verified':frameChecks.some(row=>row.status==='verified'||row.status==='partial')?'partial':'unverified';
    checks.push({id:element.id,frame:first?.frame??null,frames:frameChecks,verifiedFrames:frameChecks.filter(row=>row.status==='verified').map(row=>row.frame),
      failedFrames:frameChecks.filter(row=>row.status!=='verified').map(row=>row.frame),trackingStatus:element.tracking?.status??null,
      edit:first?.edit??{kind:'move',delta:[1,0]},beforeDigest:first?.beforeDigest??null,editedDigest:first?.editedDigest??null,
      backgroundBeforeDigest:first?.backgroundBeforeDigest??null,backgroundEditedDigest:first?.backgroundEditedDigest??null,
      changed:frameChecks.length>0&&frameChecks.every(row=>row.changed),unchanged:frameChecks.length>0&&frameChecks.every(row=>row.unchanged),status});
  }
  const verifiedIds=checks.filter(row=>row.status==='verified').map(row=>row.id);
  const pendingIds=[...new Set([
    ...checks.filter(row=>row.status!=='verified').map(row=>row.id),
    ...manifest.elements.filter(row=>row.id!=='source-video'&&row.representation!=='reconstructed').map(row=>row.id)
  ])];
  const next={...manifest,elements:manifest.elements.map(element=>{
    const check=checks.find(row=>row.id===element.id);
    return check?{...element,editability:check.status,evidence:[...(element.evidence??[]),{kind:'edit-response',...check}]}:element;
  }),editability:{status:pendingIds.length?'partial':'verified',verifiedIds,pendingIds},
    status:pendingIds.length?'partial':'verified',issues:manifest.issues.filter(row=>row.code!=='DECOMPOSITION_PENDING')};
  const result={schemaVersion:1,task:'video-decomposition-checks',sourceDigest:manifest.source.digest,
    status:pendingIds.length?'partial':'verified',elements:checks};
  writeDecompositionManifest(root,next);writeDecompositionChecks(root,result);
  return {manifest:next,checks:result,delivery:decompositionDelivery(next)};
}

export function writeDecompositionManifest(root,manifest) {
  if(!manifest||manifest.task!=='video-decomposition')throw Error('无效的拆解清单');
  fs.writeFileSync(path.join(root,'vidbricks-decomposition.json'),JSON.stringify(manifest,null,2)+'\n');
}

export function readDecompositionManifest(root) {
  const file=path.join(root,'vidbricks-decomposition.json');
  if(!fs.existsSync(file))return null;
  const manifest=readJson(file);
  if(manifest?.task!=='video-decomposition'||manifest.schemaVersion!==1)throw Error('不支持的拆解清单版本');
  return manifest;
}

export function checkDecompositionProject(root,{edits=true}={}) {
  const manifest=readDecompositionManifest(root);
  if(!manifest)throw Error('缺少拆解清单');
  const project=readJson(path.join(root,'vidbricks-project.json'));
  const scene=project.compositions?.[0];
  if(!scene)throw Error('工程缺少合成');
  const source=scene.objects?.find(row=>row.id==='source-video');
  if(!source)throw Error('工程缺少保真基底');
  if(source.content?.asset?.default!==manifest.source.path)throw Error('工程保真基底未绑定拆解源素材');
  const sourceFile=path.join(root,manifest.publicDir??'public',manifest.source.path);
  if(!fs.lstatSync(sourceFile,{throwIfNoEntry:false})?.isFile())throw Error('工程缺少已导入源视频 '+manifest.source.path);
  const sourceDigest=digest(sourceFile);
  if(manifest.source.digest&&sourceDigest!==manifest.source.digest)throw Error('工程源视频摘要与拆解清单不一致');
  const sceneIds=new Set(scene.objects.map(row=>row.id));
  const manifestIds=new Set();
  for(const element of manifest.elements??[]) {
    if(!element?.id||manifestIds.has(element.id))throw Error('拆解清单含重复元素 ID '+element?.id);
    manifestIds.add(element.id);
    if(element.id==='source-video')continue;
    if(element.representation==='reconstructed'&&!sceneIds.has(element.id))throw Error('重建元素未写入工程 '+element.id);
  }
  const receipt=readDecompositionChecks(root);
  if(receipt?.sourceDigest&&manifest.source.digest&&receipt.sourceDigest!==manifest.source.digest)
    throw Error('拆解验证回执与工程源版本不一致');
  const report=checkPositionProject(root,{requireLayers:true,edits,acceptance:edits});
  const desktop=checkDesktopProject(root);
  return {root,project,manifest,receipt,sourceDigest,report,desktop,delivery:decompositionDelivery(manifest)};
}

export function reopenDecompositionProject(root,options={}) {
  const beforeProject=fs.readFileSync(path.join(root,'vidbricks-project.json'));
  const beforeManifest=fs.readFileSync(path.join(root,'vidbricks-decomposition.json'));
  const checked=checkDecompositionProject(root,options);
  const reopenedProject=readJson(path.join(root,'vidbricks-project.json'));
  const reopenedManifest=readDecompositionManifest(root);
  return {...checked,project:reopenedProject,manifest:reopenedManifest,
    stable:JSON.stringify(JSON.parse(beforeProject))===JSON.stringify(reopenedProject)&&
      JSON.stringify(JSON.parse(beforeManifest))===JSON.stringify(reopenedManifest)};
}

function digest(file) {
  const hash=createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

export function probeDecompositionSource(file,{probe='ffprobe'}={}) {
  const result=execFileSync(probe,['-v','error','-show_streams','-show_format','-of','json',file],{encoding:'utf8'});
  const data=JSON.parse(result),video=data.streams?.find(stream=>stream.codec_type==='video');
  if(!video)throw Error('源素材缺少视频流');
  const fpsText=video.avg_frame_rate&&video.avg_frame_rate!=='0/0'?video.avg_frame_rate:video.r_frame_rate;
  const [num,den]=String(fpsText).split('/').map(Number);
  const fps=Number.isFinite(num)&&Number.isFinite(den)&&den?num/den:0;
  const duration=Number(video.duration??data.format?.duration);
  if(!Number.isFinite(fps)||!Number.isFinite(duration))throw Error('无法读取源素材帧率或时长');
  return {width:Number(video.width),height:Number(video.height),fps,duration};
}

export async function prepareDecomposition({root,source,release,npm,mode='hybrid',layerLevel='L3',sourceMode='auto',codeSource,probe='ffprobe',metadata,analysis,analysisBase,localAnalysis=false,rebuild=false,verify=false}={}) {
  if(typeof source!=='string'||!source)throw Error('拆解需要源视频');
  if(!path.isAbsolute(source))source=path.resolve(source);
  if(!fs.lstatSync(source,{throwIfNoEntry:false})?.isFile())throw Error('找不到源视频 '+source);
  if(typeof root!=='string'||!root||fs.existsSync(root))throw Error('请选择尚不存在的工程目录');
  const codeSourcePath=typeof codeSource==='string'&&codeSource.trim()?path.resolve(codeSource):undefined;
  const codeSourceExists=codeSourcePath?fs.existsSync(codeSourcePath):false;
  const sourcePlan=decompositionSourcePlan({sourceMode,codeSource:codeSourcePath,codeSourceAvailable:codeSourceExists});
  const info=metadata??probeDecompositionSource(source,{probe});
  const frameCount=Math.max(1,Math.round(info.duration*info.fps));
  await createProject(root,{release,npm});
  try {
    const manifest=readJson(path.join(root,'vidbricks-project.json'));
    const item=await importMedia(root,manifest,path.basename(source),fs.createReadStream(source));
    const project=readJson(path.join(root,'vidbricks-project.json'));
    const scene=project.compositions[0];
    scene.id='DecomposedVideo';
    scene.width=info.width;scene.height=info.height;scene.fps=info.fps;
    scene.timing={duration:frameCount,events:[]};
    scene.objects=[{
      id:'source-video',name:'原视频来源（保真基底）',component:'Video',pivot:[info.width/2,info.height/2],
      scalable:true,size:[info.width,info.height],from:0,to:frameCount,
      content:{asset:{kind:'video',default:item.path,options:[{name:path.basename(item.path),path:item.path}]}}
    }];
    project.componentVersions={...(project.componentVersions??{}),Video:1};
    fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(project,null,2)+'\n');
    const decompositionIssues=[{code:'DECOMPOSITION_PENDING',message:'尚未执行对象识别和独立编辑验证'}];
    if(sourceMode==='code-aware'&&sourcePlan.mode==='pixel-only')
      decompositionIssues.push({code:'CODE_SOURCE_UNAVAILABLE',message:'未找到可用代码源，已回退到视频画面分析，不声明代码级可编辑性'});
    const decomposition=createDecompositionManifest({
      source:item.path,sourceDigest:digest(source),...info,duration:info.duration,mode,layerLevel,sourceMode:sourcePlan.mode,codeSource:sourcePlan.codeSource,
      status:'pending',elements:[{
        id:'source-video',name:'原视频来源（保真基底）',component:'Video',representation:'source-backed',
        editability:'not-editable',sourceFrameRange:[0,frameCount],confidence:1,
        bakedReason:'输入是已经合成的视频，等待拆解 Agent 提供可分离元素'
      }],
      issues:decompositionIssues
    });
    // Read generated scene code before falling back to pixel analysis. The
    // parser is literal-only, so a broken or dynamic source is reported as a
    // warning and never executed as part of import.
    let codeReconstruction;
    let codeSnapshot;
    if(sourcePlan.mode!=='pixel-only'&&codeSourcePath&&codeSourceExists) {
      codeReconstruction=reconstructCodeSource({source:codeSourcePath,frameCount,width:info.width,height:info.height});
      codeSnapshot=snapshotCodeSource(root,codeSourcePath);
      decomposition.source.code={...sourcePlan,
        reconstruction:{provider:codeSourceReconstructionProvider,status:codeReconstruction.status,
          sourceDigest:codeReconstruction.sourceDigest??null,files:codeReconstruction.files,
          elements:codeReconstruction.elements.length,editableCandidates:codeReconstruction.elements.filter(row=>row.representation==='reconstructed').length,
          warnings:codeReconstruction.warnings},
        ...(codeSnapshot?{snapshot:codeSnapshot}:{} )};
      writeDecompositionManifest(root,decomposition);
    }
    writeDecompositionManifest(root,decomposition);
    let result={root,project:project.compositions[0],decomposition,delivery:decompositionDelivery(decomposition)};
    if(localAnalysis&&analysis)throw Error('--local-analyze 不能与 --analysis 同时使用');
    if(localAnalysis)analysis=analyzeVideoObjects(source,{sourceDigest:decomposition.source.digest,ffprobe:probe});
    let recognition;
    if(codeReconstruction?.elements?.length) {
      const codeAnalysis={provider:codeSourceReconstructionProvider,sourceDigest:decomposition.source.digest,
        elements:codeReconstruction.elements,frames:[]};
      recognition=recognizeDecompositionObjects({analysis:codeAnalysis,sourceDigest:decomposition.source.digest,
        frameCount,width:info.width,height:info.height,assetBase:codeReconstruction.sourceRoot});
      // Hybrid mode may add observations from the video analyzer. A source
      // object keeps its code identity while pixel evidence contributes
      // tracking and a measured box when both sides use the same ID.
      if(analysis&&sourcePlan.mode==='hybrid') {
        const pixel=recognizeDecompositionObjects({analysis,sourceDigest:decomposition.source.digest,
          frameCount,width:info.width,height:info.height,assetBase:analysisBase});
        const byId=new Map(pixel.elements.map(row=>[row.id,row]));
        const codeIds=new Set(recognition.elements.map(row=>row.id));
        const merged=recognition.elements.map(row=>{
          const extra=byId.get(row.id);
          return extra?{...row,bbox:extra.bbox??row.bbox,sourceFrameRange:extra.sourceFrameRange??row.sourceFrameRange,
            evidence:extra.evidence??row.evidence,tracking:extra.tracking??row.tracking,confidence:extra.confidence??row.confidence}:row;
        });
        // Keep video-only objects that have no corresponding source layer.
        // They remain candidates until independent edit verification, just
        // like all other reconstructed elements.
        recognition={...recognition,elements:[...merged,...pixel.elements.filter(row=>!codeIds.has(row.id))]};
      }
    } else if(analysis){
      recognition=recognizeDecompositionObjects({analysis,sourceDigest:decomposition.source.digest,
        frameCount,width:info.width,height:info.height,assetBase:analysisBase});
    }
    if(recognition){
      result=await rebuildDecomposition({root,recognition,mode,keepSourceVideo:sourcePlan.keepSourceVideo});
      result.root=root;
      if(verify) {
        const checked=await verifyDecompositionElements({root});
        result={...result,...checked,root};
      }
    } else if(rebuild||verify)throw Error('--rebuild/--verify 需要可解析的代码源、--analysis <识别结果.json> 或 --local-analyze');
    return result;
  } catch(error) {
    fs.rmSync(root,{recursive:true,force:true});
    throw error;
  }
}
