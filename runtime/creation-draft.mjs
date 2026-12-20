import {creationDefaults} from './creation-defaults.mjs';
import {normalizeSounds} from './creation-sound.mjs';
import {repairLinks} from './sound-links.mjs';

// The tool and host compile the same authoring dialect. Keep incomplete
// fragments and local edits scoped, and never mutate the last saved program.
export function prepareDraft(input,config,{local=false}={}){
  const base=creationDefaults(input,config);
  if(local)return {program:base};
  const scored=normalizeSounds(base);
  const linked=repairLinks(scored);
  const program=linked&&config.referenceAnalysis&&linked.references===undefined?
    {...linked,references:config.referenceAnalysis}:linked;
  return {program,soundRepair:scored!==base,linkRepair:linked!==scored};
}
