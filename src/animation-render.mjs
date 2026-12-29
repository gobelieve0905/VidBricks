import {prepare} from '../runtime/host.mjs';
import {withStillBatch} from '../runtime/delivery.mjs';
import {PNG} from 'pngjs';
import {layerGraph,layerFrame} from './layers.mjs';
import {editCases} from './animation-check.mjs';
import {readRefinement} from './refine-store.mjs';
import {readProjectManifest} from './content-project.mjs';

// Only test layers expected to paint continuously. Transparent particle,
// timer and event-only layers can intentionally have gaps.
export function* frameCases(scene,values,layer){
  const graph=layerGraph(scene,values);
  const targets=new Set(),inherited=new Map();
  for(const n of graph.all){
    if(n.audio||n.invisible||n.disabled||n.cutIn>=n.cutOut)continue;
    if(layer?n.id!==layer:!(n.verifyVisible??(n.animation?.exit&&n.clock?.mode==='adaptive')))continue;
    targets.add(n.id);
    // A child already at its parent's edge cannot be extended directly.
    // Probe it separately when extending the enclosing group so a painted
    // sibling cannot mask an early exit.
    for(const parent of graph.ancestors(n)){
      if(parent.cutOut!==n.cutOut)break;
      if(!inherited.has(parent.id))inherited.set(parent.id,[]);
      inherited.get(parent.id).push(n.id);
    }
  }
  for(const test of editCases(scene,values,n=>targets.has(n.id)||inherited.has(n.id))){
    const ids=targets.has(test.original??test.id)?[test.id]:[];
    if(test.action==='延长')ids.push(...(inherited.get(test.id)??[]));
    if(!ids.length)continue;
    const next=layerGraph(scene,test.values);
    for(const id of ids){
      const before=graph.nodes.get(test.original??id),row=next.nodes.get(id);
      if(test.action==='延长'&&row.cutOut<=before.cutOut)continue;
      const first=row.cutIn+(row.clock?.enter??0);
      const last=Math.max(first,(row.clock?.exitStart??row.cutOut)-1);
      const frame=Math.min(row.cutOut-1,Math.floor((Math.max(first,test.action==='延长'?before.cutOut:first)+last)/2));
      if(frame<row.cutIn||!layerFrame(next,test.values,frame).nodes.get(row.id).visible)continue;
      yield {composition:scene.id,frame,layer:before.id,action:test.action,values:test.values,only:row.id};
    }
  }
}

export async function verifyFrames(root,{layer,required=[],signal}={}){
  signal?.throwIfAborted();
  const spec=readProjectManifest(root),{values}=readRefinement(root);
  const cases=[];
  for(const scene of spec.compositions){
    if(scene.layerVersion!==1)continue;
    cases.push(...frameCases(scene,values,layer));
  }
  for(const prev of required){
    if(!cases.some(c=>c.composition===prev.composition&&c.layer===prev.layer&&c.action===prev.action))
      throw Error(`修正后缺少原验收项 ${prev.composition} / ${prev.layer} / ${prev.action}`);
  }
  if(!cases.length){
    if(layer)throw Error('找不到可单独抽帧的可见图层 '+layer);
    return {frames:0,failures:[]};
  }
  return withStillBatch(async capture=>{
    const failures=[];
    for (const {composition:id,frame,layer,action,values,only} of cases) {
      signal?.throwIfAborted();
      const snapshot=await prepare({directory:root,id,mode:'check',draft:values,only});
      const {data}=PNG.sync.read(await capture(snapshot,frame));
      let opaque=false;
      for(let i=3;i<data.length;i+=4) if(data[i]>0) {opaque=true;break;}
      if(!opaque) failures.push({composition:id,layer,action,frame,message:'应可见的图层抽帧全透明，请核对退场时间与绘制条件'});
    }
    return {frames:cases.length,failures};
  },signal);
}
