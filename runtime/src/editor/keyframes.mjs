import {sourceTime,sourceToFrame} from '../../../src/animation.mjs';

export const inClip=(row,f)=>f>=row.cutIn&&f<row.cutOut;

// The timeline uses composition frames. Keys are stored on the layer's source
// clock. Reject a whole edit if retiming would merge or reorder any keys.
export function retime(row,selected,delta,distribute=false){
  const times=row.keys.map(k=>sourceToFrame(row,k.f));
  const active=times.filter((_,i)=>selected.has(row.keys[i].f));
  if(!active.length||!Number.isInteger(delta)||distribute&&active.length<3)return;
  let index=0;
  const keys=[];
  for(const [i,key] of row.keys.entries()){
    let next=key;
    if(selected.has(key.f)){
      const target=distribute?Math.round(active[0]+(active.at(-1)-active[0])*index/(active.length-1)):times[i]+delta;
      index++;
      if(!inClip(row,target))return;
      if(target!==times[i]){
        const f=sourceTime(row,target);
        if(!inClip(row,sourceToFrame(row,f)))return;
        next={...key,f};
      }
    }
    const last=keys.at(-1);
    if(last&&(next.f<=last.f||sourceToFrame(row,next.f)<=sourceToFrame(row,last.f)&&times[i]>times[i-1]))return;
    keys.push(next);
  }
  return keys;
}

export function offsetKeys(keys,selected,prop,delta){
  const limits={x:[-4096,4096],y:[-4096,4096],scale:[10,400],scaleX:[10,400],scaleY:[10,400],opacity:[0,100]};
  const [min,max]=limits[prop];
  const result=keys.map(key=>selected.has(key.f)?{...key,[prop]:(key[prop]??((prop==='scaleX'||prop==='scaleY')?key.scale:0))+delta}:key);
  return result.every(k=>!selected.has(k.f)||k[prop]>=min&&k[prop]<=max)?result:undefined;
}

// Convert the built-in polynomial curves to equivalent cubic handles with
// linear time. A stepped hold can only be replaced, never approximated.
export function handles(ease){
  if(Array.isArray(ease))return ease;
  const [y1,y2]={linear:[1/3,2/3],in:[0,1/3],out:[2/3,1],smooth:[0,1]}[ease]??[0,1];
  return [1/3,y1,2/3,y2];
}

export function keySelection(){
  let layer,anchor;
  let picked=new Set();
  function clear(){
    picked.clear();anchor=undefined;
  }
  function sync(row){
    if(layer!==row?.id||row?.disabled)clear();
    layer=row?.id;
    const visible=(row?.keys??[]).filter(k=>inClip(row,sourceToFrame(row,k.f)));
    const valid=new Set(visible.map(k=>k.f));
    for(const f of picked)if(!valid.has(f))picked.delete(f);
    if(!valid.has(anchor))anchor=undefined;
    return visible;
  }
  function choose(row,f,event={}){
    const visible=sync(row);
    if(event.shiftKey&&anchor!=null){
      const low=Math.min(anchor,f),high=Math.max(anchor,f);
      picked=new Set(visible.filter(k=>k.f>=low&&k.f<=high).map(k=>k.f));
    }else{
      if(event.metaKey||event.ctrlKey){
        if(picked.has(f))picked.delete(f);else picked.add(f);
      }else picked=new Set([f]);
      anchor=f;
    }
  }
  function remap(row,keys){
    if(row.id!==layer)return;
    const moved=new Set();
    for(const [i,k] of row.keys.entries())if(picked.has(k.f))moved.add(keys[i].f);
    const index=row.keys.findIndex(k=>k.f===anchor);
    if(index>=0)anchor=keys[index].f;
    picked=moved;
  }
  return {sync,choose,remap,clear,
    selected:row=>row?.id===layer?picked:new Set(),
    all(row){
      const visible=sync(row);
      picked=new Set(visible.map(k=>k.f));
      anchor=visible[0]?.f;
    }
  };
}
