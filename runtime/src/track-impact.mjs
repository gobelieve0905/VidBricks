import {layerGraph,layerFrame,frameSubset} from '../../src/layers.mjs';
import {patch,same} from '../../src/changes.mjs';

function view(scene,values,frame){
  for(const r of scene.regions??[])if(frame>=r.from&&frame<r.to)values=patch(values,r.changes);
  return {graph:layerGraph(scene,values),values};
}

// A copy can inherit new motion without a single change to its own override.
function dependencies(graph,roots){
  const links=new Map(),paths=new Map();
  for(const n of graph.all)for(const key of [n.parentId,n.source,n.anchorId]){
    if(!key||key===n.id)continue;
    if(!links.has(key))links.set(key,[]);
    links.get(key).push(n.id);
  }
  for(const id of roots)paths.set(id,[id]);
  for(const [key,path] of paths)for(const id of links.get(key)??[])
    if(!paths.has(id))paths.set(id,[...path,id]);
  return paths;
}

function changes(a,b){
  const fields=[];
  if(a.visible!==b.visible)fields.push('visibility');
  if(!a.visible&&!b.visible)return fields;
  if(!same(a.tr.pivot,b.tr.pivot))fields.push('position');
  if((a.tr.angle??0)!==(b.tr.angle??0))fields.push('animation');
  if(a.tr.scale!==b.tr.scale||a.tr.scaleX!==b.tr.scaleX||a.tr.scaleY!==b.tr.scaleY||!same(a.size,b.size))fields.push('scale');
  if(a.alpha!==b.alpha)fields.push('style');
  if(a.time!==b.time&&(a.audio||a.effects?.length||a.animation||a.content?.video))fields.push('timing');
  return fields;
}

export function trackImpact(scene,next,values,updated,roots){
  const cuts=[...new Set([0,scene.timing.duration,...[...scene.regions??[],...next.regions??[]].flatMap(r=>[r.from,r.to])])].sort((a,b)=>a-b);
  const affected=new Set(roots),entries=[],last=new Map();
  let budget=400000;
  for(let i=1;i<cuts.length;i++){
    const from=cuts[i-1],to=cuts[i];
    const a=view(scene,values,from),b=view(next,updated,from);
    const paths=dependencies(a.graph,roots);
    for(const [id,path] of dependencies(b.graph,roots))if(!paths.has(id))paths.set(id,path);
    const watch=[];
    for(const [id,via] of paths){
      const n=a.graph.nodes.get(id);
      if(!n||!b.graph.nodes.has(id))throw Error(id+' 关联轨道缺失，已保留原稿');
      const owners=[n,...a.graph.ancestors(n)];
      if(via.length>1||owners.some(r=>r.disabled||r.protect?.length))watch.push({id,via,owners});
    }
    if(!watch.length)continue;
    const ids=watch.map(n=>n.id);
    a.graph=frameSubset(a.graph,ids);
    b.graph=frameSubset(b.graph,ids);
    budget-=(to-from)*Math.max(a.graph.all.length,b.graph.all.length);
    if(budget<0)throw Error('关联轨道超出逐帧检查范围，已保留原稿，请缩短片段');
    for(let f=from;f<to;f++){
      const left=layerFrame(a.graph,a.values,f).nodes,right=layerFrame(b.graph,b.values,f).nodes;
      for(const {id,via,owners} of watch){
        const fields=changes(left.get(id),right.get(id));
        if(!fields.length)continue;
        affected.add(id);
        const locked=owners.filter(n=>n.locked||n.protect?.some(k=>k==='animation'||fields.includes(k)||
          fields.includes('visibility')&&['timing','structure','style'].includes(k)));
        if(locked.length)throw Object.assign(Error('已保留原稿。'+via.join(' → ')+' 第 '+f+' 帧 '+fields.join('、')+
          ' 已锁定或受保护 '+locked.map(n=>n.id).join('、')),{scopeConflict:true,affected:[...affected],via,frame:f,fields});
        if(via.length===1)continue;
        const prior=last.get(id);
        if(prior?.to===f&&same(prior.fields,fields)&&same(prior.via,via)){prior.to++;continue;}
        const entry={id,kind:'linked',path:['appearance'],fields,via,from:f,to:f+1};
        entries.push(entry);
        last.set(id,entry);
      }
    }
  }
  return {affected:[...affected],entries};
}
