import {formula} from './creation-formula.mjs';

// Re-evaluate only broken samplers. Compare local interpolation against
// the original expressions at independent time points, across all channels.
export function checkedSteps(row,steps,settings){
  if(!Number.isInteger(steps)||steps<1||steps>360)throw Error('采样步数越界，请恢复完整运动');
  const duration=(row.to??settings.seconds*settings.fps)-(row.from??0);
  if(!Number.isSafeInteger(duration)||duration<2)throw Error('需结合完整时段复核采样');
  const limit=Math.min(duration-1,360);
  const env={w:settings.width,h:settings.height,pi:Math.PI,i:0,rows:new Map()};
  const tracks=['x','y','scale','opacity'].filter(k=>row.motion[k]!=null).map(k=>{
    const fn=formula(row.motion[k]);
    const at=t=>fn({...env,t});
    const probes=Math.min(1441,duration-1);
    const ref=Array.from({length:probes+1},(_,j)=>at(j/probes));
    const span=Math.max(...ref)-Math.min(...ref);
    return {ref,at,tolerance:Math.max(1e-5,span*.025)};
  });
  for(let n=Math.min(steps,limit);;n=Math.min(n*2,limit)){
    if(tracks.every(({at,ref,tolerance})=>{
      const keys=Array.from({length:n+1},(_,j)=>at(j/n));
      return ref.every((value,j)=>{
        const index=j*n/(ref.length-1),a=Math.min(n-1,Math.floor(index));
        return Math.abs(keys[a]+(keys[a+1]-keys[a])*(index-a)-value)<=tolerance;
      });
    }))return n;
    if(n===limit)throw Error('当前采样无法还原运动，请结合完整方案修正公式或关键帧');
  }
}
