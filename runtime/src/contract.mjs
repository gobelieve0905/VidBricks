import {validatePlayback} from './rule-engine.mjs';
import {checkEffect,sampleEffects} from './effects.mjs';
import {autoSize} from './text-fit.mjs';
import {patch} from '../../src/changes.mjs';
import {contentValue,record,visualSlot,validateContentDefinition,validateContentOverrides} from '../../src/content.mjs';
import {layerData,layerFrame,layerGraph,sourceTime} from '../../src/layers.mjs';
import {isPositionId} from '../../src/position.mjs';
import {eventFrame} from '../../src/timing.mjs';
import {scaleMin,scaleMax} from '../../src/transform.mjs';

const check = (ok,where,why) => { if (!ok) throw Error(where+' · '+why); };
const validName = name => isPositionId(name) && !Object.hasOwn(Object.prototype,name);
const has = (obj,key) => Object.hasOwn(obj??{},key);
const validLabel = field => typeof field?.label==='string' && field.label.trim() && typeof field.editable==='boolean';
const slots = {text:['text'],color:['color'],asset:['image','audio','video']};

function accepts(field,value) {
  if (field.type==='color') return typeof value==='string' && /^#[\da-f]{6}$/i.test(value);
  if (field.type==='number') return Number.isFinite(value);
  if (field.type==='string') return typeof value==='string' && value.length<=500;
  return field.type==='boolean' && typeof value==='boolean';
}

function property(field,value,where) {
  check(accepts(field,value),where,'属性类型或值无效');
  if (field.range) check(value>=field.range[0] && value<=field.range[1],where,'属性超出范围 '+field.range.join('–')+'，收到 '+value);
  if (field.options) check(field.options.includes(value),where,'属性不在选项中');
}

function constrain(field,range,options,where) {
  const out = {...field};
  if (range!==undefined) {
    check(field.type==='number' && Array.isArray(range) && range.length===2 && range.every(Number.isFinite),
      where,'数值范围无效');
    const [a,b] = field.range??range;
    out.range = [Math.max(a,range[0]),Math.min(b,range[1])];
    check(out.range[0]<=out.range[1],where,'范围没有交集');
  }
  if (options!==undefined || field.options!==undefined) {
    const list = options??field.options;
    check(Array.isArray(list) && list.every(v=>accepts(field,v)),where,'选项类型无效');
    out.options = list.filter(v=>(!field.options || field.options.includes(v)) &&
      (!out.range || v>=out.range[0] && v<=out.range[1]));
    check(out.options.length,where,'选项没有交集');
  }
  return out;
}

export function register(entries) {
  const registry = new Map();
  for (const entry of entries) {
    const {name,version,props,content,render,cue} = entry;
    check(validName(name) && !registry.has(name),name,'组件名称无效或重复');
    check(Number.isSafeInteger(version) && version>0,name,'组件版本无效');
    const visual = typeof render==='function' && cue===undefined;
    const audio = typeof cue==='function' && render===undefined;
    check(record(props) && record(content) && (visual || audio),
      name,'需要字段声明和唯一实现');
    for (const [key,field] of Object.entries(props)) {
      const where = name+' / '+key;
      check(validName(key) && !has(content,key) && validLabel(field),where,'属性声明无效或写入路径重复');
      const descriptor = constrain({type:field.type},field.range,field.options,where);
      property(descriptor,field.default,where);
    }
    for (const [key,field] of Object.entries(content)) {
      check(has(slots,key) && slots[key].includes(field?.type) && validLabel(field),name+' / '+key,'内容槽位无效');
    }
    check(entry.renderer===undefined||entry.renderer==='canvas'&&visual,name,'未知的画面绘制方式');
    if (cue) check(content.asset?.type==='audio',name,'缺少音效槽位');
    registry.set(name,entry);
  }
  return registry;
}

// Existing JSX exports have no schema. Infer only fields actually present on
// the source object, never fields from a saved override.
export function legacyRegistry(parts,objects,agentSfx) {
  const entries = new Map();
  for (const source of objects) {
    const name = source.component;
    if (!entries.has(name)) entries.set(name,{name,version:1,legacy:true,props:{},content:{},
      ...(name==='AgentSfx'?{cue:agentSfx}:{render:has(parts,name)?parts[name]:undefined})});
    const entry = entries.get(name);
    for (const [key,value] of Object.entries(source.props??{})) {
      check(validName(key),source.id,'属性名无效');
      const type = ['tint','color'].includes(key) && typeof value==='string' ? 'color' : typeof value;
      entry.props[key] ??= {type,label:key,editable:true,default:value};
    }
    for (const [key,value] of Object.entries(source.content??{})) {
      check(has(slots,key),source.id,'内容槽位无效');
      entry.content[key] ??= {type:key==='asset'?value.kind:key,label:key,editable:true};
    }
  }
  return register(entries.values());
}

export function validateProject(registry,manifest,values) {
  for(const item of manifest.resources?.portable??[])if(item.effect)checkEffect(item.effect);
  const versions = manifest.componentVersions;
  if (versions!==undefined) {
    check(record(versions),'componentVersions','版本表无效');
    for (const [name,version] of Object.entries(versions)) {
      check(registry.has(name) && registry.get(name).version===version,name,'缺少组件或不支持的组件版本');
    }
  }
  const ids = new Map(), scenes = new Map();
  for (const scene of manifest.compositions) {
    if(scene.playback!==undefined)validatePlayback(scene.playback,scene.timing?.duration??scene.duration);
    check(!scenes.has(scene.id),scene.id,'合成重复');
    for (const obj of scene.objects) {
      if (versions!==undefined) check(has(versions,obj.component),scene.id+' / '+obj.id,'缺少组件版本 '+obj.component);
    }
    const bound = bindScene(registry,scene,values);
    scenes.set(scene.id,bound);
    for (const row of bound.graph.all) {
      check(!ids.has(row.id),scene.id+' / '+row.id,'实例 ID 重复');
      ids.set(row.id,row);
    }
  }
  for (const id of Object.keys(values.layers??{})) check(scenes.has(id),id,'未登记图层合成');
  validateContentOverrides(values.content??{},ids);
  return scenes;
}

function fieldsFor(entry,source,where) {
  const fields = new Map();
  for (const [key,value] of Object.entries(source.props??{})) {
    const path = where+' / '+key;
    check(has(entry.props,key),path,'未声明属性，可用属性为 '+(Object.keys(entry.props??{}).join(', ')||'无')+
      (source.audio&&key==='volume'?'，音频音量请用图层 opacity（0–100）':''));
    const field = constrain(entry.props[key],source.ranges?.[key],source.options?.[key],path);
    property(field,value,path);
    fields.set(key,{...field,default:value,slot:'props'});
  }
  if (source.content!==undefined) {
    try { validateContentDefinition(source.content,visualSlot(source)); }
    catch (error) { throw Error(where+' / content · '+error.message,{cause:error}); }
  }
  for (const [key,value] of Object.entries(source.content??{})) {
    const field = entry.content[key];
    check(field && (key!=='asset' || field.type===value.kind),where+' / '+key,'未声明内容或素材类型冲突');
    fields.set(key,{...field,slot:'content',default:key==='asset'?value.default:value,
      ...(key==='asset'?{options:value.options.map(o=>o.path)}:{})});
  }
  if (!entry.legacy) for (const key of Object.keys(entry.content)) {
    check(has(source.content,key),where+' / '+key,'缺少内容默认值');
  }
  return fields;
}

function checkPatch(fields,patch,where,reset=false) {
  check(record(patch),where,'属性补丁无效');
  for (const [key,value] of Object.entries(patch)) {
    const field = fields.get(key);
    check(field?.slot==='props' && field.editable,where+' / '+key,'未开放属性');
    if (!reset || value!==null) property(field,value,where+' / '+key);
  }
}

// A custom drawing can use the same property name with arbitrary units.
export const mediaOffset=row=>row.component==='Video'||row.component==='Music'||row.mediaOverride&&row.mediaKind==='video';

// The player samples a quarter frame into each video frame. Reserve the
// source time used by the entire clip, including retimed and looped clips.
export function sourceOffsetLimit(row,fps){
  if(!(row.mediaDuration>0)||row.props?.loop)return Infinity;
  if(row.component!=='Video')return Math.ceil(row.mediaDuration*fps)-1;
  const last=Math.ceil(row.mediaDuration*fps-.25)-1;
  if(row.holdAfter||row.cutOut<=row.cutIn)return Math.max(0,last);
  const end=row.clock?.mode==='loop'?Math.min(row.cutOut,row.cutIn+row.clock.span):row.cutOut;
  const used=sourceTime(row,end-1)-(row.from??0);
  return Math.max(0,last-Math.max(0,used));
}

export function bindScene(registry,scene,values) {
  const definitions = new Map();
  for (const source of scene.objects) {
    const entry = registry.get(source.component);
    const where = scene.id+' / '+source.id;
    check(entry,where,'缺少组件 '+source.component);
    const audioFolder=(entry.name==='Group'||entry.legacy)&&!entry.cue&&source.group&&source.audio&&
      !source.size&&!source.content&&!source.props;
    check(audioFolder||!!entry.cue===!!source.audio,where,'组件与音轨类型冲突');
    definitions.set(source.id,fieldsFor(entry,source,where));
  }
  const data = layerData(scene,values);
  let graph;
  try { graph = layerGraph(scene,values); }
  catch (error) { throw Error(scene.id+' / '+error.message,{cause:error}); }
  const families = new Map();
  for (const row of graph.all) {
    check(registry.has(row.component),scene.id+' / '+row.id,'缺少组件 '+row.component);
    const size=autoSize(scene,row);
    if(size)row.fitSize=size;
    const fields = definitions.get(row.source)??new Map();
    const where = scene.id+' / '+row.id;
    if (!families.has(row.family)) families.set(row.family,[]);
    families.get(row.family).push(row);
    // Check each level independently, including a shared value masked by an override.
    checkPatch(fields,data.components[row.family]??{},where);
    checkPatch(fields,data.edits[row.id]?.props??{},where);
    for (const key of Object.keys(values.content?.[row.id]??{})) {
      check(fields.get(key)?.slot==='content' && fields.get(key).editable,where+' / '+key,'未开放内容');
    }
  }
  for (const name of Object.keys(data.components)) check(families.has(name),scene.id+' / '+name,'未知共享组件');
  const overrides = Object.fromEntries(graph.all.filter(row=>has(values.content,row.id))
    .map(row=>[row.id,values.content[row.id]]));
  validateContentOverrides(overrides,graph.nodes);

  function describe(id,frame) {
    const region=intervals.find(item=>frame>=item.from&&frame<item.to);
    if(region)return region.bound.describe(id);
    const row = graph.nodes.get(id);
    check(row,scene.id+' / '+id,'未知实例');
    const controls = [], parameters = [];
    if (!row.disabled && !row.removed) for (const [key,field] of definitions.get(row.source)??[]) {
      if (!field.editable) continue;
      const {slot,type,label,options} = field;
      const sourceOffset=key==='trimBefore'&&mediaOffset(row);
      const range=sourceOffset&&field.range?
        [field.range[0],Math.min(field.range[1],sourceOffsetLimit(row,scene.fps))]:field.range;
      const value = slot==='props'?row.props[key]:contentValue(values,row,key);
      const control = options?'select':type==='boolean'?'checkbox':type==='string'?'text':type;
      controls.push({...field,key,control,value,range,...(sourceOffset?{sourceOffset:true}:{})});
      parameters.push({op:slot==='props'?'layer':key,id,key,type,label,range,options});
    }
    return {controls,parameters};
  }

  function shared(family) {
    const members = (families.get(family)??[]).filter(row=>!row.removed);
    return members.map(row=>({id:row.id,locked:row.disabled,overrides:Object.keys(data.edits[row.id]?.props??{})}));
  }

  for(const row of graph.all)if(row.effects){
    if(!Array.isArray(row.effects)||row.effects.length>32||row.audio)throw Error('效果栈无效');
    row.effects.forEach(checkEffect);
  }
  function validateOperation({op,id,value}) {
    const where = scene.id+' / '+id;
    if (op==='component') {
      const members = shared(id);
      check(members.length && !members.some(m=>m.locked),where,'共享组件不存在或含锁定实例');
      if (has(value,'scale')) {
        check(Number.isFinite(value.scale)&&value.scale>=scaleMin&&value.scale<=scaleMax,where,'组件缩放应在 0–400% 之间');
        check(members.every(member=>graph.nodes.get(member.id).scalable===true),where,'共享组件含不可缩放实例');
      }
      for (const key of ['scaleX','scaleY']) if (has(value,key)) {
        check(Number.isFinite(value[key])&&value[key]>=scaleMin&&value[key]<=scaleMax,where,`${key==='scaleX'?'宽度':'高度'}缩放应在 0–400% 之间`);
        check(members.every(member=>graph.nodes.get(member.id).scalable===true),where,'共享组件含不可缩放实例');
      }
      if (has(value,'opacity')) check(Number.isFinite(value.opacity)&&value.opacity>=0&&value.opacity<=100,where,'组件透明度应在 0–100% 之间');
      const props=Object.fromEntries(Object.entries(value??{}).filter(([key])=>!['scale','scaleX','scaleY','opacity'].includes(key)));
      for (const member of members) {
        const row = graph.nodes.get(member.id);
        checkPatch(definitions.get(row.source)??new Map(),props,scene.id+' / '+row.id,true);
      }
    } else if ((op==='layer' && has(value,'props')) || has(slots,op)) {
      const row = graph.nodes.get(id);
      check(row && !row.removed && !row.disabled,where,'图层不可编辑');
      const fields = definitions.get(row.source)??new Map();
      if (op==='layer') {
        checkPatch(fields,value.props,where,true);
        const offset=value.props.trimBefore;
        if(offset!=null&&mediaOffset(row)){
          const max=sourceOffsetLimit(row,scene.fps);
          if(!Number.isInteger(offset))throw Error('起播位置只能填写整数帧数。');
          if(offset>max)throw Error('素材剩余时长不足，请将起播位置设为 0 到 '+max+' 帧。');
        }
      }
      else check(fields.get(op)?.slot==='content' && fields.get(op).editable,where+' / '+op,'未开放内容');
    }
  }

  const events = new Map(scene.timing?.events?.map(e=>[e.id,e]));
  // Each interval gets a separately validated graph. Select it by absolute
  // frame for seeking, preview, audio and delivery, with no changes outside it.
  const intervals=[];
  if(scene.regions!==undefined) {
    check(Array.isArray(scene.regions)&&scene.regions.length<=120,scene.id,'区间数量无效');
    const edges=new Set();
    for(const item of scene.regions) {
      const {from,to,changes}=item;
      check(Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from>=0&&from<to&&to<=graph.duration&&
        Array.isArray(changes)&&changes.every(c=>['positions','scales','scalesX','scalesY','layers','timing','content','landings'].includes(c.path?.[0])&&
          (c.path[0]!=='layers'||c.path[1]===scene.id)),scene.id,'区间修改无效');
      edges.add(from);edges.add(to);
    }
    const sorted=[...edges].sort((a,b)=>a-b);
    for(let i=1;i<sorted.length;i++) {
      const from=sorted[i-1],to=sorted[i];
      let local=values;
      for(const item of scene.regions)if(from>=item.from&&from<item.to)local=patch(local,item.changes);
      if(local!==values)intervals.push({from,to,bound:bindScene(registry,{...scene,regions:undefined},local)});
    }
  }
  const dynamic=new Map();
  for(const item of registry.values())if(item.renderer==='canvas'&&typeof item.render.pivot==='function')
    dynamic.set(item.name,item.render.pivot);
  // Keep the full lookup map for isolation. Only sample the ordered audio
  // dependencies when mixing. Legacy cues can inspect every visual node.
  let mixGraph;
  function audioGraph(){
    if(mixGraph)return mixGraph;
    const needed=new Set();
    function include(row){
      if(!row||needed.has(row))return;
      needed.add(row);
      include(graph.nodes.get(row.parentId));
      include(graph.nodes.get(row.anchorId));
    }
    for(const row of graph.all){
      const entry=registry.get(row.component);
      if(entry.cue&&entry.legacy)return mixGraph=graph;
      if(entry.cue||row.component==='Video'||row.mediaKind==='video')include(row);
    }
    return mixGraph={...graph,all:graph.all.filter(n=>needed.has(n))};
  }
  function videoFrame(row,time,props){
    const frame=has(row.props,'trimBefore')?time-(row.from??0)+props.trimBefore:time;
    if(row.holdAfter&&frame+.25>=row.holdAfter*scene.fps){
      props.volume=0;
      return Math.max(0,Math.ceil(row.holdAfter*scene.fps-.25)-1);
    }
    return frame;
  }
  // Resolve only the source clock before evaluating the entire layer tree.
  // Repeated cues and custom components still use the full evaluation.
  function videoSample(id,at){
    const interval=intervals.find(slice=>at>=slice.from&&at<slice.to);
    if(interval)return interval.bound.videoSample(id,at);
    const row=graph.nodes.get(id);
    if(!row||!(row.component==='Video'||row.mediaOverride&&row.mediaKind==='video')||row.repeatOut!==undefined||row.invisible||
      at<row.cutIn||at>=row.cutOut||registry.get(row.component)?.legacy)return;
    return {asset:contentValue(values,row,'asset'),mediaFrame:videoFrame(row,sourceTime(row,at),{...row.props})};
  }
  function frame(at,options={},only=[],mix=false) {
    check(Number.isSafeInteger(at) && at>=0 && at<graph.duration,scene.id,'帧越界');
    const interval=intervals.find(slice=>at>=slice.from&&at<slice.to);
    if(interval)return interval.bound.frame(at,options,only,mix);
    const pivot=dynamic.size?(row,time)=>dynamic.get(row.component)?.(row,time,scene,values)??options.pivot?.(row,time):options.pivot;
    const {rows,nodes} = layerFrame(mix?audioGraph():graph,values,at,only,pivot);
    const visuals = [], cues = [];
    for (const row of rows) {
      if (!row.visible || (row.group && !row.size)) continue;
      const entry = registry.get(row.component);
      const [width,height] = row.size??[scene.width,scene.height];
      const props = {...row.props};
      if (!entry.legacy) for (const [key,field] of Object.entries(entry.props)) props[key] ??= field.default;
      const input = {width,height,time:row.time,motion:row.motion,props};
      for (const key of Object.keys(entry.content)) input[key] = contentValue(values,row,key);
      if(row.crop)input.crop=row.crop;
      if ((row.component==='Video' && !entry.legacy)||row.mediaOverride&&row.mediaKind==='video') {
        // Existing manifests without an explicit source offset use absolute source frames.
        input.mediaFrame=videoFrame(row,row.time,props);
      }
      if (entry.legacy||entry.renderer==='canvas') Object.assign(input,{row,nodes,scene,values});
      const event = events.get(row.eventId);
      if (event) input.event = {id:event.id,frame:eventFrame(values,event,event.legacyKey?values.landings?.[event.legacyKey]:0)};
      const anchor = nodes.get(row.anchorId);
      if (anchor) input.anchor = {id:anchor.id,time:anchor.time};
      if (entry.cue) {
        const {from,offset,cutIn,cutOut,alpha} = row;
        const cue = entry.cue({...input,clock:{from,offset,cutIn,cutOut,alpha}});
        if (cue && at>=cue.start && at<cue.end) cues.push({id:row.id,...cue});
      } else {
        const fx=[row,...graph.ancestors(row)].flatMap(n=>(n.effects??[]).filter(f=>!n.group||!f.orbit)
          .map(f=>({...f,origin:n.cutIn/scene.fps,delay:f.delay+n.cutIn/scene.fps})));
        const affine=Array.isArray(row.tr.matrix)&&Math.abs((row.tr.scaleX??row.tr.scale)-(row.tr.scaleY??row.tr.scale))>1e-8;
        if(fx.length||row.tr.angle){
          row.fx=sampleEffects(fx,at/scene.fps,width,height);
          if(row.tr.angle&&!affine)row.fx.transform='rotate('+row.tr.angle+'deg) '+row.fx.transform;
        }
        visuals.push({row,render:entry.render,input,...(entry.renderer==='canvas'?{canvas:true}:{})});
      }
    }
    return {rows,visuals,cues};
  }
  return {graph,describe,shared,validateOperation,frame,videoSample,audioFrame:(at,solo)=>frame(at,{},solo,true)};
}
