import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createProject} from './scaffold.mjs';
import {importMedia} from '../runtime/media-library.mjs';
import {readJson} from './files.mjs';

export const decompositionModes=Object.freeze(['exact','reconstruct','hybrid']);
export const decompositionLayerLevels=Object.freeze(['L0','L1','L2','L3']);
export const decompositionStatuses=Object.freeze(['pending','analyzing','draft','partial','verified','blocked']);
export const representationKinds=Object.freeze(['source-backed','reconstructed','structural-only']);
export const editabilityStatuses=Object.freeze(['verified','partial','unverified','not-editable']);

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

export function createDecompositionManifest({source,sourceDigest,width,height,fps,duration,mode='hybrid',layerLevel='L3',status='pending',elements=[],issues=[]}={}) {
  oneOf(mode,decompositionModes,'拆解模式');
  oneOf(layerLevel,decompositionLayerLevels,'拆解层级');
  oneOf(status,decompositionStatuses,'拆解状态');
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
    source:{path:source,digest:sourceDigest??null,width,height,fps,duration},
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
    counts:{elements:elements.length,editable,pending},
    status:manifest.status
  };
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

export async function prepareDecomposition({root,source,release,npm,mode='hybrid',layerLevel='L3',probe='ffprobe',metadata}={}) {
  if(typeof source!=='string'||!source)throw Error('拆解需要源视频');
  if(!path.isAbsolute(source))source=path.resolve(source);
  if(!fs.lstatSync(source,{throwIfNoEntry:false})?.isFile())throw Error('找不到源视频 '+source);
  if(typeof root!=='string'||!root||fs.existsSync(root))throw Error('请选择尚不存在的工程目录');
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
    const decomposition=createDecompositionManifest({
      source:item.path,sourceDigest:digest(source),...info,duration:info.duration,mode,layerLevel,
      status:'pending',elements:[{
        id:'source-video',name:'原视频来源（保真基底）',component:'Video',representation:'source-backed',
        editability:'not-editable',sourceFrameRange:[0,frameCount],confidence:1,
        bakedReason:'输入是已经合成的视频，等待拆解 Agent 提供可分离元素'
      }],
      issues:[{code:'DECOMPOSITION_PENDING',message:'尚未执行对象识别和独立编辑验证'}]
    });
    writeDecompositionManifest(root,decomposition);
    return {root,project:project.compositions[0],decomposition,delivery:decompositionDelivery(decomposition)};
  } catch(error) {
    fs.rmSync(root,{recursive:true,force:true});
    throw error;
  }
}
