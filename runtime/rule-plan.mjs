import {materialize,validatePlayback} from './src/rule-engine.mjs';
import {objectTracks} from './object-tracks.mjs';
import {layerGraph,layerData} from '../src/layers.mjs';
import {retime} from './src/track-events.mjs';
import {reviewMerged} from './agent-review.mjs';

// A permanent threshold edit is a host operation. The author cannot choose
// which levels or event IDs to omit, or replace the first level's tracks.
export function changeThreshold(doc,id,{level,count}){
  const scene=doc.manifest.compositions.find(c=>c.id===id);
  const playback=structuredClone(scene.playback);
  if(!playback?.segments)throw Error('当前仅有轨迹，未迁移永久规则。请先为相应关卡补充规则片段');
  validatePlayback(playback,scene.timing.duration);
  const segments=playback.segments.filter(s=>s.level>=level&&s.rules.some(r=>r.op==='merge'));
  const rules=segments.flatMap(s=>s.rules.filter(r=>r.op==='merge'));
  if(!rules.length||!segments.some(s=>s.level===level))throw Error('没有找到指定关卡的融合规则，请核对起始关卡');
  const eventIds=rules.map(r=>r.id);
  const tracked=new Set(segments.flatMap(s=>s.bodies.map(b=>b.id)));
  const feedback=new Set(segments.flatMap(s=>s.rules.flatMap(r=>r.targets??[])));
  const affected=new Set([...tracked,...feedback]);
  const graph=layerGraph(scene,doc.values),edits=layerData(scene,doc.values).edits;
  const {speed=1,detached=[],masks={}}=scene.trackState??{};
  for(const key of affected){
    const n=graph.nodes.get(key),edit=edits[key];
    if(!n||n.disabled||n.removed||detached.includes(key)||masks[key]?.length||edit?.keys||
      [n,...graph.ancestors(n)].some(p=>p.protect?.length)||n.offset||n.in!=null||n.out!=null)
      throw Error(key+' 不在场、已锁定或有独立轨迹，请保留原稿并核对关联');
  }
  const base=speed===1?scene:retime(scene,1,detached);
  // Local event edits change native source lists independently of the
  // permanent rule. Never overwrite such an exception during regeneration.
  const recorded=new Map(base.timing.events.map(e=>[e.id,e]));
  const original=materialize({playback:{version:1,segments},objects:base.objects},base.timing.duration);
  for(const e of original.simulation.events){
    const prior=recorded.get(e.id);
    if(!prior||prior.base!==e.f||JSON.stringify(prior.sources)!==JSON.stringify(e.sources))
      throw Error(e.id+' 存在局部事件差异，已保留原稿，请先核对该次操作');
  }
  for(const r of rules)r.count=count;
  const duration=base.timing.duration;
  const input={playback:{version:1,segments},objects:base.objects.filter(n=>affected.has(n.id)).map(n=>({id:n.id,pivot:n.pivot,from:n.from,to:n.to}))};
  const calc=objectTracks(materialize(input,duration),duration);
  const byId=new Map(calc.objects.map(n=>[n.id,n])),events=new Map(calc.events.map(e=>[e.id,e]));
  for(const key of affected)if(!byId.has(key))throw Error('新规则使 '+key+' 无法触发，请核对参与对象与操作');
  if(eventIds.some(key=>events.get(key)?.sources.length!==count))throw Error('部分关卡无法满足新规则，请检查来源和触发时间');
  const timing={duration,events:base.timing.events.map(e=>{
    const fresh=events.get(e.id);
    if(!fresh)return e;
    if(fresh.result!==e.result||JSON.stringify(fresh.targets)!==JSON.stringify(e.targets)||doc.values.timing?.[e.id]!=null)
      throw Error(e.id+' 关联或手工时序冲突，请先核对');
    events.delete(e.id);
    return fresh;
  })};
  if(events.size)throw Error('规则出现新的事件，请先补全对应轨道');
  const objects=base.objects.map(n=>{
    const row=byId.get(n.id);
    if(!row)return n;
    const {from,to,keys}=row;
    if(feedback.has(n.id)){
      const shift=from-n.from;
      if(n.to+shift>duration)throw Error(n.id+' 的反馈超出合成范围');
      return {...n,from,to:n.to+shift,...(n.keys?{keys:n.keys.map(k=>({...k,f:k.f+shift}))}:{})};
    }
    return {...n,from,to,keys};
  });
  let next={...base,playback,objects,timing};
  if(speed!==1)next=retime({...next,trackState:{version:1,detached,masks}},speed,detached);
  layerGraph(next,doc.values);
  return {eventIds,scene:next,final:{...doc,manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(c=>c===scene?next:c)}}};
}
export async function rulePlan(ctx,body,request,scope,intent,files){
  const {scene,final,eventIds}=changeThreshold(body.doc,body.id,scope);
  const rules=[{source:'user',field:'sources',value:scope.count,raw:request.prompt,turn:intent.user.revisions.length,id:0}];
  const teamIds=scene.playback.segments.flatMap(s=>s.rules.filter(r=>eventIds.includes(r.id)&&r.sameTeam).map(r=>r.id));
  const assertions={revision:intent.revision,eventIds,rules,teamIds};
  const validation=await reviewMerged(ctx.directory,final,body.id,ctx.signal,assertions);
  if(validation.evidence.length!==eventIds.length)throw Error('后续融合事件证据不完整，请核对规则');
  const frames=validation.evidence.map(e=>e.frame);
  return {agent:true,scene,final,shots:scene.shots??[{name:scene.id,from:0,to:scene.timing.duration}],files,request,assertions,intent,settings:body.settings,previewOnly:intent.user.previewOnly,
    answer:'从第 '+scope.level+' 关起更新了 '+eventIds.length+' 条融合规则，已复查全部触发。',
    report:{validation,frames,layers:scene.objects.length,animated:scene.trackIds.length,assets:[],simulated:frames.length}};
}
