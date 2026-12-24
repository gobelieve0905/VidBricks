// Three positions at most: visible, most recent and one speculative. A hit
// changes only which decoder is visible; inspect() still validates its clock.
export type PreviewBuffer={frame:number,slot:number,slots:number[],elements:Map<number,HTMLVideoElement>};
export function previewSlots(last:PreviewBuffer|undefined,frame:number,time:number,fps:number,live:boolean,
  neighbour:(at:number)=>number|undefined){
  const keys=[0,1,2];
  const hit=(sample:number)=>last?.slots.find(key=>{
    const v=last.elements.get(key);
    return v&&!v.error&&(v.seeking||v.readyState>=2)&&Math.abs(v.currentTime-(sample+.25)/fps)<1e-6;
  });
  const current=last?.elements.get(last.slot);
  const cached=hit(time);
  const loading=current?.seeking||!current||current.readyState<2;
  const slot=cached!==undefined&&(!live||!last?.elements.get(cached)?.seeking)?cached:
    !last?0:live||loading?last.slot:keys.find(k=>!last.slots.includes(k))??last.slots.at(-1)!;
  const slots=[slot,...(last?.slots??[]).filter(k=>k!==slot)];
  const delta=last?frame-last.frame:0;
  // Don't evict history on arbitrary long jumps, holds, or cuts. Resolve
  // the actual source frame (including reverse, stretch and trim).
  const next=live||Math.abs(delta)===1?neighbour(frame+(live?1:Math.sign(delta))):undefined;
  let ahead:number|undefined;
  if(next!==undefined&&Number.isFinite(next)&&next>=0&&next!==time){
    const target=hit(next)??keys.find(k=>!slots.includes(k))??slots.at(-1)!;
    if(target!==slot){
      ahead=next-time;
      slots.splice(1,slots.length-1,...slots.slice(1).filter(k=>k!==target),target);
    }
  }
  if(slots.length===1)slots.push(slot===0?1:0);
  return {slot,slots,ahead};
}

// Upcoming project frames come directly from the output sampler. Resolve
// trim, hold, stretch and loop before assigning any speculative decoder.
// Keep a requested position even when that decoder is still seeking.
export function exportSlots(last:PreviewBuffer|undefined,time:number,fps:number,
    upcoming:number[],sample:(frame:number)=>number|undefined){
  const targets=[time];
  for(const frame of upcoming){
    const next=sample(frame);
    if(next===undefined||!Number.isFinite(next)||next<0)break;
    if(!targets.includes(next))targets.push(next);
    if(targets.length===3)break;
  }
  const free=new Set([0,1,2]);
  const assigned=targets.map(target=>{
    const key=last?.slots.find(key=>{
      const video=last.elements.get(key);
      return free.has(key)&&video&&!video.error&&(video.seeking||video.readyState>=2)&&
        Math.abs(video.currentTime-(target+.25)/fps)<=1e-6;
    });
    if(key!==undefined)free.delete(key);
    return key;
  });
  const slots=assigned.map(key=>{
    if(key!==undefined)return key;
    const spare=free.values().next().value!;
    free.delete(spare);
    return spare;
  });
  for(const key of last?.slots??[])if(free.has(key))slots.push(key);
  return {slot:slots[0],slots,offsets:targets.map(t=>t-time)};
}
