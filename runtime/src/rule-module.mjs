import {validatePlayback,replay,materialize} from './rule-engine.mjs';
import {builtins} from './portable-part.mjs';
import {independentEffect} from './effects.mjs';
import {objectTracks} from '../object-tracks.mjs';
import {validateTiming} from '../../src/timing.mjs';
import {layerGraph} from '../../src/layers.mjs';

const requireData=(ok,why)=>{if(!ok)throw Error('逻辑模块 · '+why);};
const members=s=>[...s.bodies.map(b=>b.id),...s.rules.flatMap(r=>r.targets??[])];
const events=runs=>runs.flatMap(r=>r.world.events.map(e=>[e.id,e.f,...e.sources]));
export function extractModule(scene,level,{version='1.0.0',descriptions={}}={}){
  requireData(scene.playback&&level!=null,'请指定要提取的关卡，可明确指定 all 保存完整玩法');
  requireData(!scene.trackState?.origin,'请在原始速度下提取');
  const segments=scene.playback.segments.filter(s=>level==='all'||s.level===level);
  const playback=structuredClone({version:1,segments});
  const duration=scene.timing.duration;
  validatePlayback(playback,duration);
  const keys=new Set(segments.flatMap(members)),assets=new Set(),layers=[];
  const root='ruleRoot';
  requireData(!keys.has(root),'请更换与模块根组重复的 ID');
  layers.push({layer:{id:root,name:'规则片段',group:true,component:'Group',from:0,to:duration,pivot:[scene.width/2,scene.height/2]}});
  for(const key of keys){
    const source=scene.objects.find(n=>n.id===key);
    const parent=source?.parentId&&scene.objects.find(n=>n.id===source.parentId);
    const wrapper=parent?.group&&parent.family?.startsWith('vb-part-')&&!parent.keys&&!parent.shift;
    requireData(source&&builtins.has(source.component)&&!scene.trackState?.detached?.includes(key)&&
      (!source.parentId||wrapper||keys.has(source.parentId))&&(!source.anchor||keys.has(source.anchor)),'缺少独立原生依赖或已解除关联 '+key);
    const {effects,...layer}=structuredClone(source);
    if(!keys.has(layer.parentId))layer.parentId=root;
    if(layer.font)assets.add(layer.font);
    const asset=layer.content?.asset;
    if(asset){
      assets.add(asset.default);
      for(const option of asset.options??[])assets.add(option.path);
    }
    layers.push({layer,effects:effects?.map(independentEffect)});
  }
  const parameters=segments.flatMap((s,index)=>Object.entries(s.params??{}).map(([key,value])=>
    ({index,key,value,description:descriptions[key]??key+' · 第 '+s.level+' 关数值参数'})));
  const cases=events(replay(playback,duration));
  const actual=scene.timing.events.filter(e=>segments.some(s=>s.rules.some(r=>e.id===r.id||e.id.startsWith(r.id+'-'))))
    .map(e=>[e.id,e.base,...e.sources]);
  requireData(JSON.stringify(cases)===JSON.stringify(actual),'当前轨迹与回放不一致，请先处理局部事件差异');
  const part={root,start:0,version,width:scene.width,height:scene.height,fps:scene.fps,layers,assets:[...assets],
    logic:{duration,playback,parameters,cases}};
  validateModule(part);
  return part;
}

// Inspecting and importing are structural checks only. Execution requires an
// explicit preview or insertion, and uses the same bounded interpreter.
export function validateModule(part){
  const logic=part.logic;
  requireData(!part.drawing&&typeof part.version==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(part.version),'需要独立数据和有效版本号');
  requireData(Number.isSafeInteger(logic?.duration)&&logic.duration>0&&logic.duration<=100000,'时长无效');
  validatePlayback(logic.playback,logic.duration);
  requireData(Array.isArray(part.layers)&&part.layers.every(t=>t?.layer&&builtins.has(t.layer.component)),'仅支持独立原生图层');
  const rows=new Map(part.layers.map(t=>[t.layer.id,t.layer]));
  const keys=new Set(logic.playback.segments.flatMap(members));
  requireData(rows.size===keys.size+1&&rows.get(part.root)?.group&&[...keys].every(k=>k!==part.root&&rows.has(k)),'对象依赖不完整');
  requireData(Array.isArray(logic.parameters)&&logic.parameters.length<=512&&logic.parameters.every(p=>
    Number.isSafeInteger(p.index)&&typeof p.description==='string'&&p.description.length<=256&&Number.isFinite(p.value)&&
    logic.playback.segments[p.index]?.params?.[p.key]===p.value),'参数说明无效');
  requireData(Array.isArray(logic.cases)&&logic.cases.length<=256&&logic.cases.every(a=>Array.isArray(a)&&a.length>=3&&
    typeof a[0]==='string'&&Number.isSafeInteger(a[1])&&a.slice(2).every(k=>keys.has(k))),'测试用例无效');
}
export function previewModule(part){
  validateModule(part);
  const {duration,playback,cases}=part.logic;
  const runs=replay(playback,duration);
  requireData(JSON.stringify(events(runs))===JSON.stringify(cases),'回放未通过基准用例，已保留原稿');
  return runs;
}
export function versionModule(part,values,version){
  const next=structuredClone(part);
  requireData(typeof version==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version),'版本格式应为 1.0.0');
  const nums=v=>v.split('.').reduce((n,d)=>n*100000+Number(d),0);
  requireData(nums(version)>nums(next.version),'新版本号必须递增');
  next.version=version;
  const {parameters,playback,duration}=next.logic;
  parameters.forEach((p,i)=>{p.value=values[i];playback.segments[p.index].params[p.key]=p.value;});
  validateModule(next);
  next.logic.cases=events(replay(playback,duration));
  return next;
}

// A fresh namespace for each insertion prevents event and participant aliases.
export function attachModule(scene,part,ids,objects){
  previewModule(part);
  requireData(scene.fps===part.fps&&scene.timing.duration>=part.logic.duration&&!scene.trackState?.origin,
    '请使用原始速度、相同帧率和足够长的合成');
  const playback=structuredClone(part.logic.playback);
  const shift=[(scene.width-part.width)/2,(scene.height-part.height)/2];
  const translate=pos=>pos.map((v,i)=>v+shift[i%2]);
  const map=k=>ids.get(k);
  for(const s of playback.segments){
    if(s.bounds)s.bounds=translate(s.bounds);
    for(const b of s.bodies){b.id=map(b.id);b.position=translate(b.position);}
    for(const a of s.inputs??[]){
      if(a.id)a.id=map(a.id);
      if(a.position)a.position=translate(a.position);
    }
    for(const r of s.rules){
      const key='event-'+crypto.randomUUID();
      r.id=key;
      for(const field of ['targets','ids','outputs'])if(r[field])r[field]=r[field].map(map);
      if(r.near)r.near=map(r.near);
    }
  }
  const duration=scene.timing.duration;
  const program=materialize({objects,playback},duration);
  const computed=objectTracks(program,duration);
  requireData(computed.objects.length===objects.length,'参数变化导致对象未生成，请核对触发条件');
  const data={version:1,segments:[...scene.playback?.segments??[],...playback.segments]};
  validatePlayback(data,duration);
  const timing=validateTiming({duration,events:[...scene.timing.events,...computed.events]});
  const result={...scene,objects:[...scene.objects,...computed.objects],timing,playback:data,trackIds:[...scene.trackIds??[],...computed.trackIds]};
  layerGraph(result,{});
  return result;
}
