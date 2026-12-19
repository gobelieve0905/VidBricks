import {maxLayers,maxMotionKeys} from './src/creation-limits.mjs';
import {resolveEvents,checkBindings} from './src/track-events.mjs';
import {isPositionId} from '../src/position.mjs';
import {validateTiming} from '../src/timing.mjs';
import {layerGraph} from '../src/layers.mjs';

const vector=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const valid=id=>isPositionId(id)&&!Object.hasOwn(Object.prototype,id);

// Logical positions are absolute composition pixels. Offsets affect only the
// emitted key, never the input of a subsequent state or event.
export function objectTracks(program,duration){
  const sim=program.simulation;
  const linked=(program.events??[]).filter(e=>e?.sources!==undefined||e?.result!==undefined);
  if(sim===undefined){
    if(linked.length)throw Error('事件 '+linked[0].id+' 缺少来源轨道，请用 simulation 或 playback 定义独立对象');
    return program;
  }
  if(sim?.unit!=='frame'||!Array.isArray(sim.objects)||!sim.objects.length||sim.objects.length>maxLayers||
    !Array.isArray(sim.events)||sim.events.length>256||!Array.isArray(program.objects))
    throw Error('simulation 需要 frame 单位、1–'+maxLayers+' 个对象和至多 256 个事件');
  if(program.objects.some(o=>!valid(o?.id)&&!(o?.repeat&&typeof o.id==='string'&&o.id.includes('{i}'))))
    throw Error('模拟场景含无效对象 ID');
  const rows=new Map(program.objects.map(o=>[o.id,{...o}]));
  if(rows.size!==program.objects.length)throw Error('模拟场景含重复对象 ID');
  const ids=new Set();
  let count=0;
  for(const item of sim.objects){
    const id=item?.id,row=rows.get(id),states=item?.states;
    if(!valid(id)||ids.has(id)||!row||row.repeat||row.keys||row.motion||row.kind==='audio')
      throw Error('模拟对象 '+id+' 需要唯一且独立的画面层，不可同时设置 repeat、keys 或 motion');
    ids.add(id);
    if(item.team!==undefined){
      if(typeof item.team!=='string'||!item.team.trim()||item.team.length>80)throw Error(id+' 逻辑阵营应为非空短文本');
    }
    if(!Array.isArray(states)||!states.length||(count+=states.length)>maxMotionKeys)throw Error(id+' 状态为空或超出 '+maxMotionKeys+' 个采样点');
    row.keys=states.map((state,i)=>{
      const {f,position,offset=[0,0],scale=100,opacity=100,ease='linear'}=state??{};
      if(!Number.isSafeInteger(f)||f<0||f>=duration||i&&f<=states[i-1].f||!vector(position)||!vector(offset))
        throw Error(id+' 第 '+f+' 帧状态无效，请按帧递增并提供有限的 position、offset 坐标');
      row.pivot??=position;
      if(!vector(row.pivot))throw Error(id+' 需要数值中心坐标');
      return {f,x:position[0]+offset[0]-row.pivot[0],y:position[1]+offset[1]-row.pivot[1],scale,opacity,ease};
    });
  }
  const resolved=resolveEvents(sim.events,duration);
  checkBindings([...resolved,...linked.map(e=>({...e,f:e.base}))],ids,rows,duration);
  const events=resolved.map(({id,name=id,type,f,sources,result,targets=[],after,offset,action})=>({
    id,name,type,base:f,min:f,max:f,sources,result,targets,...(action==='attract'?{action}:{}),...(after?{after,offset}:{})
  }));
  const timing=validateTiming({duration,events:[...program.events??[],...events]});
  return {...program,events:timing.events,objects:program.objects.map(row=>rows.get(row.id)),trackIds:[...ids]};
}

// Regeneration replaces the entire composition. Never clear an override or lock
// as a side effect. Local edits continue through the normal refinement path.
export function protectEdits(doc,id){
  const scene=doc.manifest.compositions.find(c=>c.id===id);
  if(!scene)throw Error('合成已变化，请重新打开');
  const data=doc.values.layers?.[id];
  const graph=layerGraph(scene,doc.values);
  const locked=graph.all.find(n=>n.disabled||n.protect?.length);
  if(locked)throw Error('图层 '+locked.id+' 已锁定或受保护，不能重新生成。请保留当前草稿并在副本中制作');
  const edited=graph.all.find(n=>data?.edits?.[n.id]||data?.components?.[n.family]||
    ['content','positions','scales'].some(key=>Object.hasOwn(doc.values[key]??{},n.id)));
  const event=scene.timing?.events?.find(e=>Object.hasOwn(doc.values.timing??{},e.id)||e.legacyKey&&Object.hasOwn(doc.values.landings??{},e.legacyKey));
  if(edited||event)throw Error('重新生成会覆盖 '+(edited??event).id+' 的手工精修，已停止。请改用局部精修或在工程副本中重新制作');
}
