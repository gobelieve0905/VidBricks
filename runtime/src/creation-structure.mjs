import {layerGraph,layerData,editLayers} from '../../src/layers.mjs';
import {participants} from './track-events.mjs';
import {same} from '../../src/changes.mjs';

const fail=msg=>{throw Object.assign(Error('已保留原稿。'+msg),{scopeConflict:true});};
const verbs=[['copy',/复制|\bcopy\b/i],['split',/拆分|\bsplit\b/i],['merge',/合并|\bmerge\b/i],
  ['move',/移入|移出|编组|重组|分组|移到.*组|\bregroup\b/i],['delete',/删除|移除|删掉|\bdelete\b/i],['add',/新增|添加|增加|\badd\b/i]];
export function structureScope(text,targets,words,scene){
  const action=verbs.find(([,re])=>re.test(text))?.[0];
  if(!action||!targets.length&&!/对象|图层|组|\b(layer|object)\b/i.test(text)&&!words.size)return;
  if(action==='add'&&/效果|特效|关键帧|运动|音效|动画/.test(text)&&!/(对象|图层)/.test(text))return;
  const fresh=[...words].filter(k=>/^[a-z]/i.test(k)&&!scene.objects.some(n=>n.id===k)&&
    !/^(add|copy|delete|layer|object|group|into|to|split|merge|regroup|and|as)$/i.test(k));
  if(!targets.length&&!/对象|图层|组|\b(layer|object)\b/i.test(text)&&!fresh.length)return;
  if(action!=='add'&&!targets.length)fail('请写出要调整的图层 ID');
  const parent=action==='move'?targets.find(n=>n.group&&text.indexOf(n.id)>text.search(verbs[3][1])):undefined;
  const ids=action==='add'?[]:targets.filter(n=>n!==parent).map(n=>n.id);
  if(action==='delete'&&ids.length>1&&targets.some(n=>text.indexOf(n.id)>=0&&text.indexOf(n.id)<text.search(/删除|移除|删掉|\bdelete\b/i)))
    fail('删除目标不明确，请单独写出要删除的图层 ID');
  if(action==='move'&&(!ids.length||!parent&&!fresh.length&&!/移出/.test(text)))fail('请指定要移动的图层和目标组 ID');
  return {kind:'structure',action,ids,fresh,parent:parent?.id};
}

function owner(path,id){
  if(path[0]==='layers'&&path[1]===id&&path[2]==='edits')return 3;
  return ['content','positions','scales','scalesX','scalesY'].includes(path[0])?1:-1;
}
// Only explicit source IDs from the brief can confer ownership of edits.
function inherit(scene,values,scope,old,additions){
  const {action,ids}=scope;
  if(!['copy','split','merge'].includes(action))return;
  if(action==='merge'?ids.length<2||additions.length!==1:ids.length!==1||action==='split'&&additions.length<2)
    fail('请指定复制、拆分或合并的全部来源和新 ID');
  const data=layerData(scene,values),state=scene.trackState;
  const overrides=ids.map(key=>({
    edit:data.edits[key],positions:values.positions?.[key],scales:values.scales?.[key],scalesX:values.scalesX?.[key],scalesY:values.scalesY?.[key],content:values.content?.[key],
    detached:state?.detached?.includes(key),mask:state?.masks?.[key],
    regions:(scene.regions??[]).map(r=>r.changes.filter(c=>c.path[owner(c.path,scene.id)]===key)
      .map(c=>({...c,path:c.path.with(owner(c.path,scene.id),null)})))
  }));
  const first=overrides[0];
  if(overrides.some(o=>!same(first,o)))fail(ids.join('、')+' 精修或烘焙区间不同，请先统一覆盖或保留独立对象');
  for(const n of additions){
    const key=n.id;
    if(ids.some(k=>['component','role','family','audio','group'].some(field=>old.get(k)[field]!==n[field])))
      fail(key+' 来源含义不符，无法迁移精修');
    const source=old.get(ids[0]);
    if(first.content?.asset&&!n.content?.asset?.options?.some(o=>o.path===first.content.asset))
      fail(key+' 缺少原精修素材 '+first.content.asset);
    if(first.detached||first.mask){
      if(n.from<source.from||n.to>source.to)fail(key+' 超出来源烘焙区间');
      n.keys=structuredClone(source.keys);
      if(first.detached)state.detached.push(key);
      if(first.mask)state.masks[key]=structuredClone(first.mask);
    }
    if(first.edit)data.edits[key]=structuredClone(first.edit);
    for(const field of ['positions','scales','scalesX','scalesY','content'])if(first[field]!==undefined)values[field][key]=structuredClone(first[field]);
    first.regions.forEach((changes,i)=>{
      for(const c of changes)scene.regions[i].changes.push({...c,path:c.path.with(owner(c.path,scene.id),key)});
    });
    (scene.lineage??={})[key]={operation:action,sources:[...ids]};
  }
}
export function editStructure(doc,id,proposal,scope){
  const next=structuredClone(doc),scene=next.manifest.compositions.find(s=>s.id===id);
  const graph=layerGraph(scene,next.values),old=new Map(scene.objects.map(n=>[n.id,n]));
  const otherIds=new Set(next.manifest.compositions.filter(s=>s.id!==id).flatMap(s=>s.objects.map(n=>n.id)));
  const incoming=new Map(proposal.objects.map(n=>[n.id,n])),entries=[];
  if(proposal.id!==id||incoming.size!==proposal.objects.length)fail('合成或候选 ID 无效');
  const {action,ids,fresh}=scope;
  const removed=new Set(['delete','split','merge'].includes(action)?ids:[]);
  const additions=proposal.objects.filter(n=>!old.has(n.id)&&(!fresh.length||fresh.includes(n.id)));
  const adding=['add','copy','split','merge'].includes(action)||action==='move'&&fresh.length;
  if(adding&&(additions.length!==(fresh.length||1)||action==='move'&&(!additions[0].group||additions.length!==1)))
    fail('新增对象不明确，请写出新图层 ID 并仅返回指定对象');
  const parent=scope.parent??(action==='move'&&adding?additions[0].id:undefined);
  const events=new Map();
  for(const event of scene.timing?.events??[])if(event.sources)
    for(const key of participants(event))events.set(key,event);
  const checkEvent=key=>{
    const event=events.get(key);
    if(event)fail(key+' 仍参与 '+event.id+' 第 '+event.base+' 帧，请先调整事件绑定');
  };
  const unlocked=key=>{
    const node=graph.nodes.get(key);
    if(!node||node.disabled||node.removed||[node,...graph.ancestors(node)].some(n=>n.protect?.length))
      fail(key+' 已锁定、受保护或缺失，不能更改结构');
  };
  const report=(n,path,before,value)=>entries.push({kind:'direct',id:n.id,path:[path],from:n.from??0,to:n.to??graph.duration,before,value});
  for(const key of ids){
    unlocked(key);
    const n=old.get(key),row=incoming.get(key);
    if(!n)fail(key+' 是手工实例，请先在图层面板调整结构');
    for(const child of graph.all)if(!removed.has(child.id)&&child.id!==key&&
      (graph.ancestors(child).some(a=>a.id===key)||child.anchorId===key||child.source===key||n.link&&n.link===child.link)){
      if(removed.has(key))fail(key+' 仍被 '+child.id+' 引用，请先调整关联');
      if(action==='move'){unlocked(child.id);checkEvent(child.id);}
    }
    if(removed.has(key)||action==='move')checkEvent(key);
    if(removed.has(key)){
      if(row)fail(key+' 仍在候选中，请明确删除对象');
      report(n,'delete',n.name??key,undefined);
    }
    if(action==='move'){
      if(scope.parent)unlocked(parent);
      if(!row||row.parentId!==parent||row.component!==n.component||row.name!==n.name)fail(key+' 目标组或身份不符');
      if(graph.nodes.get(key).parentId===parent)continue;
      report(n,'parentId',graph.nodes.get(key).parentId,parent);
      if(parent)n.parentId=parent;else delete n.parentId;
      if(layerData(scene,next.values).edits[key]?.parentId!==undefined)
        next.values=editLayers(scene,next.values,{[key]:{parentId:parent??null}});
    }
  }
  if(adding)for(const row of additions){
    if(graph.nodes.has(row.id)||otherIds.has(row.id)||Object.hasOwn(Object.prototype,row.id)||
      ['positions','content','scales','scalesX','scalesY'].some(field=>Object.hasOwn(next.values[field]??{},row.id)))fail(row.id+' 与已有实例冲突');
    if(row.parentId&&!additions.some(n=>n.id===row.parentId))unlocked(row.parentId);
    delete scene.lineage?.[row.id];
    scene.objects.push(structuredClone(row));
    if(next.manifest.componentVersions)next.manifest.componentVersions[row.component]??=1;
    report(row,'add',undefined,row.name??row.id);
  }
  inherit(scene,next.values,scope,old,scene.objects.slice(old.size));
  if(removed.size){
    scene.objects=scene.objects.filter(n=>!removed.has(n.id));
    if(scene.trackIds)scene.trackIds=scene.trackIds.filter(k=>!removed.has(k));
    const state=scene.trackState;
    if(state?.detached)state.detached=state.detached.filter(k=>!removed.has(k));
    if(state?.origin)state.origin.clips=state.origin.clips.filter(n=>!removed.has(n.id));
    for(const key of removed){
      delete state?.masks?.[key];
      delete layerData(scene,next.values).edits[key];
      if(!otherIds.has(key))
        for(const field of ['positions','content','scales','scalesX','scalesY'])delete next.values[field]?.[key];
    }
    if(scene.regions)scene.regions=scene.regions.map(r=>({...r,changes:r.changes.filter(c=>!removed.has(c.path[owner(c.path,id)]))})).filter(r=>r.changes.length);
  }
  if(!entries.length)fail('没有符合要求的结构变化');
  layerGraph(scene,next.values);
  return {next,impact:{scope,entries,shared:[]}};
}
