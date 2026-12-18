export {analyzeAssets} from './asset-analysis.mjs';
import {listMedia} from './media-library.mjs';
import {layerGraph} from '../src/layers.mjs';

export function assistantContext(directory,body,scene,scope,objects){
  const {doc,references=[],conversation=[]}=body;
  if(!Array.isArray(references)||references.length>40||!Array.isArray(conversation))throw Error('引用或对话无效');
  const media=new Map();
  if(references.some(r=>r.type==='asset')){
    for(const file of listMedia(directory,doc.manifest))media.set(file.path,file);
  }
  const refs=references.map(r=>{
    if(typeof r.token!=='string'||!body.prompt.includes(r.token))throw Error('请重新选择引用');
    const {token,type}=r;
    if(type==='layer'&&scope.ids.includes(r.id))return {token,type,id:r.id};
    if(type==='component'){
      const ids=objects.filter(o=>(/^vb-(part|free|slot)-/.test(o.family)?o.family:o.component)===r.id&&scope.ids.includes(o.id)).map(o=>o.id);
      if(ids.length)return {token,type,component:r.id,ids};
    }
    if(type==='shot'&&scope.from===r.from&&scope.to===r.to)return {token,type,from:r.from,to:r.to};
    if(type==='asset'&&media.has(r.path))return {token,type,...media.get(r.path)};
    throw Error('引用已失效或超出了作用范围 '+token);
  });
  const assets=refs.filter(r=>r.type==='asset');
  const graph=assets.length?layerGraph(scene,doc.values):null;
  for(const obj of objects){
    if(!obj.assets||!assets.length)continue;
    const kind=graph.nodes.get(obj.id).content.asset.kind;
    for(const file of assets)if(file.kind===kind&&!obj.assets.includes(file.path))obj.assets.push(file.path);
  }
  // Register only a referenced file actually used in a compatible asset slot.
  function withMedia(operations){
    if(!assets.length||!Array.isArray(operations))return doc;
    const additions=new Map();
    for(const op of operations){
      if(op.op!=='asset'||!scope.ids.includes(op.id))continue;
      const row=graph.nodes.get(op.id);
      const file=assets.find(a=>a.path===op.value&&a.kind===row?.content?.asset?.kind);
      if(!file||row.content.asset.options.some(o=>o.path===op.value))continue;
      const list=additions.get(row.source)??[];
      if(!list.some(o=>o.path===file.path))list.push({name:file.name,path:file.path});
      additions.set(row.source,list);
    }
    if(!additions.size)return doc;
    const objects=scene.objects.map(n=>{
      const files=additions.get(n.id);
      if(!files)return n;
      const asset=n.content.asset;
      return {...n,content:{...n.content,asset:{...asset,options:[...asset.options,...files]}}};
    });
    return {...doc,manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(s=>s.id===scene.id?{...scene,objects}:s)}};
  }
  const turns=conversation.slice(-8).map(t=>({prompt:String(t.prompt).slice(0,2000),
    result:String(t.result).slice(0,1800),status:t.status==='accepted'?'accepted':'preview'}));
  return {references:refs,conversation:turns,withMedia};
}

export {extractEffect} from './src/extract-effect.mjs';
