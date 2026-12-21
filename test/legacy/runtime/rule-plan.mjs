import {verifyReplayTracks,applyDisplay} from '../../../runtime/src/playback-edits.mjs';
import {checkDeliveryScene} from '../../../runtime/src/delivery-check.mjs';
import {trackImpact} from '../../../runtime/src/track-impact.mjs';
import {materialize,validatePlayback} from '../../../runtime/src/rule-engine.mjs';
import {objectTracks} from '../../../runtime/object-tracks.mjs';
import {layerGraph,layerData} from '../../../src/layers.mjs';
import {retime} from '../../../runtime/src/track-events.mjs';
import {reviewMerged} from '../../../runtime/agent-review.mjs';

// A permanent threshold edit is a host operation. The author cannot choose
// which levels or event IDs to omit, or replace the first level's tracks.
export function changeThreshold(doc,id,{level,count,sameTeam}){
  const scene=doc.manifest.compositions.find(c=>c.id===id);
  const playback=structuredClone(scene.playback);
  if(!playback?.segments)throw Error('当前仅有轨迹，未迁移永久规则。请先为相应关卡补充规则片段');
  validatePlayback(playback,scene.timing.duration);
  const segments=playback.segments.filter(s=>s.level>=level&&s.rules.some(r=>r.op==='merge'));
  const rules=segments.flatMap(s=>s.rules.filter(r=>r.op==='merge'));
  if(!rules.length||!segments.some(s=>s.level===level))throw Error('没有找到指定关卡的融合规则，请核对起始关卡');
  const requested=rules.map(r=>r.id);
  const tracked=new Set(segments.flatMap(s=>s.bodies.map(b=>b.id)));
  const feedback=new Set(segments.flatMap(s=>s.rules.flatMap(r=>r.targets??[])));
  const affected=new Set([...tracked,...feedback]);
  const graph=layerGraph(scene,doc.values),edits=layerData(scene,doc.values).edits;
  const {speed=1,detached=[],masks={}}=scene.trackState??{};
  const dormant=new Map((scene.dormantLayers??[]).map(row=>[row.id,row]));
  for(const key of affected){
    if(!graph.nodes.has(key)){
      if(!dormant.has(key))throw Error(key+' 缺少休眠外观定义，已保留原稿');
      continue;
    }
    const n=graph.nodes.get(key),edit=edits[key];
    if(!n||n.removed||detached.includes(key)||masks[key]?.length||edit?.keys||
      n.offset||n.in!=null||n.out!=null)
      throw Error(key+' 不在场、已锁定或有独立轨迹，请保留原稿并核对关联');
  }
  const base=speed===1?scene:retime(scene,1,detached);
  // Local event edits change native source lists independently of the
  // permanent rule. Never overwrite such an exception during regeneration.
  const recorded=new Map(base.timing.events.map(e=>[e.id,e]));
  const definitions=[...base.objects,...dormant.values()];
  const original=materialize({playback:{version:1,segments},objects:definitions},base.timing.duration);
  for(const e of original.simulation.events){
    const prior=recorded.get(e.id);
    if(!prior||prior.base!==e.f||JSON.stringify(prior.sources)!==JSON.stringify(e.sources))
      throw Error(e.id+' 存在局部事件差异，已保留原稿，请先核对该次操作');
  }
  verifyReplayTracks(base,original.simulation);
  for(const r of rules){
    r.count=count;
    if(sameTeam===true)r.sameTeam=true;
  }
  const duration=base.timing.duration;
  const input={playback:{version:1,segments},objects:definitions.filter(n=>affected.has(n.id)).map(n=>({id:n.id,pivot:n.pivot,from:n.autoStart?undefined:n.from,to:n.to}))};
  const computed=materialize(input,duration);
  const calc=objectTracks(computed,duration);
  const byId=new Map(calc.objects.map(n=>[n.id,n])),events=new Map(calc.events.map(e=>[e.id,e]));
  const eventIds=requested.filter(key=>events.has(key));
  if(!eventIds.length||sameTeam&&eventIds.length!==requested.length||eventIds.some(key=>events.get(key).sources.length!==count))
    throw Error('无法满足新规则，未得到有效融合正例，请检查来源和触发时间');
  const oldIds=new Set(original.simulation.events.map(e=>e.id));
  const removed=new Set(base.objects.filter(n=>affected.has(n.id)&&!byId.has(n.id)).map(n=>n.id));
  for(const key of removed){
    const node=graph.nodes.get(key);
    if(node.disabled||[node,...graph.ancestors(node)].some(n=>n.protect?.length))
      throw Error(key+' 已锁定或受保护，不能移除');
    const dependency=graph.all.find(n=>!removed.has(n.id)&&[n.source,n.anchorId,n.parentId].includes(key));
    if(dependency)throw Error(key+' 仍被 '+dependency.id+' 引用，已保留原稿');
    if(edits[key]||base.inputEdits?.[key]||['positions','scales','content'].some(k=>doc.values[k]?.[key]!==undefined)||
      base.regions?.some(r=>r.changes.some(c=>c.path.includes(key))))throw Error(key+' 有精修，不能移除');
    dormant.set(key,base.objects.find(n=>n.id===key));
  }
  const kept=base.timing.events.filter(e=>!oldIds.has(e.id));
  for(const e of kept)if(oldIds.has(e.after)&&!events.has(e.after)||[...e.sources??[],...e.targets??[],e.result].some(k=>removed.has(k)))
    throw Error(e.id+' 仍引用已失效的事件或轨道');
  for(const id of oldIds){
    const prior=recorded.get(id),fresh=events.get(id);
    if(doc.values.timing?.[id]!=null||fresh&&(prior.result!==fresh.result||JSON.stringify(prior.targets)!==JSON.stringify(fresh.targets)))
      throw Error(id+' 关联或手工时序冲突，请先核对');
  }
  const timing={duration,events:[...kept,...events.values()].sort((a,b)=>a.base-b.base)};
  const objects=definitions.filter(n=>!affected.has(n.id)?!dormant.has(n.id):byId.has(n.id)).map(n=>{
    const row=byId.get(n.id);
    if(!row)return n;
    dormant.delete(n.id);
    const {from,to,keys}=row;
    if(feedback.has(n.id)){
      const shift=from-n.from;
      if(to>duration||to<=from)throw Error(n.id+' 的反馈超出合成范围');
      const {autoStart,...layer}=n;
      return {...layer,from,to,...(n.keys?{keys:n.keys.map(k=>({...k,f:k.f+shift}))}:{})};
    }
    const {autoStart,...layer}=n;
    return applyDisplay({...layer,from,to,keys},base.inputEdits?.[n.id]);
  });
  const trackIds=[...base.trackIds.filter(k=>!tracked.has(k)),...calc.trackIds];
  let next={...base,playback,objects,timing,trackIds,dormantLayers:[...dormant.values()]};
  verifyReplayTracks(next,computed.simulation);
  for(const [id,edit] of Object.entries(base.inputEdits??{}))if(tracked.has(id)&&edit.source==='local'){
    const segment=segments.find(s=>s.level===edit.level&&s.bodies.some(b=>b.id===id));
    for(const input of edit.inputs){
      const row=byId.get(id);
      if(!segment?.inputs?.some(a=>JSON.stringify(a)===JSON.stringify(input))||input.f<row.from||input.f>=row.to)
        throw Error(id+' 第 '+input.f+' 帧已接受的操作与新规则冲突，已保留原稿');
    }
  }
  if(speed!==1)next=retime({...next,trackState:{version:1,detached,masks}},speed,detached);
  checkDeliveryScene(next,doc.values);
  const stable=[...affected].filter(k=>graph.nodes.has(k)&&byId.has(k));
  const check=trackImpact(scene,next,doc.values,doc.values,stable);
  check.affected=[...new Set([...check.affected,...affected])];
  const manifest={...doc.manifest,compositions:doc.manifest.compositions.map(c=>c===scene?next:c)};
  if(manifest.componentVersions){
    manifest.componentVersions={...manifest.componentVersions};
    for(const n of objects)manifest.componentVersions[n.component]??=1;
  }
  return {eventIds,inactive:requested.filter(id=>!events.has(id)),affected:check.affected,scene:next,final:{...doc,manifest}};
}
export async function rulePlan(ctx,body,request,scope,intent,files){
  const {scene,final,eventIds,inactive}=changeThreshold(body.doc,body.id,scope);
  const rules=[{source:'user',field:'sources',value:scope.count,raw:request.prompt,turn:intent.user.revisions.length,id:0}];
  if(scope.sameTeam)rules.push({source:'user',field:'sameTeam',value:true,raw:request.prompt,turn:intent.user.revisions.length,id:1});
  const teamIds=scene.playback.segments.flatMap(s=>s.rules.filter(r=>eventIds.includes(r.id)&&r.sameTeam).map(r=>r.id));
  const assertions={revision:intent.revision,eventIds,rules,teamIds};
  const validation=await reviewMerged(ctx.directory,final,body.id,ctx.signal,assertions);
  if(validation.gameplay!=='passed'||validation.evidence.length!==eventIds.length)throw Error('后续融合事件证据不完整，请核对规则');
  const frames=validation.evidence.map(e=>e.frame);
  return {agent:true,scene,final,shots:scene.shots??[{name:scene.id,from:0,to:scene.timing.duration}],files,request,assertions,intent,settings:body.settings,previewOnly:intent.user.previewOnly,
    answer:'从第 '+scope.level+' 关起更新了 '+(eventIds.length+inactive.length)+' 条融合规则，已复查 '+eventIds.length+' 次融合。'+(inactive.length?'未触发的事件为 '+inactive.join('、')+'。':''),
    report:{validation,frames,layers:scene.objects.length,animated:scene.trackIds.length,assets:[],simulated:frames.length}};
}
