import {maxFrames} from './src/creation-limits.mjs';
import {hash} from '../src/files.mjs';
import {formula} from './creation-formula.mjs';
import {checkEffect,templates} from './src/effects.mjs';

// Keep the scene-wide budget independent of the density of a single track.
export function sampleSteps(motion,duration){
  const steps=Math.min(motion.steps??32,duration-1);
  return Number.isSafeInteger(steps)&&steps>0&&steps<maxFrames?steps:0;
}

// Explicit steps describe the author's interpolation. For automatic
// sampling compare the interpolated pose to real source frames, including
// one-frame accents that are invisible at both ends of a segment.
export function motionSamples(motion,env,from,to,steps,id){
  const span=to-from-1;
  const sample=f=>({...env,f,t:span?(f-from)/span:0,time:(f-from)/env.fps});
  if(!span)return [sample(from),sample(from)];
  const points=Array.from({length:steps+1},(_,i)=>from+Math.round(i*span/steps));
  if(motion.steps!==undefined)return points.map(sample);
  const channels=['x','y','scale','opacity','rotate'].filter(k=>typeof motion[k]==='string'&&
    /\b(?:f|t|time)\b/.test(motion[k])).map(k=>formula(motion[k],id,'motion.'+k,from));
  const ends=[sample(from),sample(to-1)];
  if(!channels.length)return ends;
  // Automatically generated intermediate keys are redundant if the same
  // two endpoints reproduce every source frame across all channels.
  const left=channels.map(fn=>fn(ends[0])),right=channels.map(fn=>fn(ends[1]));
  let linear=true;
  const frames=[from];
  for(let j=1;j<points.length;j++){
    const start=points[j-1],end=points[j];
    const values=[];
    for(let f=start;f<=end;f++){
      const at=sample(f);
      const pose=channels.map(fn=>fn(at));
      if(linear&&pose.some((v,i)=>Math.abs(v-(left[i]+(right[i]-left[i])*at.t))>1e-9))linear=false;
      values.push(pose);
    }
    // Bisect only inaccurate intervals. Keep the original source-frame
    // times for both pose keys and rotation, even on an uneven grid.
    function split(a,b){
      for(let k=a+1;k<b;k++){
        const t=(k-a)/(b-a);
        if(values[k].some((v,i)=>values[a][i]===values[b][i]?v!==values[a][i]:
          Math.abs(v-(values[a][i]*(1-t)+values[b][i]*t))>.05)){
          const mid=Math.floor((a+b)/2);
          split(a,mid);split(mid,b);
          return;
        }
      }
      frames.push(start+b);
    }
    split(0,values.length-1);
  }
  return linear?ends:frames.map(sample);
}

export function onlyRotation(motion){
  return (motion?.rotate!==undefined||motion?.rotation!==undefined)&&Object.keys(motion).every(k=>k==='rotate'||k==='rotation'||k==='steps');
}

export function rotationEffect(layer,motion,samples,fps){
  const rotate=formula(motion.rotate,layer.id,'motion.rotate',layer.from),span=Math.max(1,layer.to-layer.from-1);
  const keys=samples.map((sample,j)=>{
    return {t:layer.to-layer.from===1?j:(sample.f-layer.from)/span,rotate:rotate(sample),x:0,y:0,opacity:0,scale:0,ease:'linear'};
  });
  const id='vb-rotate-'+hash(JSON.stringify([layer.id,keys])).slice(0,24);
  return checkEffect({...templates[0],id,type:'keys',name:'旋转',...(layer.group?{orbit:true}:{}),duration:span/fps,loop:false,
    program:undefined,strength:1,keys});
}
