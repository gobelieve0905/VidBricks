import {sceneProgram} from './creation-native.mjs';
import {creationDefaults} from './creation-defaults.mjs';
import {normalizeSounds} from './creation-sound.mjs';
import {repairLinks} from './sound-links.mjs';
import {automaticSound,completeSound} from './video-sound.mjs';

// The tool and host compile the same authoring dialect. Keep incomplete
// fragments and local edits scoped, and never mutate the last saved program.
// Partial scenes use exactly the final clock. A temporary tail keeps a shot
// renderable while more objects, source analysis and later shots are pending.
export function previewInputs(program,{id,settings,files}){
  const duration=Math.round(settings.seconds*settings.fps);
  const last=program.shots?.at(-1)?.to;
  const picture={...program};
  delete picture.references;
  delete picture.editableSets;
  if(Number.isSafeInteger(last)&&last>0&&last<duration)
    picture.shots=[...program.shots,{name:'未完成',from:last,to:duration}];
  return {program:picture,config:{id,settings,files:files.map(f=>({...f,required:false,reference:false})),
    brief:'',intent:{user:{previewOnly:true}}}};
}
export function prepareDraft(input,config,{local=false}={}){
  const base=creationDefaults(sceneProgram(input,config.id),config);
  if(local)return {program:base};
  const scored=normalizeSounds(base);
  const linked=repairLinks(scored);
  const program=linked&&config.referenceAnalysis&&linked.references===undefined?
    {...linked,references:config.referenceAnalysis}:linked;
  return {program,soundRepair:scored!==base,linkRepair:linked!==scored};
}

// Use exactly the same tracks for frame reads, mix reads and verification.
// Automatic sound is a rendering decision, not a write to the author's source.
export function renderingProgram(program,config){
  return config.author&&!config.adEdit&&automaticSound(program,config.brief,config.autoSound)
    ?completeSound(structuredClone(program),config):program;
}
