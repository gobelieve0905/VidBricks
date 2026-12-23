import {retime} from './keyframes.mjs';
import {sourceToFrame} from '../../../src/animation.mjs';
import {eventFrame} from '../../../src/timing.mjs';
import {nearest} from './snapping.mjs';
import {componentRoot} from '../../../src/layers.mjs';

// A selected child or linked sound inherits a moving owner's offset. Apply the
// delta once, even if the owner and dependent are both in the selection.
export function trackEdit({graph,scene,values,ids,row,edge,key,frame,range,picked}){
  row=componentRoot(graph,row);
  ids=ids.map(id=>componentRoot(graph,graph.nodes.get(id))?.id??id);
  if(key&&!row.keys?.some(item=>item.f===key.f))key=undefined;
  const [from,to]=range;
  const selected=key&&(picked?.has(key.f)?picked:new Set([key.f]));
  const moving=key||edge||!ids.includes(row.id)?[row.id]:ids;
  const roots=graph.roots(moving).filter(n=>!n.disabled&&!n.removed);
  const affected=new Map(roots.map(n=>[n.id,true]));
  function follows(n){
    if(!n)return false;
    if(!affected.has(n.id))affected.set(n.id,
      follows(graph.nodes.get(n.parentId))||follows(graph.nodes.get(n.anchorId)));
    return affected.get(n.id);
  }
  const layers=roots.filter(n=>!follows(graph.nodes.get(n.anchorId)));
  const targets=new Set([frame,from,to]);
  for(const event of scene.timing?.events??[])
    targets.add(eventFrame(values,event,event.legacyKey?values.landings?.[event.legacyKey]:0));
  for(const n of graph.all){
    if(n.removed||n.invisible||n.cutIn>=n.cutOut||(!key&&follows(n)))continue;
    targets.add(n.cutIn);targets.add(n.cutOut);
    for(const k of n.keys??[]){
      const f=sourceToFrame(n,k.f);
      if(!(key&&n===row&&selected.has(k.f))&&f>=n.cutIn&&f<n.cutOut)targets.add(f);
    }
  }
  const visible=[...targets].filter(f=>f>=from&&f<=to);
  const points=[];
  let min=-Infinity,max=Infinity;
  if(key){
    const at=sourceToFrame(row,key.f);
    points.push(at);
    for(const k of row.keys)if(k!==key&&selected.has(k.f))points.push(sourceToFrame(row,k.f));
    min=Math.max(row.cutIn,from)-at;
    max=Math.min(row.cutOut,to)-1-at;
  }else for(const n of layers){
    const parent=graph.nodes.get(n.parentId),owner=n.audio&&graph.nodes.get(n.anchorId);
    const start=Math.max(parent?.cutIn??0,owner?.cutIn??0);
    const end=Math.min(parent?.cutOut??graph.duration,owner?.cutOut??graph.duration);
    if(edge==='start'){
      points.push(n.cutIn);min=start-n.cutIn;max=n.cutOut-n.cutIn-1;
    }else if(edge==='end'){
      points.push(n.cutOut);min=n.cutIn+1-n.cutOut;max=end-n.cutOut;
    }else{
      points.push(n.start,n.end);
      min=Math.max(min,start+1-n.end);
      max=Math.min(max,end-1-n.start);
    }
  }
  const selection=key||edge?[row.id]:moving;
  return (pixels,unit,snap)=>{
    const raw=pixels/unit;
    const match=snap&&nearest(points,visible,raw,7/unit,min,max);
    const delta=Math.max(min,Math.min(max,match?match.delta:Math.round(raw)));
    const result={selection,guide:match?match.target:null};
    if(key)result.at=points[0];
    if(Math.abs(pixels)<3||min>max||!delta||!layers.length)return {...result,guide:null};
    if(key){
      const keys=retime(row,selected,delta);
      if(!keys)return {...result,guide:null,blocked:true};
      const at=sourceToFrame(row,keys[row.keys.indexOf(key)].f);
      if(at===points[0])return {...result,guide:null};
      return {...result,at,guide:keys.some(k=>sourceToFrame(row,k.f)===result.guide)?result.guide:null,changes:{[row.id]:{keys}}};
    }
    const changes=Object.fromEntries(layers.map(n=>[n.id,edge==='start'?{in:n.cutIn-n.offset+delta}:
      edge==='end'?{out:n.cutOut-n.offset+delta}:{shift:(n.shift??0)+delta}]));
    return {...result,changes,delta};
  };
}
