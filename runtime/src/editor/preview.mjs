// Interactive only: never part of export, observation or document state.
export function previewQuality(){
  let ceiling=1,slow=0,fast=0;
  return {
    scale(choice,displayScale,dpr,interactive){
      if(!interactive)return 1;
      if(choice!=='auto')return [1,.75,.5,.25].includes(+choice)?+choice:1;
      // Round up to avoid undersampling at fit. A zoomed detail view takes
      // precedence over adaptive load shedding.
      if(displayScale>=1)return 1;
      const target=Math.ceil(displayScale*dpr*4)/4;
      return Math.max(.25,Math.min(ceiling,target));
    },
    sample(ms,fps){
      const budget=1000/fps;
      slow=ms>budget?slow+1:0;
      fast=ms<budget*.55?fast+1:0;
      if(slow>=4){ceiling=Math.max(.25,ceiling-.25);slow=0;}
      if(fast>=45){ceiling=Math.min(1,ceiling+.25);fast=0;}
    },
    reset(){ceiling=1;slow=fast=0;}
  };
}

// One in flight, one replaceable slot. Release/keyboard seeks bypass the slot
// and invalidate its generation before starting their precise render.
export function latestPreview(draw){
  let pending,active;
  async function drain(token){
    try{
      while(active===token&&pending!==undefined){
        const at=pending;pending=undefined;
        await draw(at);
      }
    }finally{if(active===token)active=undefined;}
  }
  return {
    move(at){
      pending=at;
      if(!active)return drain(active={});
    },
    cancel(){active=pending=undefined;}
  };
}
