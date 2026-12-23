import {independentEffect} from './effects.mjs';
import {layerGraph,checkAnchorSlot} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
export const builtins=new Set(['Artwork','Video','Music','AgentSfx','Title','Tile','Shape','Disc','Group','Backdrop','Platform']);

// Both package installation and direct project imports must agree on every slot.
export function partBindings(part){
  const rows=part.bindings===undefined?[]:part.bindings;
  if(!Array.isArray(rows)||rows.length>part.layers.length)throw Error('组件外部依赖无效');
  const slots=new Map();
  for(const item of rows){
    if(item?.kind!=='anchor'||item.requiresLink!==true||slots.has(item.slot))throw Error('组件外部依赖无效');
    slots.set(item.slot,item);
  }
  const used=new Set();
  for(const {layer} of part.layers)if(checkAnchorSlot(layer)){
    if(slots.get(layer.anchorSlot)?.name!==layer.anchorName)throw Error('组件外部依赖与图层不一致');
    used.add(layer.anchorSlot);
  }
  if(used.size!==slots.size)throw Error('组件外部依赖与图层不一致');
  return slots;
}

// Capture only data. The host resolves approved drawing modules separately.
export function capturePart(scene,doc,id,source=false){
  const graph=layerGraph(scene,doc.values),root=graph.nodes.get(id);
  if(!root||root.removed||!root.group||!root.family.startsWith('vb-part-'))throw Error('请选择自定义组件');
  const members=new Set(graph.all.filter(n=>!n.removed&&(n===root||graph.ancestors(n).includes(root))).map(n=>n.id));
  for(const row of graph.all)if(!row.removed&&row.related&&members.has(row.anchorId))members.add(row.id);
  const assets=new Set(),layers=[],bindings=[];
  const bindingFor=new Map();
  const bind=(key,name)=>{
    if(!bindingFor.has(key)){
      const slot='anchor-'+(bindings.length+1);
      bindingFor.set(key,slot);
      bindings.push({slot,kind:'anchor',name,requiresLink:true});
    }
    return bindingFor.get(key);
  };
  for(const n of graph.all){
    if(!members.has(n.id))continue;
    const custom=doc.manifest.components?.some(c=>c.name===n.component);
    if((custom?!source:!builtins.has(n.component))||n.eventId||n.anchor&&!n.anchorId||
      (n!==root&&n.parentId&&!members.has(n.parentId)&&!n.related))
      throw Error('组件依赖工程绘制代码、字体或外部事件，无法独立复用 · '+n.name);
    const layer={};
    if(n.font){layer.font=n.font;assets.add(n.font);}
    const fixed=doc.manifest.resources?.components?.[n.component]?.assets??[];
    if(fixed.some(k=>k!==n.content?.asset?.default))throw Error('请先将固定素材改为组件素材槽 · '+n.name);
    for(const k of ['id','component','group','name','pivot','size','keys','animation','timeMode','sync','audio','opacity',
      'props','crop','typography','hidden','scalable','mediaDuration','related','anchorRole','from','to','in','out','shift','order'])
      if(n[k]!==undefined)layer[k]=n[k];
    if(n!==root)layer.parentId=members.has(n.parentId)?n.parentId:root.id;
    if(n.link)layer.link=(n.batch??'')+'/'+n.link;
    if(n.anchorId&&members.has(n.anchorId))layer.anchor=n.anchorId;
    else if(n.anchorId||n.anchorSlot){
      const target=graph.nodes.get(n.anchorId);
      if(!n.audio||n.anchorId&&(!target||target.removed||target.audio))throw Error('不支持的外部锚点 · '+n.name);
      layer.anchorName=target?.name??n.anchorName;
      layer.anchorSlot=bind(target??'slot:'+n.anchorSlot,layer.anchorName);
      layer.related=false;
      // Freeze the current playhead, not the old owner's editable time offset.
      layer.shift=n.offset-(graph.nodes.get(n.parentId)?.offset??0);
      delete layer.link;
    }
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
  return {version:'1.0.0',layers,root:id,start:root.cutIn-root.offset+(root.shift??0),width:scene.width,height:scene.height,fps:scene.fps,assets:[...assets],
    ...(bindings.length?{bindings}:{})};
}
