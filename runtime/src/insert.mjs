import {layerGraph} from '../../src/layers.mjs';
import {selectScene} from './scene.mjs';

export const freshId=(prefix='layer')=>prefix+'-'+crypto.randomUUID().slice(0,12);
export const lengthOf=scene=>scene.duration??scene.timing.duration;
export function shotAt(scene,values,frame) {
  const shot=scene.shots?.find(s=>s.from<=frame&&frame<s.to);
  if(shot)return shot;
  const graph=layerGraph(scene,values);
  const groups=graph.all.filter(n=>n.group&&!n.removed&&!n.parentId&&n.cutIn<=frame&&frame<n.cutOut);
  if (groups.length===1) {
    const n=groups[0];
    return {from:n.cutIn,to:n.cutOut,name:n.name};
  }
  return {from:0,to:lengthOf(scene),name:scene.id};
}

export function layerFor(scene,{kind,file,frame=0,pivot,id=freshId(),name,text,duration,width,height,to}) {
  if(!Number.isSafeInteger(frame)||frame<0||frame>=lengthOf(scene))throw Error('新图层入点不在合成内');
  const w=scene.width,h=scene.height,u=Math.min(w,h);
  const shape=['rectangle','ellipse'].includes(kind);
  const component=shape?'Shape':({text:'Title',image:'Artwork',video:'Video',audio:'Music'})[kind];
  if(!component)throw Error('不支持的图层类型');
  const audio=kind==='audio';
  const end=Math.min(lengthOf(scene),to??lengthOf(scene),
    duration>0?frame+Math.max(1,Math.round(duration*scene.fps)):Infinity);
  const label={text:'文字',rectangle:'矩形',ellipse:'椭圆'}[kind];
  const layer={id,component,name:name??file?.name??label,from:frame,to:end,
    pivot:audio?[0,0]:pivot??[w/2,h/2],...(audio?{audio:true}:{scalable:true})};
  if (end<=frame) throw Error('新图层出点应晚于入点');
  if(kind==='text') {
    layer.content={text:text??'新文字',color:'#ffffff'};
    layer.size=[Math.round(w*.8),Math.max(48,Math.round(u*.15))];
  } else if(shape) {
    layer.props={tint:'#F47D46',radius:kind==='ellipse'?50:5};
    layer.size=kind==='ellipse'?[Math.round(u*.32),Math.round(u*.32)]:[Math.round(w*.46),Math.round(u*.18)];
  } else {
    if (!file||file.kind!==kind) throw Error('请先把素材导入工程');
    layer.content={asset:{kind,default:file.path,options:[{name:file.name,path:file.path}]}};
    if(!audio) {
      const ratio=width>0&&height>0?width/height:1;
      const px=Math.min(w*.6,h*.6*ratio);
      layer.size=[Math.max(1,Math.round(px)),Math.max(1,Math.round(px/ratio))];
    }
    if(audio)layer.props={loop:false,trimBefore:0};
    if(kind==='video') layer.props={volume:100,trimBefore:0};
    if(duration>0)layer.mediaDuration=duration;
  }
  return layer;
}

export function addLayer(doc,composition,options) {
  const {manifest,values}=doc;
  const scene=selectScene(manifest,composition);
  const shot=shotAt(scene,values,options.frame);
  const layer=layerFor(scene,{to:['video','audio'].includes(options.kind)?lengthOf(scene):shot.to,...options});
  const graph=layerGraph(scene,values);
  layer.order=1+Math.max(0,...graph.all.map(o=>o.order));
  const changed={...scene,objects:[...scene.objects,layer]};
  const next={...manifest,componentVersions:{...manifest.componentVersions,[layer.component]:1},
    compositions:manifest.compositions.map(s=>s===scene?changed:s)};
  if(!manifest.componentVersions)delete next.componentVersions;
  return {doc:{manifest:next,values},id:layer.id};
}
