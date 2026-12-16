// All public frame ranges are half-open. Only animationVersion 1 scenes opt in.
export const timeModes = {
  adaptive:'自适应停留', stretch:'等比变速', loop:'循环播放',
  hold:'保持末帧', source:'源素材裁剪', custom:'自定义'
};
export const syncModes = {action:'动作帧',start:'入点',exit:'退场开始',end:'末尾对齐'};
export const effects = {
  enter:{fadeIn:'淡入',scaleIn:'放大入场'},
  exit:{fadeOut:'淡出',scaleOut:'缩小退场'}
};
export const isMode=(options,value)=>typeof value==='string'&&Object.hasOwn(options,value);
// Legacy object definitions are open-ended, including custom clock metadata.
const clockTag=Symbol('animation');
export const hasClock=n=>n.clock?.[clockTag]===true;
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
const ratio = (n,d) => clamp(n / Math.max(1,d),0,1);
export function validAnimation(value) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.entries(value).every(([side,e])=>Object.hasOwn(effects,side) && e &&
      isMode(effects[side],e.type) && Number.isSafeInteger(e.duration) &&
      e.duration>0 && e.duration<1e8 && Object.keys(e).every(k=>k==='type'||k==='duration'));
}

// Reserve a shared peak frame even when a clip is shorter than both transitions.
function phases(animation,duration){
  const enter=animation?.enter?.duration??0,exit=animation?.exit?.duration??0;
  const length=Math.max(0,duration-1);
  if(enter+exit<=length)return {enter,exit};
  const head=Math.round(length*enter/(enter+exit));
  return {enter:head,exit:length-head};
}
export function setClock(n,parent,duration,defaultMode){
  const start=Math.max(parent?.clock?.start??0,n.from??0);
  const end=Math.min(parent?.clock?.end??duration,(n.visual?n.visualTo:undefined)??n.to??duration);
  const sharesRange=parent?.clock && start===parent.clock.start && end===parent.clock.end;
  const mode=n.timeMode??(sharesRange?parent.clock.mode:defaultMode??'adaptive');
  // Inherit coincident edges independently. A separately edited edge, source
  // clip or shifted child keeps its own range, still clipped by the parent.
  if(parent?.clock&&mode!=='source'&&mode!=='custom'&&n.offset===parent.offset){
    if(n.out==null&&n.to===parent.clock.end&&parent.cutOut>n.end)n.end=n.cutOut=parent.cutOut;
    if(n.in==null&&n.from===parent.clock.start&&parent.cutIn<n.start)n.start=n.cutIn=parent.cutIn;
  }
  // A full-span child gets the same source playhead, without applying its
  // parent's opacity or scale twice.
  if(sharesRange&&!n.timeMode&&!n.animation&&parent.cutIn===n.cutIn&&parent.cutOut===n.cutOut&&parent.offset===n.offset){
    n.clock=parent.clock;
    return;
  }
  const span=Math.max(1,end-start),length=Math.max(0,n.cutOut-n.cutIn);
  const source=phases(n.animation,span);
  let phase=phases(n.animation,length);
  if(mode==='loop')phase=source;
  if(mode==='stretch'){
    const enter=Math.min(Math.max(0,length-1),Math.ceil(source.enter*length/span));
    const exit=Math.min(Math.max(0,length-1-enter),Math.floor(source.exit*length/span));
    phase={enter,exit};
  }
  // Shortening compresses the middle action; extending adds a hold before
  // the exit. Its event and keyframe maps must be the inverse of this clock.
  const middle=span-source.enter-source.exit;
  const mapped=Math.max(1,Math.min(middle,length-phase.enter-phase.exit));
  n.clock={[clockTag]:true,mode,start,end,span,length,source,middle,mapped,...phase,
    exitStart:(mode==='loop'?n.cutIn+span:n.cutOut)-phase.exit};
}

// Map the first frame reaching a source cue, using the same discrete rounding
// as the image sampler. Audio tails stay at their original playback speed.
export function sourceToFrame(n,time){
  const c=n.clock;
  if(!hasClock(n)||c.mode==='source'||c.mode==='custom')return time+n.offset;
  const t=time-c.start;
  if(c.mode==='stretch')return n.cutIn+Math.ceil(t*c.length/c.span);
  if(c.mode==='adaptive'){
    if(c.source.exit && time>=c.end-c.source.exit)
      return n.cutOut-Math.floor((c.end-time)*c.exit/c.source.exit);
    if(c.source.enter && t<c.source.enter)return n.cutIn+Math.ceil(t*c.enter/c.source.enter);
    return n.cutIn+c.enter+Math.ceil((t-c.source.enter)*c.mapped/c.middle);
  }
  return n.cutIn+t;
}
export function sourceTime(n,f){
  const c=n.clock;
  if(!hasClock(n)||c.mode==='source'||c.mode==='custom')return f-n.offset;
  const t=f-n.cutIn;
  if(c.mode==='stretch')return c.start+Math.floor(t*c.span/Math.max(1,c.length));
  if(c.mode==='loop')return c.start+((t%c.span)+c.span)%c.span;
  if(c.mode==='hold')return c.start+clamp(t,0,c.span-1);
  if(c.exit && t>=c.length-c.exit)
    return c.end-Math.ceil((c.length-t)*c.source.exit/c.exit);
  if(t<c.enter)return c.start+Math.floor(t*c.source.enter/c.enter);
  return c.start+c.source.enter+Math.min(c.middle-1,Math.floor((t-c.enter)*c.middle/c.mapped));
}
export function animationState(n,f,time=sourceTime(n,f)){
  const c=n.clock,localFrame=f-n.cutIn,duration=c.length;
  const loop=c.mode==='loop',t=loop?time-c.start:localFrame;
  const enterProgress=c.enter?ratio(t,c.enter):1;
  const exitProgress=c.exit?ratio(t-(loop?c.span:duration)+c.exit,c.exit):0;
  let scale=1,opacity=1;
  for(const [effect,value] of [[n.animation?.enter,enterProgress],[n.animation?.exit,1-exitProgress]]){
    if(effect?.type.startsWith('scale'))scale*=value;
    else if(effect)opacity*=value;
  }
  return {localFrame,duration,progress:ratio(localFrame,duration-1),remaining:duration-localFrame,
    enterProgress,exitProgress,scale,opacity};
}

export function cueOffset(n,owner,eventDelta){
  const c=owner.clock,sync=n.sync??'action';
  if(sync==='start')return owner.cutIn-n.from;
  if(sync==='end')return owner.cutOut-n.to;
  if(sync==='exit')return c.exit?c.exitStart-n.from:owner.cutOut-n.to;
  return sourceToFrame(owner,n.from+eventDelta)-n.from;
}

// Repeated sounds use one compact period, never an array proportional to film length.
export function cueAt(n,f){
  if(!n.period)return n;
  const delta=Math.max(0,Math.floor((f-n.start)/n.period))*n.period;
  return {...n,offset:n.offset+delta,start:n.start+delta,end:n.end+delta,
    cutIn:Math.max(n.start+delta,n.repeatIn),
    cutOut:Math.min(n.end+delta,n.start+delta+n.period,n.repeatOut)};
}
