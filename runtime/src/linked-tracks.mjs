import {canvasRequest} from './creation-requirements.mjs';
import {maxLayers} from './creation-limits.mjs';
import {acceptInputs} from './playback-edits.mjs';
import {trackImpact} from './track-impact.mjs';
import {editStructure} from './creation-structure.mjs';
import {requestScope,creationImpact,applyImpact} from './creation-impact.mjs';
import {layerGraph,layerData,editLayers,validateLayers} from '../../src/layers.mjs';
import {validateTiming} from '../../src/timing.mjs';
import {shotAt} from './insert.mjs';
import {selectScene} from './scene.mjs';
import {replaceScene} from './story.mjs';
import {axes,bakeLayer,overlayKeys,restoreOverride} from './bake.mjs';
import {retime,trackClock,participants,resolveEvents,checkBindings} from './track-events.mjs';

function conflict(list,{manual=false}={}){
  if(!list.length)return;
  const error=Error('已保留原结果，未应用任何更改。请核对受影响对象后重试\n'+list.join('\n'));
  if(manual)error.manualTrackConflict=true;
  throw error;
}
const index=list=>new Map(list.map(n=>[n.id,n]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function stateOf(scene){
  if(scene.trackState!==undefined&&scene.trackState?.version!==1)conflict([scene.id+' 轨道版本无效']);
  if(scene.trackIds!==undefined&&(!Array.isArray(scene.trackIds)||scene.trackIds.length>maxLayers))
    conflict([scene.id+' 关联轨道列表无效']);
  const {version=1,detached=[],masks={},speed=1,origin}=scene.trackState??{};
  const rows=index(scene.objects);
  const valid=Array.isArray(detached)&&new Set(detached).size===detached.length&&detached.every(id=>rows.has(id))&&masks&&typeof masks==='object'&&!Array.isArray(masks)&&
    Object.entries(masks).every(([id,list])=>rows.has(id)&&Array.isArray(list)&&list.length<=64&&list.every(m=>
      Array.isArray(m?.fields)&&m.fields.length&&m.fields.every(k=>axes.includes(k))&&Number.isSafeInteger(m.lo)&&Number.isSafeInteger(m.hi)&&m.lo<=m.hi));
  if(!valid||!Number.isFinite(speed)||speed<0.1||speed>10||speed!==1&&!origin||
    origin&&(!Array.isArray(origin.events)||!Array.isArray(origin.clips)))conflict([scene.id+' 轨道版本或属性覆盖无效']);
  if(scene.trackIds){
    const ids=new Set(scene.trackIds);
    if(ids.size!==scene.trackIds.length||[...ids].some(id=>!rows.has(id)))conflict([scene.id+' 关联 ID 缺失或重复']);
    const {duration,events}=validateTiming(scene.timing);
    const linked=events.filter(e=>e.sources);
    const resolved=resolveEvents(linked.map(e=>({...e,...(e.after===undefined?{f:e.base}:{})})),duration);
    if(resolved.some(e=>e.f!==e.base))conflict([scene.id+' 相对事件时间不一致']);
    checkBindings(resolved,ids,rows,duration);
  }
  return {version,detached:[...detached],masks:{...masks},speed,...(origin?{origin}:{}),...(scene.trackState?.overrides?{overrides:scene.trackState.overrides}:{})};
}
function blocked(graph,targets,{keepDeletions=false}={}){
  const list=[];
  for(const id of targets){
    const n=graph.nodes.get(id);
    if(!n||n.removed&&!keepDeletions)list.push(id+' 已删除或找不到');
    else if(n.disabled||[n,...graph.ancestors(n)].some(r=>r.protect?.length))list.push(id+' 已锁定或受保护');
  }
  return list;
}
export function preflight(doc,id){
  const scene=selectScene(doc.manifest,id);
  stateOf(scene);
  if(!scene.trackIds?.length)return false;
  const graph=layerGraph(scene,doc.values);
  // A full track merge retains the draft's deletion flags. The proposal
  // must still contain every original ID and preserve all dependencies.
  conflict(blocked(graph,graph.nodes.keys(),{keepDeletions:true}));
  return true;
}
function dependencies(scene){
  return new Map(scene.timing.events.filter(e=>e.sources).map(e=>[e.id,
    [e.type??'hit',e.after,e.result, [...e.sources].sort(),[...e.targets].sort()]]));
}
function updatedValues(scene,next,values,state){
  const data=layerData(scene,values),changes={},old=index(scene.objects),budget={left:120000};
  for(const row of next.objects){
    const id=row.id,edit=data.edits[id],source=old.get(id);
    if(!edit?.keys?.length||state.detached.includes(id)||!source||source===row)continue;
    changes[id]=overlayKeys(source,row,edit,state.masks[id],values,budget);
  }
  return Object.keys(changes).length?editLayers(next,values,changes):values;
}

function speedValues(scene,next,values,state){
  const edits=layerData(scene,values).edits,changes={},overrides={},masks={...state.masks};
  const old=index(scene.objects),clips=index(next.trackState.origin.clips);
  const ends=new Set(),starts=new Set();
  for(const e of scene.timing.events)if(e.sources){
    for(const key of e.sources)if(old.get(key)?.to===e.base)ends.add(key);
    for(const key of [e.result,...e.targets??[]])starts.add(key);
  }
  let budget=120000;
  for(const row of next.objects){
    const id=row.id,clip=clips.get(id),edit=edits[id];
    if(!clip||state.detached.includes(id)||!edit?.keys?.length)continue;
    const saved=state.overrides?.[id];
    if(state.speed!==1&&!saved&&state.overrides===undefined)
      throw Error(id+' 缺少原始覆盖，无法恢复尾段，请从原速版本重新调整');
    if(saved){
      if(!Array.isArray(saved.keys)||!Array.isArray(saved.masks)||saved.masks.length>64||
        saved.masks.some(m=>!m||!Number.isSafeInteger(m.lo)||!Number.isSafeInteger(m.hi)||m.lo>m.hi||
          !Array.isArray(m.fields)||!m.fields.every(k=>axes.includes(k))))throw Error(id+' 原始覆盖无效');
      validateLayers({[scene.id]:{components:{},edits:{[id]:{keys:saved.keys}}}});
    }
    const clock=(n,speed)=>trackClock(clip,n,speed,ends.has(id),starts.has(id)&&!scene.trackIds.includes(id));
    const source=clock(old.get(id),state.speed),dest=clock(row,next.trackState.speed);
    const keys=state.speed===1?edit.keys:restoreOverride(saved?.keys??clip.keys??[],edit.keys,source,id);
    if((budget-=keys.length)<0||keys.some(k=>k.f<clip.from||k.f>=clip.to))throw Error(id+' 原始覆盖超出轨道范围');
    const map=(rows,fn)=>rows.map(m=>({...m,lo:fn(m.lo),hi:fn(m.hi)}));
    const active=state.masks[id]??[];
    const original=state.speed===1?active:saved?.masks??[];
    const prior=map(original,source.project);
    const ranges=active.map(m=>original[prior.findIndex(p=>same(p,m))]??map([m],source.restore)[0]);
    overrides[id]={keys,masks:ranges};
    if(active.length)masks[id]=map(ranges,dest.project);
    changes[id]={keys:dest.keys(keys)};
  }
  next.trackState={...next.trackState,masks,overrides};
  return Object.keys(changes).length?editLayers(next,values,changes):values;
}

export function mergeTracks(doc,id,proposal,request,onImpact){
  const scene=selectScene(doc.manifest,id);
  const scope=request&&requestScope(scene,request,doc.values);
  if(scope?.kind==='draft')throw Object.assign(Error('已保留原稿。请核对草稿目标 ID'),{scopeConflict:true});
  if(scope?.kind==='new')return replaceScene(doc,id,proposal);
  if(scope?.kind==='rule')throw Error('当前只有轨迹，不能推断永久规则。请指定这次要调整的事件');
  if(['structure','visual','operation','feedback'].includes(scope?.kind)){
    const state=stateOf(scene);
    if(['layerVersion','animationVersion','width','height','fps'].some(k=>scene[k]!==proposal[k])||
      (scene.duration??scene.timing.duration)!==(proposal.duration??proposal.timing.duration))conflict([id+' 合成规格或版本变化']);
    if(scope.kind==='feedback'){
      const targets=new Set(scene.timing?.events?.flatMap(e=>[...e.targets??[],e.result].filter(Boolean))??[]);
      const report={scope,entries:[],shared:[]};
      let next=doc;
      for(const n of scene.objects){
        if(n.audio||n.group||targets.size&&!targets.has(n.id))continue;
        const row=proposal.objects.find(r=>r.id===n.id);
        if(!row||(!row.effects?.length||same(row.effects,n.effects))&&(!row.animation||same(row.animation,n.animation)))continue;
        if(row.name!==n.name||row.component!==n.component||row.role!==n.role)continue;
        const item={...n,...(row.effects?.length?{effects:row.effects}:{}),...(row.animation?{animation:row.animation}:{})};
        const live=selectScene(next.manifest,id);
        const candidate={...live,objects:live.objects.map(o=>o.id===n.id?item:o)};
        const impact=creationImpact(next,id,candidate,{prompt:n.id+' 效果 入场动画'});
        next=applyImpact(next,id,candidate,impact);
        report.entries.push(...impact.entries);
      }
      if(!report.entries.length)throw Object.assign(Error('没有可分离的反馈增强，请仅为原有结果或反馈图层增加效果，保留胜负'),{scopeConflict:true});
      onImpact?.(report);
      return next;
    }
    if(scope.kind==='structure'){
      const {next,impact}=editStructure(doc,id,proposal,scope);
      stateOf(selectScene(next.manifest,id));
      onImpact?.(impact);
      return next;
    }
    const reset=scope.kind==='operation'&&state.speed!==1;
    const original=reset?draft(doc,retime(scene,1,state.detached),doc.values):doc;
    const impact=creationImpact(original,id,proposal,request);
    let result=applyImpact(original,id,proposal,impact);
    let merged=selectScene(result.manifest,id);
    if(scope.kind==='visual'&&scene.playback){
      merged=acceptInputs(scene,merged,proposal,impact,request);
      result=draft(result,merged,result.values);
    }
    if(scope.kind==='operation'&&state.origin){
      const {origin,speed,...rest}=merged.trackState;
      merged=retime({...merged,trackState:rest},state.speed,state.detached);
      result=draft(result,merged,result.values);
    }
    if(scope.kind==='operation')for(const e of impact.entries){
      if(e.kind==='outside')continue;
      const n=merged.objects.find(n=>n.id===e.id);
      const at=merged.timing.events.find(t=>t.id===scope.event).base;
      e.from=e.event?at:n?.from??e.from;
      e.to=e.event?at+1:n?.to??e.to;
      if(!e.event&&n){e.before=scene.objects.find(r=>r.id===n.id)?.[e.path[0]];e.value=n[e.path[0]];}
    }
    if(scope.kind==='operation'){
      const changed=impact.entries.filter(e=>e.kind==='linked').map(e=>e.id);
      const check=trackImpact(scene,merged,doc.values,result.values,new Set(changed));
      impact.entries.push(...check.entries);
    }
    stateOf(merged);
    onImpact?.(impact);
    return result;
  }
  if(!preflight(doc,id))return replaceScene(doc,id,proposal);
  const state=stateOf(scene),detached=new Set(state.detached),issues=[],overrides=[];
  const canvas=canvasRequest(request?.prompt,!!request?.selection?.length);
  const resize=canvas&&canvas.width===proposal.width&&canvas.height===proposal.height;
  if(proposal.id!==id||!proposal.trackIds?.length||['layerVersion','animationVersion','fps'].some(k=>proposal[k]!==scene[k])||
    (!resize&&(scene.width!==proposal.width||scene.height!==proposal.height))||
    proposal.timing?.duration!==scene.timing.duration)conflict([id+' 合成规格、版本或逻辑关联变化，影响 '+scene.trackIds.join('、')]);
  stateOf(proposal);
  const incoming=index(proposal.objects),previous=index(scene.objects),ids=new Set(proposal.trackIds);
  const edits=layerData(scene,doc.values).edits;
  for(const n of scene.objects){
    const row=incoming.get(n.id);
    if(!row){issues.push(n.id+' 对象将被删除');continue;}
    if(['component','parentId','anchor','link','family','audio','group','name','role'].some(k=>row[k]!==n[k])||
      scene.trackIds.includes(n.id)!==ids.has(n.id))issues.push(n.id+' 图层依赖变化');
    if(detached.has(n.id)&&(row.from!==n.from||row.to!==n.to)&&scene.timing.events.some(e=>e.sources&&participants(e).includes(n.id)))
      issues.push(n.id+' 已解除关联，事件范围变化');
    if([n.from,n.to].some((v,i)=>v!==[row.from,row.to][i])&&['shift','in','out'].some(k=>edits[n.id]?.[k]!==undefined))
      overrides.push(n.id+' 手工时间与新范围冲突');
  }
  for(const k of incoming.keys())if(!previous.has(k)&&edits[k])overrides.push(k+' 与手工图层 ID 冲突');
  const before=dependencies(scene),after=dependencies(proposal);
  for(const key of new Set([...before.keys(),...after.keys()]))if(!same(before.get(key),after.get(key)))
    issues.push(key+' 事件依赖变化 '+[before.get(key),after.get(key)].flat(2).filter(Boolean).join('、'));
  conflict(issues);
  conflict(overrides,{manual:true});
  // The dial belongs to the user. A new generation supplies a fresh 1×
  // clock and must not silently reset an existing playback multiplier.
  const timed=state.speed===1?proposal:retime(proposal,state.speed,state.detached);
  const objects=timed.objects.map(n=>{
    const old=previous.get(n.id);
    if(detached.has(n.id))return old;
    const asset=n.content?.asset,path=doc.values.content?.[n.id]?.asset;
    if(!asset||!path||asset.options.some(o=>o.path===path))return n;
    const option=old?.content?.asset?.options.find(o=>o.path===path);
    if(!option)conflict([n.id+' 缺少手工替换素材 '+path]);
    return {...n,content:{...n.content,asset:{...asset,options:[...asset.options,option]}}};
  });
  const next={...scene,...timed,objects,trackState:{...timed.trackState,version:1,detached:state.detached,masks:state.masks}};
  stateOf(next);
  const values=updatedValues(scene,next,doc.values,state);
  layerGraph(next,values);
  return {...replaceScene(doc,id,next),values};
}

function draft(doc,scene,values){
  layerGraph(scene,values);
  return {values,manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(s=>s.id===scene.id?scene:s)}};
}
export function planTracks(doc,id,{action,ids=[],frame=0,field='x',tolerance=0.1,speed}){
  const scene=selectScene(doc.manifest,id),state=stateOf(scene),graph=layerGraph(scene,doc.values);
  const detached=new Set(state.detached),budget={left:120000},report=[];
  if(!Array.isArray(ids)||!Number.isSafeInteger(frame)||frame<0||frame>=graph.duration)throw Error('选区或当前帧无效');
  if(action==='speed'){
    if(!scene.trackIds?.length)throw Error('当前合成没有关联的模拟轨道');
    const events=scene.timing.events.filter(e=>e.sources);
    const affected=[...new Set([...scene.trackIds,...events.flatMap(participants)])].filter(k=>!detached.has(k));
    if(!affected.length)throw Error('没有可调速的关联轨道');
    const issues=affected.filter(k=>!graph.nodes.has(k)||graph.nodes.get(k).removed).map(k=>k+' 已删除或找不到');
    for(const k of affected){
      const n=graph.nodes.get(k);
      if(n&&(n.offset||n.in!==undefined||n.out!==undefined))issues.push(k+' 存在手工时间偏移');
    }
    conflict(issues);
    const next=retime(scene,speed,state.detached);
    const values=speedValues(scene,next,doc.values,state);
    const check=trackImpact(scene,next,doc.values,values,affected);
    return {next:draft(doc,next,values),affected:check.affected,report};
  }
  if(!['property','object','selection','shot','detach'].includes(action)||!Number.isFinite(tolerance)||tolerance<0||tolerance>2||
    !axes.includes(field))throw Error('请选择有效烘焙方式和 0–2 的误差容限');
  const full={from:0,to:graph.duration};
  const range=action==='shot'?shotAt(scene,doc.values,frame):full;
  if(!Number.isSafeInteger(range.from)||!Number.isSafeInteger(range.to)||range.from<0||range.to>graph.duration||
    range.from>frame||range.to<=frame)throw Error('当前镜头范围无效');
  const selected=new Set(action==='shot'?graph.all.filter(n=>!n.audio&&!n.removed&&n.cutIn<range.to&&n.cutOut>range.from).map(n=>n.id):
    ['object','property'].includes(action)?ids.slice(0,1):ids);
  if(!selected.size)throw Error('请先选择可烘焙的画面层');
  if(action==='selection')for(const n of graph.all)if(!n.audio&&!n.removed&&graph.ancestors(n).some(a=>selected.has(a.id)))selected.add(n.id);
  const issues=blocked(graph,selected);
  const base=index(scene.objects);
  for(const k of selected){
    const n=graph.nodes.get(k);
    if(n?.audio)issues.push(k+' 音频保留原轨道，请选择画面层');
    if(action==='detach'&&(!scene.trackIds?.includes(k)||detached.has(k)))issues.push(k+' 没有可解除的逻辑关联');
  }
  conflict(issues);
  const fields=action==='property'?[field]:axes,changes={};
  for(const k of selected){
    const n=graph.nodes.get(k);
    if(action==='detach'){detached.add(k);continue;}
    const result=bakeLayer(n,doc.values,scene,range,fields,tolerance,budget);
    const {patch,lo,hi,whole,samples,maxError,boundaries}=result;
    changes[k]=patch;
    report.push({id:k,samples,keys:patch.keys.length,maxError,boundaries});
    if(base.has(k)){
      if(whole&&action!=='property'){detached.add(k);delete state.masks[k];}
      else if(!detached.has(k)){
        const list=state.masks[k]??[];
        state.masks[k]=[...list.filter(m=>m.lo!==lo||m.hi!==hi||!same(m.fields,fields)),{lo,hi,fields}];
        if(state.masks[k].length>64)throw Error(k+' 超过 64 段属性覆盖，请改用对象烘焙');
      }
    }
  }
  const next={...scene,trackState:{...state,detached:[...detached]}};
  const values=action==='detach'?doc.values:editLayers(scene,doc.values,changes);
  return {next:draft(doc,next,values),affected:[...selected],report};
}
