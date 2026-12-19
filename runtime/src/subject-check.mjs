import {changePose,editLayers,sampleLayer} from '../../src/layers.mjs';
import {bindScene} from './contract.mjs';

// Use the editor's own pose and visibility changes on disposable values only.
export function movedSubject(registry,scene,values,bound,options,at,id,composite=''){
  const [node]=bound.graph.roots([id]);
  const fail=reason=>{throw Error('图层 '+id+' 第 '+at+' 帧 '+reason);};
  if(!node||node.disabled||node.invisible)fail('无法独立选中');
  const before=bound.frame(at,options);
  const target=before.rows.find(n=>n.id===id);
  const pose=sampleLayer(node,values,at);
  const distance=Math.max(8,Math.round(scene.width*.05));
  const dx=target.tr.pivot[0]>scene.width/2?-distance:distance;
  const moved=changePose(values,scene,node,at,{x:pose.x+dx});
  const hidden=editLayers(scene,values,{[id]:{hidden:true}});
  const shifted=bindScene(registry,scene,moved);
  const after=shifted.frame(at,options);
  const removed=bindScene(registry,scene,hidden).frame(at,options);
  const related=new Set(bound.frame(at,options,[id]).rows.filter(n=>n.isolated).map(n=>n.id));
  for(const [index,n] of before.rows.entries()){
    const next=after.rows[index],off=removed.rows[index];
    if(related.has(n.id)){
      if(off.visible&&!n.audio)fail('隐藏后仍可见 '+n.id);
      continue;
    }
    for(const row of [next,off]){
      if(row.id!==n.id||row.visible!==n.visible||row.alpha!==n.alpha||!Object.is(row.time,n.time)||
        row.tr.scale!==n.tr.scale||row.tr.pivot.some((v,i)=>v!==n.tr.pivot[i]))fail('影响范围外图层 '+n.id);
    }
  }
  if(composite==='hide')return removed;
  if(composite==='move')return after;
  return shifted.frame(at,options,[id]);
}
