import {validateLayers} from '../../src/layers.mjs';
import {isPositionId} from '../../src/position.mjs';

const types=['contact','hit','arrival','end'];
const valid=id=>isPositionId(id)&&!Object.hasOwn(Object.prototype,id);
export function resolveEvents(events,duration,speed=1){
  if(!Number.isSafeInteger(duration)||duration<=0||!Array.isArray(events)||events.length>256||
    !Number.isFinite(speed)||speed<0.1||speed>10)throw Error('事件时间轴无效，速度须为 0.1–10 倍');
  const index=new Map(),active=new Set(),frames=new Map();
  for(const e of events){
    if(!valid(e?.id)||index.has(e.id)||e.type!==undefined&&!types.includes(e.type))
      throw Error('事件 ID 重复或类型无效 '+e?.id);
    index.set(e.id,e);
  }
  function visit(id){
    if(active.has(id))throw Error('事件循环依赖 '+[...active,id].join(' → '));
    if(frames.has(id))return frames.get(id);
    const e=index.get(id);
    if(!e)throw Error('孤立事件，找不到 '+id);
    active.add(id);
    const relative=e.after!==undefined;
    if(relative?(!valid(e.after)||e.f!==undefined||!Number.isSafeInteger(e.offset)):
      (!Number.isSafeInteger(e.f)||e.f<0||e.f>=duration||e.offset!==undefined))
      throw Error('事件 '+id+' 请提供有效帧 f 或 after 和整数 offset');
    const f=relative?visit(e.after)+e.offset:Math.round(e.f/speed);
    if(!Number.isSafeInteger(f)||f<0||f>=duration)throw Error('事件 '+id+' 第 '+f+' 帧越界，请调整速度或偏移');
    frames.set(id,f);
    active.delete(id);
    return f;
  }
  return events.map(e=>({...e,type:e.type??'hit',f:visit(e.id)}));
}

export const participants=e=>[...e.sources,...(e.result?[e.result]:[]),...(e.targets??[])];
export function checkBindings(events,tracks,rows,duration){
  const bound=new Set();
  for(const e of events){
    const {sources,result,targets=[],f,id}=e;
    if(!Array.isArray(sources)||!sources.length||!Array.isArray(targets)||result!==undefined&&!valid(result))
      throw Error('事件 '+id+' 引用无效，需要来源对象及有效的联动目标');
    const all=participants({...e,targets});
    if(new Set(all).size!==all.length||all.some(k=>!valid(k)||!rows.has(k)||rows.get(k).repeat)||
      sources.some(k=>!tracks.has(k)||f<(rows.get(k).from??0)||f>(rows.get(k).to??duration))||
      result!==undefined&&!tracks.has(result)||
      [...targets,...(result?[result]:[])].some(k=>bound.has(k)||rows.get(k).from!==f))
      throw Error('事件 '+id+' 第 '+f+' 帧引用无效，请检查来源、结果与效果或音轨的起始帧 '+all.join('、'));
    for(const k of targets)bound.add(k);
    if(result)bound.add(result);
  }
}

// Keep the original clock, never a second copy of content or effect definitions.
export function trackClock(clip,row,speed,pinEnd,tail){
  const span=clip.to-clip.from-1,target=row.to-row.from-1;
  const ratio=pinEnd&&span>0?target/span:tail?1:1/speed;
  const project=f=>row.from+Math.min(target,Math.round((f-clip.from)*ratio));
  const restore=f=>{
    const source=clip.from+Math.round((f-row.from)/ratio);
    if(!Number.isSafeInteger(source)||source<clip.from||source>=clip.to||project(source)!==f)
      throw Error(row.id+' 无法准确还原手调位置，请回到原速编辑');
    return source;
  };
  function keys(source){
    const samples=new Map();
    for(const key of source){
      const f=project(key.f);
      if(f<row.from||!Number.isSafeInteger(f))throw Error('无效原始关键帧 '+row.id);
      if(samples.get(f)?.ease==='hold')throw Error(row.id+' 调速会丢失跳变，请降低速度');
      samples.set(f,{...key,f});
    }
    return [...samples.values()];
  }
  return {project,restore,keys};
}

export function retime(scene,speed,detached){
  const {duration,events}=scene.timing;
  const tracked=new Set(scene.trackIds);
  const linked=events.filter(e=>e.sources);
  const ids=new Set([...tracked,...linked.flatMap(participants)]);
  const independent=new Set(detached);
  const dependencies=linked.filter(e=>participants(e).some(id=>independent.has(id)));
  if(dependencies.length)throw Error('调速涉及已解除关联的事件，已保留原结果 '+dependencies.map(e=>e.id+' / '+participants(e).join('、')).join('；'));
  const origin=scene.trackState?.origin??{
    events:linked.map(({id,type,base,after,offset})=>after?{id,type,after,offset}:{id,type,f:base}),
    clips:scene.objects.filter(n=>ids.has(n.id)).map(({id,from,to,keys})=>({id,from,to,keys}))
  };
  const clips=new Map();
  if(!Array.isArray(origin.clips)||origin.clips.length!==ids.size)throw Error('关联轨道数量已变化，请重新生成');
  let total=0;
  for(const clip of origin.clips){
    if(!valid(clip?.id)||!ids.has(clip.id)||clips.has(clip.id)||!Number.isSafeInteger(clip.from)||!Number.isSafeInteger(clip.to)||
      clip.from<0||clip.from>=clip.to||clip.to>duration)throw Error('原始轨道无效 '+clip?.id);
    if(clip.keys!==undefined){
      if(!Array.isArray(clip.keys)||(total+=clip.keys.length)>120000)throw Error('原始关键帧无效或过多 '+clip.id);
      validateLayers({[scene.id]:{components:{},edits:{[clip.id]:{keys:clip.keys}}}});
      if(clip.keys.some(k=>k.f<clip.from||k.f>=clip.to))throw Error('原始关键帧越界 '+clip.id);
    }
    clips.set(clip.id,clip);
  }
  const original=new Map(resolveEvents(origin.events,duration).map(e=>[e.id,e.f]));
  checkBindings(linked.map(e=>({...e,f:original.get(e.id)})),tracked,clips,duration);
  const times=new Map(resolveEvents(origin.events,duration,speed).map(e=>[e.id,e.f]));
  if(times.size!==linked.length||clips.size!==ids.size)throw Error('事件版本已变化，请重新生成轨道');
  const current=new Map(resolveEvents(origin.events,duration,scene.trackState?.speed??1).map(e=>[e.id,e]));
  const starts=new Map(),ends=new Map();
  const updated=linked.map(e=>{
    const base=times.get(e.id);
    const old=current.get(e.id);
    if(!old||old.f!==e.base||old.after!==e.after||old.offset!==e.offset||old.type!==(e.type??'hit'))
      throw Error('事件版本已变化 '+e.id);
    for(const k of [...e.targets??[],e.result].filter(Boolean))starts.set(k,base);
    for(const k of e.sources)if(clips.get(k)?.to===original.get(e.id)){
      if(ends.has(k)&&ends.get(k)!==base)throw Error('事件结束帧冲突 '+k);
      ends.set(k,base);
    }
    return {...e,base,min:base,max:base};
  });
  const objects=scene.objects.map(n=>{
    if(!ids.has(n.id)||independent.has(n.id))return n;
    const clip=clips.get(n.id);
    if(!clip)throw Error('缺少原始轨道 '+n.id);
    const {from:a,to:b,keys}=clip;
    const from=starts.get(n.id)??Math.round(a/speed);
    const tail=starts.has(n.id)&&!tracked.has(n.id);
    const to=ends.get(n.id)??(tail?from+b-a:b===duration?duration:Math.round(b/speed));
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to>duration)
      throw Error(n.id+' 的动画或音频尾部越界，请调整速度');
    const row={...n,from,to};
    if(keys?.length){
      row.keys=trackClock(clip,row,speed,ends.has(n.id),tail).keys(keys);
    }
    return row;
  });
  const changed=new Map(updated.map(e=>[e.id,e]));
  checkBindings(updated.map(e=>({...e,f:e.base})),tracked,new Map(objects.map(n=>[n.id,n])),duration);
  return {...scene,objects,timing:{duration,events:events.map(e=>changed.get(e.id)??e)},
    trackState:{...scene.trackState,version:1,origin,speed}};
}
