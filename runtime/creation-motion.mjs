import {maxFrames} from './src/creation-limits.mjs';
import {hash} from '../src/files.mjs';
import {formula} from './creation-formula.mjs';
import {checkEffect,templates} from './src/effects.mjs';

// Keep the scene-wide budget independent of the density of a single track.
export function sampleSteps(motion,duration){
  const steps=Math.min(motion.steps??32,duration-1);
  return Number.isSafeInteger(steps)&&steps>0&&steps<maxFrames?steps:0;
}

export function onlyRotation(motion){
  return motion?.rotate!==undefined&&Object.keys(motion).every(k=>k==='rotate'||k==='steps');
}

export function rotationEffect(layer,motion,steps,at,fps){
  const rotate=formula(motion.rotate),span=Math.max(1,layer.to-layer.from-1);
  const keys=Array.from({length:steps+1},(_,j)=>{
    const sample=at(j);
    return {t:layer.to-layer.from===1?j/steps:(sample.f-layer.from)/span,rotate:rotate(sample),x:0,y:0,opacity:0,scale:0,ease:'linear'};
  });
  const id='vb-rotate-'+hash(JSON.stringify([layer.id,keys])).slice(0,24);
  return checkEffect({...templates[0],id,type:'keys',name:'旋转',...(layer.group?{orbit:true}:{}),duration:span/fps,loop:false,
    program:undefined,strength:1,keys});
}
