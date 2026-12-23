import {independentEffect} from './effects.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
export const builtins=new Set(['Artwork','Video','Music','AgentSfx','Title','Tile','Shape','Disc','Group','Backdrop','Platform']);

// Capture only data. The host resolves approved drawing modules separately.
export function capturePart(scene,doc,id,source=false){
  const graph=layerGraph(scene,doc.values),root=graph.nodes.get(id);
  if(!root||root.removed||!root.group||!root.family.startsWith('vb-part-'))throw Error('请选择自定义组件');
  const members=new Set(graph.all.filter(n=>!n.removed&&(n===root||graph.ancestors(n).includes(root))).map(n=>n.id));
  for(const row of graph.all)if(!row.removed&&row.related&&members.has(row.anchorId))members.add(row.id);
  const assets=new Set(),layers=[];
  for(const n of graph.all){
    if(!members.has(n.id))continue;
    const custom=doc.manifest.components?.some(c=>c.name===n.component);
    if((custom?!source:!builtins.has(n.component))||n.eventId||
      (n.anchor&&!members.has(n.anchorId))||(n!==root&&n.parentId&&!members.has(n.parentId)&&!n.related))
      throw Error('组件依赖工程绘制代码、字体或外部锚点，无法独立复用 · '+n.name);
    const layer={};
    if(n.font){layer.font=n.font;assets.add(n.font);}
    const fixed=doc.manifest.resources?.components?.[n.component]?.assets??[];
    if(fixed.some(k=>k!==n.content?.asset?.default))throw Error('请先将固定素材改为组件素材槽 · '+n.name);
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
    layers.push({layer,effects:n.effects?.map(independentEffect),position:doc.values.positions?.[n.id],scale:doc.values.scales?.[n.id],scaleX:doc.values.scalesX?.[n.id],scaleY:doc.values.scalesY?.[n.id]});
  }
  return {version:'1.0.0',layers,root:id,start:root.cutIn-root.offset+(root.shift??0),width:scene.width,height:scene.height,fps:scene.fps,assets:[...assets]};
}
