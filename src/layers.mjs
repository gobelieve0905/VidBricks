import {visualSlot,contentValue} from './content.mjs';
import {validTypography} from './typography.mjs';
import {isPositionId,positionOffset} from './position.mjs';
import {resolveTransforms,scaleMin,scaleMax,scalePercent,scaleAxisPercent,parentDelta,rotateVector} from './transform.mjs';
import {timeModes,syncModes,isMode,hasClock,validAnimation,setClock,sourceTime,animationState,cueOffset,cueAt} from './animation.mjs';
export {sourceTime,sourceToFrame,animationState} from './animation.mjs';
import {eventFrame} from './timing.mjs';

// The manifest owns immutable source definitions. Only edits, added nodes and
// component overrides go in the draft. No functions or preview flags on disk.
const validId = id => isPositionId(id) && !Object.hasOwn(Object.prototype,id);
const record = x => x && typeof x==='object' && !Array.isArray(x);
const check = (condition,message='图层数据无效') => { if (!condition) throw Error(message); };
const number = (v,min,max) => Number.isFinite(v) && v>=min && v<=max;
const frame = n => Number.isSafeInteger(n) && Math.abs(n)<1e8;
const text = v => typeof v==='string' && v.length<=500;
const fields = {
  source:validId,editGroup:v=>v===null||validId(v),parentId:v=>v===null||validId(v),family:validId,name:v=>text(v)&&v.trim(),
  size:v=>Array.isArray(v)&&v.length===2&&v.every(x=>Number.isFinite(x)&&x>0),
  group:v=>v===true,pivot:p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite),
  copyOffset:v=>number(v,0,4096),order:Number.isFinite,shift:frame,in:frame,out:frame,opacity:n=>number(n,0,100),
  hidden:v=>typeof v==='boolean',locked:v=>typeof v==='boolean',deleted:v=>v===true,
  visual:v=>typeof v==='boolean',link:v=>v===null||validId(v),batch:validId,
  crop:c=>record(c)&&['cover','contain','fill'].includes(c.fit)&&number(c.x,0,100)&&number(c.y,0,100)&&
    number(c.zoom,10,400)&&number(c.zoomY,10,400)&&Object.keys(c).every(k=>['fit','x','y','zoom','zoomY'].includes(k)),
  effects:v=>Array.isArray(v)&&v.length<=32&&v.every(record),props:validProps,keys:validKeys,typography:validTypography,
  protect:keys=>Array.isArray(keys)&&keys.length<=10&&keys.every(k=>['position','scale','scaleX','scaleY','style','text','asset','timing','animation','structure'].includes(k)),
  animation:validAnimation,timeMode:v=>isMode(timeModes,v),sync:v=>isMode(syncModes,v),
};
function validProps(p){return record(p)&&Object.entries(p).every(([k,v])=>validId(k)&&(text(v)||typeof v==='boolean'||Number.isFinite(v)))}
const blendModes=new Set(['normal','multiply','screen','overlay','darken','lighten','color-dodge','color-burn',
  'hard-light','soft-light','difference','exclusion','hue','saturation','color','luminosity','plus-lighter']);
export function checkAnchorSlot(n){
  if(n.anchorSlot===undefined&&n.anchorName===undefined)return false;
  check(typeof n.anchorSlot==='string'&&/^anchor-[1-9][0-9]*$/.test(n.anchorSlot)&&text(n.anchorName)&&n.anchorName.trim()&&
    n.audio===true&&n.anchor===undefined&&n.related===false&&frame(n.from)&&frame(n.to)&&n.to>n.from&&
    n.content?.asset?.kind==='audio','外部锚点槽无效');
  return true;
}
export function validateLayerScene(scene){
  check(record(scene)&&validId(scene.id)&&Array.isArray(scene.objects),'无效图层合成');
  check(!scene.placeholder&&!scene.prototypeOnly&&!scene.temporary,'临时原型不能保存或导出');
  check(scene.animationVersion===undefined||scene.animationVersion===1,'不支持的动画接口版本');
  if(scene.animationVersion===1&&scene.defaultTimeMode!==undefined)check(isMode(timeModes,scene.defaultTimeMode),'无效的默认时间模式');
  for(const n of scene.objects){
    if(scene.animationVersion===1&&n?.verifyVisible!==undefined)check(typeof n.verifyVisible==='boolean','verifyVisible 应为布尔值');
    check(!n?.placeholder&&!n?.prototypeOnly&&!n?.temporary,'图层仍为临时占位，请替换 '+n?.id);
    check(record(n)&&validId(n.id)&&text(n.name)&&n.name.trim()&&validId(n.component)&&validId(n.family??n.component),'图层定义无效');
    checkAnchorSlot(n);
    check(Array.isArray(n.pivot)&&n.pivot.length===2&&n.pivot.every(Number.isFinite),`图层缺少坐标 ${n.id}`);
    check(n.parentId===undefined||validId(n.parentId));
    for(const k of ['from','to','visualTo'])check(n[k]===undefined||frame(n[k]),`图层时间无效 ${n.id}`);
    if(n.typography!==undefined)check(typeof n.content?.text==='string'&&validTypography(n.typography),'文字排版无效 '+n.id);
    if(n.blendMode!==undefined)check(blendModes.has(n.blendMode)&&!n.audio&&!n.group,'无效图层混合模式 '+n.id);
    if(n.size!==undefined)check(Array.isArray(n.size)&&n.size.length===2&&n.size.every(v=>Number.isFinite(v)&&v>0),'图层 size 无效 '+n.id);
    check(n.props===undefined||validProps(n.props),`图层默认属性无效 ${n.id}`);
    for(const [k,list] of Object.entries(n.options??{}))check(Object.hasOwn(n.props??{},k)&&Array.isArray(list)&&list.includes(n.props[k]),`图层选项无效 ${n.id}`);
    for(const [k,range] of Object.entries(n.ranges??{}))check(Object.hasOwn(n.props??{},k)&&Array.isArray(range)&&range.length===2&&range.every(Number.isFinite)&&range[0]<=range[1],`图层属性范围无效 ${n.id}`);
  }
  return scene;
}
export const limits={x:[-4096,4096],y:[-4096,4096],scale:[scaleMin,scaleMax],scaleX:[scaleMin,scaleMax],scaleY:[scaleMin,scaleMax],opacity:[0,100]};
function validKeys(keys){
  return Array.isArray(keys)&&keys.every((k,i)=>record(k)&&frame(k.f)&&(!i||k.f>keys[i-1].f)&&
    Object.keys(k).every(key=>['f','ease'].includes(key)||Object.hasOwn(limits,key))&&
    number(k.x,...limits.x)&&number(k.y,...limits.y)&&number(k.scale,...limits.scale)&&number(k.opacity,...limits.opacity)&&
    (k.scaleX===undefined||number(k.scaleX,...limits.scaleX))&&(k.scaleY===undefined||number(k.scaleY,...limits.scaleY))&&
    (['hold','linear','smooth','in','out'].includes(k.ease)||Array.isArray(k.ease)&&k.ease.length===4&&k.ease.every(n=>number(n,0,1))));
}
export function validateLayers(layers){
  check(record(layers));
  for(const [id,s] of Object.entries(layers)){
    check(validId(id)&&record(s)&&Object.keys(s).every(k=>['edits','components'].includes(k))&&record(s.edits)&&record(s.components));
    for(const [key,p] of Object.entries(s.components)) check(validId(key)&&validProps(p));
    for(const [key,e] of Object.entries(s.edits)) check(validId(key)&&record(e)&&Object.entries(e).every(([k,v])=>Object.hasOwn(fields,k)&&fields[k](v)),`图层参数无效 ${key}`);
  }
  return layers;
}
export const layerData=(scene,values)=>values.layers?.[scene.id]??{edits:{},components:{}};
export function editLayers(scene,values,changes,components){
  const data=layerData(scene,values), edits={...data.edits};
  for(const [key,change] of Object.entries(changes)){
    edits[key]={...edits[key],...change};
    for(const k of Object.keys(edits[key]))if(edits[key][k]===undefined)delete edits[key][k];
  }
  return {...values,layers:{...values.layers,[scene.id]:{edits,components:components??data.components}}};
}
// Apply one translation across the whole track, without clipping individual
// peaks or materializing a linked source as a manual override.
function shiftedKeys(keys,offset){
  const shift=keys.reduce((d,k)=>Math.min(d,4096-k.x,4096-k.y),offset);
  return keys.map(k=>({...k,x:k.x+shift,y:k.y+shift}));
}
export function layerGraph(scene,values){
  validateLayerScene(scene);
  if(values.layers)validateLayers(values.layers);
  const {edits,components}=layerData(scene,values);
  const base=new Map(scene.objects.map(n=>[n.id,n])),nodes=new Map(),children=new Map();
  const duration=scene.duration??scene.timing?.duration;
  check(frame(duration)&&duration>0&&base.size===scene.objects.length,'图层时长或 ID 无效');
  function add(id,src,order){
    const e=edits[id]??{};
    check(!base.has(id)||e.source===undefined||e.source===id,`不能替换原始图层来源 ${id}`);
    check(validId(id)&&src&&!nodes.has(id),`找不到图层来源 ${id}`);
    const independent=checkAnchorSlot(src);
    if(!independent&&(src.component==='AgentSfx'||(src.component==='Music'&&(src.related||src.anchor!==undefined)))){
      const owner=base.get(src.anchor);
      check(src.audio===true&&src.related===true&&validId(src.link)&&owner&&!owner.audio&&owner.link===src.link,
        `音效 ${src.id} 需要关联同一 link 的操作或画面层`);
      check(frame(src.from)&&frame(src.to)&&src.to>src.from&&src.content?.asset?.kind==='audio',
        `音效 ${src.id} 需要有效的帧区间和音频素材`);
    }
    if(e.typography!==undefined)check(typeof src.content?.text==='string'&&validTypography(e.typography),'文字排版无效 '+id);
    const family=e.family??src.family??src.component;
    const props={...src.props,...components[family],...e.props};
    for(const [key,range] of Object.entries(src.ranges??{}))check(number(props[key],...range),`属性超出范围 ${id} / ${key}`);
    for(const [k,v] of Object.entries(props)){
      const def=src.props?.[k];
      check(typeof v===typeof def&&(!src.options?.[k]||src.options[k].includes(v))&&(!['color','tint'].includes(k)||typeof def!=='string'||/^#[\da-f]{6}$/i.test(v)),`图层属性无效 ${id} / ${k}`);
    }
    const n={...src,...e,id,source:src.id,family,props,order:e.order??src.order??order,parentId:e.parentId===null?undefined:e.parentId??src.parentId};
    if(n.editGroup!=null)check(validId(n.editGroup),`无效编辑关联 ${id}`);
    if(e.copyOffset&&e.keys===undefined&&src.keys?.length&&id!==src.id)
      n.keys=shiftedKeys(src.keys,e.copyOffset);
    if(e.crop)check(visualSlot(src),'此图层不支持裁剪');
    // Each instance (including region overrides) selects its own renderer.
    const native=['Artwork','Video'].includes(src.component);
    if(src.audio&&src.content?.asset?.kind==='audio'){
      const slot=src.content.asset,path=contentValue(values,n,'asset');
      n.mediaDuration=slot.options.find(o=>o.path===path)?.duration??(path===slot.default?src.mediaDuration:undefined);
    }
    if(visualSlot(src)){
      const path=contentValue(values,n,'asset');
      const option=src.content.asset.options.find(o=>o.path===path);
      const kind=option?.kind??src.content.asset.kind;
      if(native||kind!==src.content.asset.kind){
        n.mediaKind=kind;
        if(native||kind==='image')n.component=kind==='video'?'Video':'Artwork';
        if(!native){
          n.mediaOverride=true;
          if(kind==='video')props.volume??=100;
        }
        if(option?.duration||path!==src.content.asset.default)n.mediaDuration=option?.duration;
        if(kind==='video'&&option?.duration)n.holdAfter=option.duration;
        if(kind==='video'&&(src.component==='Artwork'||n.mediaOverride||n.holdAfter))props.trimBefore??=0;
      }else if(e.crop){
        // Keep the replacement crop in edits, out of the original painter.
        delete n.crop;
      }
    }
    for(const key of ['animation','timeMode','sync']){
      if(Object.hasOwn(e,key))check(scene.animationVersion===1,'请先迁移工程以启用动画接口');
      if(scene.animationVersion===1 && n[key]!==undefined){
        check(fields[key](n[key]) && (key==='sync'?n.audio&&(src.anchor||independent)&&frame(n.from)&&frame(n.to):!n.audio),
          `动画参数无效 ${id} / ${key}`);
      }
    }
    nodes.set(id,n);
    if(!children.has(n.parentId)) children.set(n.parentId,[]);
    children.get(n.parentId).push(n);
  }
  scene.objects.forEach((n,i)=>add(n.id,n,i));
  for(const [id,e] of Object.entries(edits))if(!base.has(id))add(id,e.source?base.get(e.source):e.group&&e.pivot&&{id,component:'Group',group:true,pivot:e.pivot,scalable:true,name:'预合成'},nodes.size);
  const all=[];
  function visit(parent,depth){
    check(depth<100,'嵌套图层过深');
    const list=children.get(parent?.id)??[];
    check(!list.length||!parent||parent.group,'父级必须是组');
    for(const n of list.sort((a,b)=>a.order-b.order)){
      n.depth=depth;
      n.offset=(parent?.offset??0)+(n.shift??0);
      n.start=(n.in??n.from??0)+n.offset;
      n.end=(n.out??(n.visual?n.visualTo:undefined)??n.to??duration)+n.offset;
      check(n.end>n.start,`出点必须晚于入点 ${n.id}`);
      n.cutIn=Math.max(parent?.cutIn??0,n.start);
      n.cutOut=Math.min(parent?.cutOut??duration,n.end);
      n.disabled=!!(n.locked||parent?.disabled);
      n.removed=!!(n.deleted||parent?.removed);
      n.invisible=!!(n.hidden||parent?.invisible||n.removed);
      all.push(n);visit(n,depth+1);
    }
  }
  visit(undefined,0);
  check(nodes.size===all.length,'存在循环或找不到图层父级');
  const ancestors=n=>{const a=[];while(n?.parentId){n=nodes.get(n.parentId);a.push(n)}return a};
  const roots=ids=>all.filter(n=>ids.includes(n.id)&&!ancestors(n).some(p=>ids.includes(p.id)));
  const linkAnchors=new Map();
  for(const n of all)if(n.link&&!n.related&&!n.removed){
    const key=`${n.batch??''}/${n.link}`;
    if(!linkAnchors.has(key)||n.anchorRole==='primary')linkAnchors.set(key,n);
  }
  const sourceIndex=new Map();
  for(const n of all)sourceIndex.set(`${n.batch??''}/${n.source}`,n);
  const events=new Map(scene.timing?.events?.map(e=>[e.id,e]));
  const visited=new Set(),visiting=new Set();
  function timing(n){
    if(visited.has(n.id))return;
    check(!visiting.has(n.id),'图层时间关联存在循环');visiting.add(n.id);
    const parent=nodes.get(n.parentId);
    if(parent)timing(parent);
    // An explicitly bound cue must never jump to a sibling when its owner disappears.
    const bound=!!(n.audio&&n.link&&n.related&&n.anchor);
    let anchor;
    if(n.link&&n.related){
      anchor=sourceIndex.get(`${n.batch??''}/${n.anchor}`);
      if(!bound&&(!anchor||anchor.removed))anchor=linkAnchors.get(`${n.batch??''}/${n.link}`);
    }
    if(anchor)timing(anchor);
    const parentOffset=parent?.offset??0,linkOffset=anchor?.offset??0;
    const lineage=ancestors(n),shared=anchor&&ancestors(anchor).find(p=>lineage.some(a=>a.id===p.id));
    n.offset=parentOffset+(n.shift??0)+(anchor&&!lineage.some(p=>p.id===anchor.id)?linkOffset-(shared?.offset??0):0);
    // Timed custom sounds share the action clock too. In migrated source
    // clips, retain the legacy component's event handling until opted in.
    const timedCue=scene.animationVersion===1&&frame(n.from)&&frame(n.to)&&
      (n.sync||anchor?.clock?.mode!=='source'||scene.defaultTimeMode!=='source');
    if(bound&&anchor&&(n.component==='AgentSfx'||timedCue)){
      const event=events.get(n.eventId??anchor.eventId);
      const delta=event?eventFrame(values,event,event.legacyKey?values.landings?.[event.legacyKey]:0)-event.base:0;
      if(scene.animationVersion===1&&anchor.clock){
        n.offset+=cueOffset(n,anchor,delta)-anchor.offset;
        if(anchor.clock.mode==='loop'&&(!n.sync||n.sync==='action'||(n.sync==='exit'&&anchor.clock.exit)))n.period=anchor.clock.span;
      }else n.offset+=delta;
    }
    n.start=(n.in??n.from??0)+n.offset;
    n.end=(n.out??(n.visual?n.visualTo:undefined)??n.to??duration)+n.offset;
    n.cutIn=Math.max(parent?.cutIn??0,n.start);n.cutOut=Math.min(parent?.cutOut??duration,n.end);
    if(scene.animationVersion===1&&!n.audio)setClock(n,parent,duration,scene.defaultTimeMode);
    if(bound){
      n.removed=!!(n.removed||!anchor||anchor.removed);
      if(anchor){
        // A loop covering its owner should continue when that owner is
        // extended. Preserve a manually trimmed end and short accent clips.
        if(n.component==='Music'&&n.props.loop&&n.sync==='start'&&n.out==null&&
           n.from===anchor.from&&n.to===anchor.to&&anchor.cutOut>n.end){
          n.end=anchor.cutOut;
          n.cutOut=Math.min(parent?.cutOut??duration,n.end);
        }
        n.cutIn=Math.max(n.cutIn,anchor.cutIn);
        n.cutOut=Math.min(n.cutOut,anchor.cutOut);
        if(scene.animationVersion===1&&n.period){
          n.repeatIn=Math.max(parent?.cutIn??0,anchor.cutIn);
          n.repeatOut=Math.min(parent?.cutOut??duration,anchor.cutOut);
          n.cutOut=Math.min(n.cutOut,n.start+n.period);
        }
      }
    }
    n.invisible=!!(n.hidden||parent?.invisible||n.removed||anchor?.invisible);
    n.anchorId=anchor?.id;
    visited.add(n.id);visiting.delete(n.id);
  }
  for(const n of all)timing(n);
  return {all,nodes,children,ancestors,roots,duration,fps:scene.fps,animationVersion:scene.animationVersion};
}
const bez=(a,b,x)=>3*(1-x)**2*x*a+3*(1-x)*x*x*b+x**3;
function curveParameter(t,ease){
  if(t<=0||t>=1)return t;
  let lo=0,hi=1;
  for(let i=0;i<36;i++){
    const x=(lo+hi)/2;
    if(bez(ease[0],ease[2],x)<t)lo=x;else hi=x;
  }
  return (lo+hi)/2;
}
export function interpolateCurve(t,ease){
  if(Array.isArray(ease))return bez(ease[1],ease[3],curveParameter(t,ease));
  return ease==='hold'?0:ease==='smooth'?t*t*(3-2*t):ease==='in'?t*t:ease==='out'?t*(2-t):t;
}
export function sampleLayer(n,values,f,time=undefined){
  const [x,y]=positionOffset(values.positions,n.id);
  if(!n.keys?.length)return {x,y,scale:scalePercent(values,n.id),scaleX:scaleAxisPercent(values,n.id,'x'),scaleY:scaleAxisPercent(values,n.id,'y'),opacity:n.opacity??100};
  time??=sourceTime(n,f);
  // Validated keys are strictly increasing. Random seeks need no cursor.
  let i=0,end=n.keys.length;
  while(i<end){
    const mid=(i+end)>>>1;
    if(n.keys[mid].f>time)end=mid;
    else i=mid+1;
  }
  if(i===0||i===n.keys.length){
    const k=n.keys[i===0?0:i-1];
    return {...k,scaleX:k.scaleX??k.scale,scaleY:k.scaleY??k.scale};
  }
  const a=n.keys[i-1],b=n.keys[i],u=interpolateCurve((time-a.f)/(b.f-a.f),a.ease);
  return {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,scale:a.scale+(b.scale-a.scale)*u,
    scaleX:(a.scaleX??a.scale)+((b.scaleX??b.scale)-(a.scaleX??a.scale))*u,
    scaleY:(a.scaleY??a.scale)+((b.scaleY??b.scale)-(a.scaleY??a.scale))*u,
    opacity:a.opacity+(b.opacity-a.opacity)*u};
}
// The full graph is validated first. Restrict per-frame calculations only,
// retaining parents, anchors, copies' sources and the original tree order.
export function frameSubset(graph,ids){
  const needed=new Set(ids);
  for(const id of needed){
    const n=graph.nodes.get(id);
    if(!n)throw Error('找不到关联图层 '+id);
    for(const key of [n.parentId,n.anchorId,n.source])if(key)needed.add(key);
  }
  return {...graph,all:graph.all.filter(n=>needed.has(n.id))};
}
export function effectSegment(keys,p){
  let left=1,right=keys.length-1;
  while(left<right){
    const mid=(left+right)>>>1;
    if(keys[mid].t<p)left=mid+1;
    else right=mid;
  }
  const a=keys[right-1],b=keys[right];
  return [a,b,p>=b.t?1:interpolateCurve((p-a.t)/(b.t-a.t),a.ease)];
}
// Optional dynamic pivots are evaluated at each instance's source frame.
export function layerFrame(graph,values,f,solo=[],pivot){
  const positions={},scales={},scalesX={},scalesY={},active=new Set(solo.filter(id=>graph.nodes.has(id)));
  let rotations;
  const rows=graph.all.map(original=>{
    const n=graph.animationVersion===1&&original.repeatOut!==undefined?cueAt(original,f):original;
    const time=sourceTime(n,f),s=sampleLayer(n,values,f,time);
    const motion=hasClock(n)?animationState(n,f,time):null;
    positions[n.id]=[s.x,s.y]; scales[n.id]=s.scale*(motion?.scale??1);
    scalesX[n.id]=s.scaleX*(motion?.scale??1);scalesY[n.id]=s.scaleY*(motion?.scale??1);
    const row={...n,time,alpha:s.opacity/100*(motion?.opacity??1)};
    if(n.group&&n.effects)for(const effect of n.effects){
      if(!effect.orbit||effect.disabled)continue;
      const elapsed=((f-n.cutIn)/graph.fps-effect.delay)/effect.duration;
      if(elapsed<0)continue;
      const [a,b,u]=effectSegment(effect.keys,effect.loop?elapsed%1:Math.min(1,elapsed));
      rotations??=new Map();
      rotations.set(n.id,(rotations.get(n.id)??0)+effect.strength*(a.rotate+(b.rotate-a.rotate)*u));
    }
    if(motion)row.motion=motion;
    row.pivot=pivot?.(motion?row:n,time)??n.pivot;
    return row;
  });
  const transforms=resolveTransforms(rows,{positions,scales,scalesX,scalesY,rotations});
  const nodes=new Map(),gain=new Map();
  for(const n of rows){
    const parent=nodes.get(n.parentId);
    n.tr=transforms.get(n.id);
    // Visual fades do not mute the first audio attack. Manual opacity and
    // volume keyframes still affect both the group and its audio descendants.
    if(hasClock(n)&&n.group)gain.set(n.id,sampleLayer(n,values,f).opacity/100*(gain.get(n.parentId)??1));
    n.alpha*=(n.audio?gain.get(n.parentId):undefined)??parent?.alpha??1;
    const owner=n.audio&&graph.nodes.get(n.anchorId);
    n.isolated=!active.size||active.has(n.id)||!!parent?.isolated||
      !!(owner&&(active.has(owner.id)||graph.ancestors(owner).some(p=>active.has(p.id))));
    n.visible=n.isolated&&!n.invisible&&f>=n.cutIn&&f<n.cutOut&&n.alpha>0&&(n.audio||n.tr.scale>0);
    nodes.set(n.id,n);
  }
  return {rows,nodes};
}
export function subscribeIsolation(listener){
  const fn=()=>listener(window.__agentIsolation??[]);
  window.addEventListener('vidbricks:isolate',fn);fn();
  return ()=>window.removeEventListener('vidbricks:isolate',fn);
}
// All pose channels share the easing between two keys. A new key must
// split the old curve, or an opacity edit also changes position and scale.
function insertPose(keys,index,pose){
  const a=keys[index-1],b=keys[index];
  if(a.ease==='hold'||a.ease==='linear')return [...keys,{...pose,ease:a.ease}];
  const curve=Array.isArray(a.ease)?a.ease:[1/3,a.ease==='out'?2/3:0,2/3,a.ease==='in'?1/3:1];
  const parameter=f=>curveParameter((f-a.f)/(b.f-a.f),curve);
  const out=keys.filter(k=>k!==a);
  function segment(start,end){
    const u=parameter(start.f),v=parameter(end.f);
    const ease=[];
    for(const i of [0,1]){
      const p=curve[i],q=curve[i+2];
      const slope=t=>p*(1-t)**2+2*(q-p)*t*(1-t)+(1-q)*t*t;
      const scale=(v-u)/(bez(p,q,v)-bez(p,q,u));
      ease[i]=slope(u)*scale;
      ease[i+2]=1-slope(v)*scale;
    }
    if(ease.every(x=>number(x,-1e-9,1+1e-9))){
      out.push({...start,ease:ease.map(x=>Math.max(0,Math.min(1,x)))});
      return;
    }
    // Crossed handles can put a normalized control outside [0,1].
    // Subdivide just that span until representable or one frame long.
    if(end.f-start.f<=1){out.push({...start,ease:'linear'});return;}
    const f=Math.floor((start.f+end.f)/2);
    const t=parameter(f),progress=bez(curve[1],curve[3],t);
    const mid={f};
    for(const key of Object.keys(limits)){
      if((key==='scaleX'||key==='scaleY')&&a[key]===undefined&&b[key]===undefined)continue;
      const av=a[key]??a.scale,bv=b[key]??b.scale;
      mid[key]=av+(bv-av)*progress;
    }
    segment(start,mid);segment(mid,end);
  }
  segment(a,pose);segment(pose,b);
  return out;
}

export function changePose(values,scene,n,frame,patch){
  const pose={...sampleLayer(n,values,frame),...patch};
  if(Object.hasOwn(patch,'scale')&&patch.scaleX===undefined&&patch.scaleY===undefined)
    pose.scaleX=pose.scaleY=pose.scale;
  if(patch.scaleX!==undefined)pose.scaleX=patch.scaleX;
  if(patch.scaleY!==undefined)pose.scaleY=patch.scaleY;
  if(!Object.hasOwn(patch,'scale')&&!Object.hasOwn(patch,'scaleX')&&!Object.hasOwn(patch,'scaleY')&&
     !n.keys?.some(key=>key.scaleX!==undefined||key.scaleY!==undefined)){
    delete pose.scaleX;delete pose.scaleY;
  }
  // Imported tracks may contain fractional values. Editing one channel
  // must not quantize any of the others.
  for(const [k,[min,max]] of Object.entries(limits)){
    if(!Object.hasOwn(patch,k))continue;
    pose[k]=Math.min(max,Math.max(min,pose[k]));
  }
  if(n.keys?.length||patch.ease){
    const f=sourceTime(n,frame),track=n.keys??[];
    const index=track.findIndex(k=>k.f>=f);
    const existing=track[index]?.f===f?track[index]:undefined;
    const keys=index>0&&!existing&&patch.ease===undefined?
      insertPose(track,index,{...pose,f}):
      [...track.filter(k=>k.f!==f),{...pose,f,ease:patch.ease??existing?.ease??'linear'}];
    return editLayers(scene,values,{[n.id]:{keys:keys.sort((a,b)=>a.f-b.f)}});
  }
  const scales={...values.scales},scalesX={...values.scalesX},scalesY={...values.scalesY};
  if(pose.scale===100)delete scales[n.id];else scales[n.id]=pose.scale;
  if(pose.scaleX!==undefined){if(pose.scaleX===pose.scale)delete scalesX[n.id];else scalesX[n.id]=pose.scaleX;}
  if(pose.scaleY!==undefined){if(pose.scaleY===pose.scale)delete scalesY[n.id];else scalesY[n.id]=pose.scaleY;}
  const next={...values,positions:{...values.positions,[n.id]:[pose.x,pose.y]},scales};
  if(Object.keys(scalesX).length||values.scalesX!==undefined)next.scalesX=scalesX;
  if(Object.keys(scalesY).length||values.scalesY!==undefined)next.scalesY=scalesY;
  return patch.opacity===undefined?next:editLayers(scene,next,{[n.id]:{opacity:pose.opacity}});
}

// A custom component is stored as a Group root with vb-part-* family and
// separate vb-slot-* child families. Transform actions target that root so a
// canvas drag never moves only one internal slot.
export function componentRoot(graph,n){
  if(!n)return n;
  return [n,...graph.ancestors(n)].find(row=>row.component==='Group'&&/^(vb-part|vb-free)-/.test(row.family??''))??n;
}

export function componentTransformRoots(graph,ids){
  const roots=new Map();
  for(const id of ids??[]){
    const row=graph.nodes.get(id),root=componentRoot(graph,row);
    if(root&&!root.removed)roots.set(root.id,root);
  }
  return [...roots.values()];
}

function scaleTrackByRatio(values,scene,n,ratioX,ratioY=ratioX){
  if(!Number.isFinite(ratioX)||!Number.isFinite(ratioY)||ratioX<0||ratioY<0)throw Error('缩放比例无效');
  if(n.keys?.length){
    const keys=n.keys.map(key=>{
      const scale=key.scale*(ratioX===ratioY?ratioX:1);
      const scaleX=(key.scaleX??key.scale)*ratioX,scaleY=(key.scaleY??key.scale)*ratioY;
      if(!Number.isFinite(scale)||scale<limits.scale[0]||scale>limits.scale[1])
        throw Error(`缩放会超出 ${n.name} 的 0–400% 范围`);
      if(!Number.isFinite(scaleX)||scaleX<limits.scaleX[0]||scaleX>limits.scaleX[1]||!Number.isFinite(scaleY)||scaleY<limits.scaleY[0]||scaleY>limits.scaleY[1])
        throw Error(`宽高缩放会超出 ${n.name} 的 0–400% 范围`);
      return {...key,scale,scaleX,scaleY};
    });
    return editLayers(scene,values,{[n.id]:{keys}});
  }
  const scale=scalePercent(values,n.id)*(ratioX===ratioY?ratioX:1);
  const scaleX=scaleAxisPercent(values,n.id,'x')*ratioX,scaleY=scaleAxisPercent(values,n.id,'y')*ratioY;
  if(!Number.isFinite(scale)||scale<limits.scale[0]||scale>limits.scale[1])
    throw Error(`缩放会超出 ${n.name} 的 0–400% 范围`);
  if(!Number.isFinite(scaleX)||scaleX<limits.scaleX[0]||scaleX>limits.scaleX[1]||!Number.isFinite(scaleY)||scaleY<limits.scaleY[0]||scaleY>limits.scaleY[1])
    throw Error(`宽高缩放会超出 ${n.name} 的 0–400% 范围`);
  const scales={...values.scales},scalesX={...values.scalesX},scalesY={...values.scalesY};
  if(scale===100)delete scales[n.id];else scales[n.id]=scale;
  if(scaleX===scale)delete scalesX[n.id];else scalesX[n.id]=scaleX;
  if(scaleY===scale)delete scalesY[n.id];else scalesY[n.id]=scaleY;
  return {...values,scales,scalesX,scalesY};
}

// Apply the requested visible scale to an instance for its complete track.
// Existing keyframe differences stay intact because the same ratio is used
// for every key instead of replacing the current frame only.
export function scaleWholeTrack(values,scene,n,frame,target){
  if(!n?.scalable)throw Error(`对象不支持该缩放：${n?.id??''}`);
  if(!Number.isFinite(target)||target<limits.scale[0]||target>limits.scale[1])
    throw Error('缩放应在 0–400% 之间');
  const current=sampleLayer(n,values,frame).scale;
  if(current===0)return changePose(values,scene,n,frame,{scale:target});
  if(!Number.isFinite(current)||current<0)throw Error('当前缩放无效');
  return scaleTrackByRatio(values,scene,n,target/current);
}

export function scaleWholeTrackAxis(values,scene,n,frame,axis,target){
  if(!n?.scalable)throw Error(`对象不支持该缩放：${n?.id??''}`);
  const key=axis==='x'?'scaleX':axis==='y'?'scaleY':undefined;
  if(!key||!Number.isFinite(target)||target<limits[key][0]||target>limits[key][1])throw Error('宽高缩放应在 0–400% 之间');
  const current=sampleLayer(n,values,frame)[key];
  if(current===0)return changePose(values,scene,n,frame,{[key]:target});
  if(!Number.isFinite(current)||current<0)throw Error('当前宽高缩放无效');
  return scaleTrackByRatio(values,scene,n,axis==='x'?target/current:1,axis==='y'?target/current:1);
}

// Scale every root instance in one component family. Descendant slots inherit
// the root transform, so they are deliberately excluded to avoid double scale.
export function scaleComponentFamily(values,scene,family,frame,target,referenceId){
  const graph=layerGraph(scene,values);
  const members=graph.all.filter(n=>n.family===family&&!n.removed);
  if(!members.length)throw Error(`找不到可编辑的共享组件 ${family}`);
  if(members.some(n=>n.disabled))throw Error('共享组件含锁定实例');
  const roots=members.filter(n=>!graph.ancestors(n).some(parent=>parent.family===family));
  const reference=roots.find(n=>n.id===referenceId)??roots[0];
  if(!reference?.scalable)throw Error(`共享组件不支持缩放：${family}`);
  if(!Number.isFinite(target)||target<limits.scale[0]||target>limits.scale[1])
    throw Error('组件缩放应在 0–400% 之间');
  const current=sampleLayer(reference,values,frame).scale;
  if(current===0)return roots.reduce((next,n)=>scaleWholeTrack(next,scene,n,frame,target),values);
  if(!Number.isFinite(current)||current<0)throw Error('当前组件缩放无效');
  const ratio=target/current;
  let next=values;
  for(const member of roots){
    if(!member.scalable)throw Error(`共享组件成员不支持缩放：${member.id}`);
    next=scaleTrackByRatio(next,scene,member,ratio);
  }
  return next;
}

export function scaleComponentFamilyAxis(values,scene,family,frame,axis,target,referenceId){
  const graph=layerGraph(scene,values),members=graph.all.filter(n=>n.family===family&&!n.removed);
  if(!members.length)throw Error(`找不到可编辑的共享组件 ${family}`);
  if(members.some(n=>n.disabled))throw Error('共享组件含锁定实例');
  const key=axis==='x'?'scaleX':axis==='y'?'scaleY':undefined;
  if(!key||!Number.isFinite(target)||target<limits[key][0]||target>limits[key][1])throw Error('组件宽高缩放应在 0–400% 之间');
  const roots=members.filter(n=>!graph.ancestors(n).some(parent=>parent.family===family));
  const reference=roots.find(n=>n.id===referenceId)??roots[0];
  if(!reference?.scalable)throw Error(`共享组件不支持缩放：${family}`);
  if(roots.some(n=>!n.scalable))throw Error(`共享组件成员不支持缩放：${family}`);
  const current=sampleLayer(reference,values,frame)[key];
  if(current===0)return roots.reduce((next,n)=>scaleWholeTrackAxis(next,scene,n,frame,axis,target),values);
  if(!Number.isFinite(current)||current<0)throw Error('当前组件宽高缩放无效');
  const ratio=target/current;let next=values;
  for(const member of roots)next=scaleTrackByRatio(next,scene,member,axis==='x'?ratio:1,axis==='y'?ratio:1);
  return next;
}
const uid=()=>`i-${crypto.randomUUID()}`;
// Logical membership is independent of the render tree, layer order and media.
export function editMembers(graph,id){
  const row=graph.nodes.get(id);
  return row?.editGroup?[...graph.all.filter(n=>!n.removed&&n.id!==id&&n.editGroup===row.editGroup).map(n=>n.id),id]:[id];
}
export function setEditGroup(scene,values,ids,join){
  const graph=layerGraph(scene,values),members=[...new Set(ids)];
  check(members.length>=(join?2:1)&&members.every(id=>{
    const n=graph.nodes.get(id);return n&&!n.removed&&!n.disabled;
  }),'请选择可编辑图层，关联至少需要两层');
  const editGroup=join?uid():null;
  return editLayers(scene,values,Object.fromEntries(members.map(id=>[id,{editGroup}])));
}
export function shiftSelection(scene,values,ids,delta){
  check(frame(delta),'移时需要整数帧');
  const graph=layerGraph(scene,values),roots=graph.roots(ids),selected=new Set(roots.map(n=>n.id));
  const changes={};
  for(const n of roots){
    check(!n.disabled&&!n.removed,'请先解锁图层');
    const anchor=graph.nodes.get(n.anchorId);
    if(anchor&&[anchor,...graph.ancestors(anchor)].some(a=>selected.has(a.id)))continue;
    changes[n.id]={shift:(n.shift??0)+delta};
  }
  return editLayers(scene,values,changes);
}
export function translateSelection(scene,values,graph,ids,frame,dx,dy){
  const rows=layerFrame(graph,values,frame).nodes,keys={},positions={...values.positions};
  const roots=graph.roots(componentTransformRoots(graph,ids).map(n=>n.id));
  for(const n of roots){
    if(n.audio)continue;
    check(!n.disabled,'请先解锁关联图层');
    const [x,y]=parentDelta(rows.get(n.id).tr,dx,dy);
    const move=pose=>{
      const point={...pose,x:pose.x+x,y:pose.y+y};
      check(number(point.x,...limits.x)&&number(point.y,...limits.y),'整体移动将超出位置范围 '+n.id);
      return point;
    };
    if(n.keys?.length)keys[n.id]={keys:n.keys.map(move)};
    else{
      const p=move(sampleLayer(n,values,frame));positions[n.id]=[p.x,p.y];
    }
  }
  return editLayers(scene,{...values,positions},keys);
}
export function groupLayers(scene,values,ids){
  const graph=layerGraph(scene,values),rows=graph.roots(ids);
  check(rows.length&&rows.every(n=>!n.disabled&&n.parentId===rows[0].parentId),'请选择同级未锁定的图层');
  const id=uid(),pivot=[0,1].map(i=>Math.round(rows.reduce((sum,n)=>sum+n.pivot[i],0)/rows.length));
  const edits={[id]:{name:'预合成',parentId:rows[0].parentId??null,group:true,pivot,order:rows[0].order}};
  for(const n of rows)edits[n.id]={parentId:id};
  return {values:editLayers(scene,values,edits),ids:[id]};
}
export function duplicateLayers(scene,values,ids,{full=false,detached=false,source=values,subtree}={}){
  const graph=layerGraph(scene,source),root=graph.roots(ids);
  check(root.length&&root.every(n=>!n.removed&&!n.disabled),'请选择未锁定的图层');
  const editGroups=new Map();
  const selected=new Set(root.map(n=>n.id));
  // A component owns its nested cues. A visual-only request can opt out,
  // and only a full animation copy reaches outside for linked siblings.
  const complete=full||(subtree??(detached||root.some(n=>n.group&&n.family.startsWith('vb-part-'))));
  const owners=new Set();
  for(const n of graph.all)if(!n.removed&&(selected.has(n.id)||owners.has(n.parentId)))owners.add(n.id);
  if(full){
    const links=new Set(graph.all.filter(n=>owners.has(n.id)&&n.link).map(n=>`${n.batch??''}/${n.link}`));
    for(const n of graph.all)if(!n.removed&&n.related&&links.has(`${n.batch??''}/${n.link}`)&&
      (!n.audio||!n.anchor||owners.has(n.anchorId)))selected.add(n.id);
  }
  const mapping=new Map(),families=new Map(),batches=new Map(),changes={};
  const next={...values,positions:{...values.positions},scales:{...values.scales},scalesX:{...values.scalesX},scalesY:{...values.scalesY},content:{...values.content}};
  const data=layerData(scene,source),components={...layerData(scene,values).components};
  for(const n of graph.all){
    if(n.removed||(!selected.has(n.id)&&!mapping.has(n.parentId)))continue;
    if(!complete&&n.related&&n.audio&&!selected.has(n.id))continue;
    const id=uid(),parent=mapping.get(n.parentId),e=data.edits[n.id]??{};
    mapping.set(n.id,id);
    // A selection can contain both the original and a prior full copy.
    if(!batches.has(n.batch))batches.set(n.batch,uid());
    const batch=batches.get(n.batch);
    const family=detached?(families.get(n.family)??uid()):n.family;
    if(detached){families.set(n.family,family);components[family]={...data.components[n.family]}}
    const linked=full||complete&&!!parent;
    changes[id]={...e,...(n.component==='Group'&&e.group&&!e.source?{group:true,pivot:n.pivot}:{source:n.source}),family,
      name:parent?n.name:`${n.name} 副本`,parentId:parent??n.parentId??null,order:n.order+(parent?0:0.001),batch,
      visual:linked?!!n.visual:!!(n.visual||n.link),link:linked?n.link??null:null,locked:parent?!!n.locked:false};
    if(n.editGroup){
      if(!editGroups.has(n.editGroup))editGroups.set(n.editGroup,uid());
      changes[id].editGroup=editGroups.get(n.editGroup);
    }
    // Copying a cue on its own keeps its current playhead without a missing owner.
    if(n.anchorId&&(!linked||!owners.has(n.anchorId))){
      changes[id].link=null;
      changes[id].shift=n.offset-(graph.nodes.get(n.parentId)?.offset??0);
    }
    const offset=parent||n.audio||full&&n.related?0:24;
    next.positions[id]=positionOffset(source.positions,n.id).map(v=>Math.min(4096,v+offset));
    if(n.keys?.length&&offset){
      if(e.keys)changes[id].keys=shiftedKeys(e.keys,offset);
      else changes[id].copyOffset=Math.min(4096,(e.copyOffset??0)+offset);
    }
    if(source.scales?.[n.id])next.scales[id]=source.scales[n.id];
    if(source.scalesX?.[n.id])next.scalesX[id]=source.scalesX[n.id];
    if(source.scalesY?.[n.id])next.scalesY[id]=source.scalesY[n.id];
    if(source.content?.[n.id])next.content[id]=source.content[n.id];
  }
  if(!Object.keys(next.content).length)delete next.content;
  return {values:editLayers(scene,next,changes,components),ids:root.map(n=>mapping.get(n.id))};
}

// Store back-to-front paint indices. Only the tree reverses this order.
export function arrangeLayers(scene, values, ids, action, targetId, {frame: at=0,inheritTime=false,pivot}={}) {
  const graph = layerGraph(scene, values);
  const roots = graph.roots(ids);
  const moving = new Set(roots.map(n => n.id));
  const parent = roots[0]?.parentId;
  check(roots.length && ids.every(id => graph.nodes.has(id)) &&
    roots.every(n => !n.disabled && !n.removed && n.parentId === parent), '请选择同级未锁定的图层');
  const target = graph.nodes.get(targetId);
  let dest = parent;
  if (['above','below','inside'].includes(action)) {
    check(target && !target.removed && !target.disabled, '目标图层不可用');
    check(![target,...graph.ancestors(target)].some(n => moving.has(n.id)), '不能放入自身或子层');
    if (action === 'inside') check(target.group, '目标必须是组');
    dest = action === 'inside' ? target.id : target.parentId;
  } else if (action === 'out') {
    check(parent, '已经位于根级');
    dest = graph.nodes.get(parent).parentId;
  } else check(['front','back','up','down'].includes(action), '未知层级操作');
  const siblings = graph.children.get(dest) ?? [];
  const list = siblings.filter(n => !moving.has(n.id) && !n.removed);
  if (action === 'up' || action === 'down') {
    const order = siblings.filter(n => !n.removed);
    if (action === 'down') order.reverse();
    for (let i=order.length-2; i>=0; i--) {
      if (moving.has(order[i].id) && !moving.has(order[i+1].id)) [order[i],order[i+1]]=[order[i+1],order[i]];
    }
    if (action === 'down') order.reverse();
    list.splice(0,list.length,...order);
  } else {
    let i = action === 'back' ? 0 : list.length;
    if (action === 'above' || action === 'below') i = list.indexOf(target) + Number(action === 'above');
    if (action === 'out') i = list.indexOf(graph.nodes.get(parent))+1;
    list.splice(i,0,...roots);
  }
  const changes = {};
  list.forEach((n,order) => {
    if (n.order !== order) changes[n.id]={order};
    if (moving.has(n.id) && parent !== dest) changes[n.id]={...changes[n.id],parentId:dest??null};
  });
  if (!Object.keys(changes).length) return values;
  let next=editLayers(scene,values,changes);
  let after=layerGraph(scene,next);
  if(parent===dest)return next;
  // Preserve source time independently of parent trimming and linked events.
  if(!inheritTime){
    const shifts={};
    for(const n of roots){
      const delta=n.offset-after.nodes.get(n.id).offset;
      if(delta)shifts[n.id]={shift:(n.shift??0)+delta};
    }
    next=editLayers(scene,next,shifts);
    after=layerGraph(scene,next);
  }
  const old=layerFrame(graph,values,at,[],pivot).nodes;
  const current=layerFrame(after,next,at,[],pivot).nodes;
  for(const n of roots){
    if(n.audio)continue;
    const src=old.get(n.id),dst=current.get(n.id);
    const pose=sampleLayer(n,values,at);
    const ratio=src.tr.parentScale/dst.tr.parentScale;
    const [dx,dy]=parentDelta(dst.tr,src.tr.pivot[0]-dst.tr.pivot[0],src.tr.pivot[1]-dst.tr.pivot[1]);
    const angle=(src.tr.parentAngle??0)-(dst.tr.parentAngle??0);
    const convert=k=>{
      const [x,y]=rotateVector(k.x-pose.x,k.y-pose.y,angle);
      const v={...k,x:pose.x+dx+x*ratio,y:pose.y+dy+y*ratio,scale:k.scale*ratio};
      for(const key of ['scaleX','scaleY'])if(k[key]!==undefined)v[key]=k[key]*ratio;
      for(const key of ['x','y','scale','scaleX','scaleY']){
        if(v[key]===undefined)continue;
        if(Math.abs(v[key]-Math.round(v[key]))<1e-8)v[key]=Math.round(v[key]);
        check(number(v[key],...limits[key]),'保持画面位置需要超出变换范围，请先调整父组缩放');
      }
      return v;
    };
    const local=sourceTime(dst,at);
    if(n.keys?.length){
      const keys=n.keys.map(convert);
      if(inheritTime&&dst.offset!==n.offset){
        const i=keys.findIndex(k=>k.f===local);
        const anchor={...convert(pose),f:local,ease:keys[i]?.ease??'linear'};
        if(i>=0)keys[i]=anchor;else keys.push(anchor);
        keys.sort((a,b)=>a.f-b.f);
      }
      next=editLayers(scene,next,{[n.id]:{keys}});
    }else{
      next=changePose(next,scene,dst,at,convert(pose));
    }
  }
  layerGraph(scene,next);
  return next;
}
