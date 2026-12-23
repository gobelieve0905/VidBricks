import {sampleLayer,sourceTime,animationState} from '../../src/layers.mjs';
import {ui} from '../../src/language.mjs';
import {contentValue} from '../../src/content.mjs';
import {eventFrame} from '../../src/timing.mjs';

export const axes=['x','y','scale','scaleX','scaleY','opacity'];
const error=(a,b)=>Math.max(Math.hypot(a.x-b.x,a.y-b.y),Math.abs(a.scale-b.scale),Math.abs((a.scaleX??a.scale)-(b.scaleX??b.scale)),Math.abs((a.scaleY??a.scale)-(b.scaleY??b.scale)),Math.abs(a.opacity-b.opacity));
const pose=(f,p,ease='linear')=>({f,x:p.x,y:p.y,scale:p.scale,scaleX:p.scaleX??p.scale,scaleY:p.scaleY??p.scale,opacity:p.opacity,ease});
const at=(n,values,t)=>sampleLayer(n,values,t,t);

// Iterative subdivision, bounded even for adversarial zig-zags. After the
// comparison budget runs out retain dense spans rather than lose precision.
export function compress(samples,pins,tolerance){
  const keep=new Set([0,samples.length-1]);
  samples.forEach((p,i)=>{if(pins.has(p.f))keep.add(i);});
  const cuts=[...keep].sort((a,b)=>a-b);
  const stack=cuts.slice(1).map((end,i)=>[cuts[i],end]);
  let budget=samples.length*32;
  while(stack.length){
    const [lo,hi]=stack.pop(),a=samples[lo],b=samples[hi];
    if(hi<=lo+1)continue;
    let worst=tolerance,split;
    if((budget-=hi-lo)<0){
      for(let j=lo+1;j<hi;j++)keep.add(j);
      continue;
    }
    const segment={keys:[a,b]};
    for(let i=lo+1;i<hi;i++){
      const d=error(samples[i],at(segment,{},samples[i].f));
      if(d>worst){worst=d;split=i;}
    }
    if(split!==undefined){keep.add(split);stack.push([lo,split],[split,hi]);}
  }
  const keys=samples.filter((_,i)=>keep.has(i));
  let maxError=0;
  for(const sample of samples)maxError=Math.max(maxError,error(sample,at({keys},{},sample.f)));
  if(!Number.isFinite(maxError)||maxError>tolerance+1e-7)throw Error('关键帧轨迹误差超过容差，已保留原结果');
  return {keys,maxError};
}
function pinHolds(keys,pins,holds){
  keys?.forEach((k,i)=>{
    const next=keys[i+1];
    if(k.ease==='hold'&&next){
      pins.add(k.f);pins.add(next.f-1);pins.add(next.f);
      holds.add(next.f-1);
    }
  });
}
export function bakeLayer(n,values,scene,range,fields,tolerance,budget){
  const start=Math.max(n.cutIn,range.from),end=Math.min(n.cutOut,range.to);
  if(end<=start)throw Error(n.id+' 在所选范围内没有可采样帧');
  const whole=start===n.cutIn&&end===n.cutOut;
  const boundaries=[];
  if(!['Title','Group','Artwork','Shape'].includes(n.component)||/\.(gif|webp|svg|avif)$/i.test(contentValue(values,n,'asset')??''))
    boundaries.push(ui('动态纹理或形变保留为独立组件，可编辑组件开放的参数','Textures and deformations retain their component controls')+' · '+n.component);
  if(n.effects?.length)boundaries.push(ui('效果保留为可编辑效果栈','Effects remain editable in the effect stack'));
  const transitions=Object.values(n.animation??{});
  const fade=whole&&fields.includes('opacity')&&transitions.length&&transitions.every(e=>e.type.startsWith('fade'))&&
    n.clock?.span===n.clock?.length&&n.clock?.mode==='adaptive'&&!n.group;
  if(transitions.length&&!fade)boundaries.push(ui('入退场保留为独立动画参数','Transitions retain independent parameters'));
  const pins=new Set(),holds=new Set(),times=new Set();
  if((budget.left-=n.cutOut-n.cutIn)<0)throw Error('采样超过 120000 帧，请分批烘焙');
  for(let f=start;f<end;f++)times.add(sourceTime(n,f));
  const ordered=[...times].sort((a,b)=>a-b);
  const lo=ordered[0],hi=ordered.at(-1);
  if(!whole&&n.clock?.mode==='loop')throw Error(n.id+' 循环跨镜头，请改用对象烘焙');
  if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi-lo>=120000)throw Error(n.id+' 源轨道时间范围过大');
  for(const e of scene.timing?.events??[]){
    const f=eventFrame(values,e,values.landings?.[e.legacyKey]);
    for(const t of [f-1,f,f+1])if(t>=start&&t<end)pins.add(sourceTime(n,t));
  }
  pins.add(lo);pins.add(hi);
  pinHolds(n.keys,pins,holds);
  // A shot may split a Bezier segment. Keep its exterior samples exact.
  const first=whole?lo:Math.min(lo,n.keys?.[0]?.f??lo,sourceTime(n,n.cutIn));
  const last=whole?hi:Math.max(hi,n.keys?.at(-1)?.f??hi,sourceTime(n,n.cutOut-1));
  if((budget.left-=Math.max(0,last-first+1-(n.cutOut-n.cutIn)))<0)throw Error(n.id+' 采样过多，请分批烘焙');
  const samples=[];
  for(let t=first;t<=last;t++){
    const p=pose(t,at(n,values,t),holds.has(t)?'hold':'linear');
    if(fade)p.opacity*=animationState(n,n.cutIn+t-lo,t).opacity;
    if(t<lo||t>hi)pins.add(t);
    samples.push(p);
  }
  const result=compress(samples,pins,fields.length===axes.length?tolerance:0);
  return {...result,samples:samples.length,boundaries,whole,lo,hi,patch:{keys:result.keys,...(fade?{animation:{}}:{})}};
}

// A native key carries four channels. Rebuild only the manually owned ones,
// sampling the regenerated channels at the same source ticks.
export function overlayKeys(old,row,edit,mask,values,budget){
  if(!edit?.keys?.length)return edit;
  const previous={...old,...edit};
  const lo=row.from??0,hi=row.to-1;
  if(!Number.isSafeInteger(hi)||hi<lo||(budget.left-=hi-lo+1)<0)throw Error(row.id+' 属性合并超出采样范围');
  const pins=new Set(),holds=new Set();
  pinHolds(row.keys,pins,holds);pinHolds(edit.keys,pins,holds);
  const channels=new Set();
  for(let t=lo;t<=hi;t++){
    const a=at(previous,values,t),b=at(old,values,t);
    for(const k of axes)if(Math.abs(a[k]-b[k])>1e-7&&!mask?.some(m=>(m.fields.includes(k)||['scaleX','scaleY'].includes(k)&&m.fields.includes('scale'))&&t>=m.lo&&t<=m.hi))channels.add(k);
  }
  const samples=[];
  for(let t=lo;t<=hi;t++){
    const p=pose(t,at(row,values,t),holds.has(t)?'hold':'linear'),original=at(previous,values,t);
    for(const k of axes)if(channels.has(k)||mask?.some(m=>(m.fields.includes(k)||['scaleX','scaleY'].includes(k)&&m.fields.includes('scale'))&&t>=m.lo&&t<=m.hi))p[k]=original[k];
    samples.push(p);
  }
  for(const k of edit.keys)pins.add(k.f);
  for(const k of row.keys??[])pins.add(k.f);
  return {...edit,keys:compress(samples,pins,1e-8).keys};
}

// Reconcile edits made at playback speed against the last projection. Keys
// hidden by rounding stay in source time, including the pre-event endpoint.
export function restoreOverride(saved,current,clock,id){
  const projected=clock.keys(saved);
  if(JSON.stringify(projected)===JSON.stringify(current))return saved;
  const original=new Map(saved.map(k=>[k.f,k]));
  const visible=new Map(saved.map(k=>[clock.project(k.f),k.f]));
  const edits=new Map(current.map(k=>[k.f,k]));
  for(const key of projected){
    const replacement=edits.get(key.f),f=visible.get(key.f);
    if(!replacement){
      if(saved.some(k=>k.f!==f&&clock.project(k.f)===key.f))throw Error(id+' 删除的关键帧对应多个原始帧，请回到原速编辑');
      original.delete(f);
    }else original.set(f,{...replacement,f});
    edits.delete(key.f);
  }
  for(const key of edits.values()){
    const f=clock.restore(key.f);
    original.set(f,{...key,f});
  }
  return [...original.values()].sort((a,b)=>a.f-b.f);
}
