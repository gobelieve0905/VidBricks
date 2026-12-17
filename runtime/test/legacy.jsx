import parts, {AgentSfx,options} from './fixtures/legacy/src/art.jsx';
import {legacyRegistry} from '../src/contract.mjs';

function cue(input) {
  const sequence = AgentSfx(input);
  if (!sequence) return null;
  const {from,durationInFrames,children} = sequence.props;
  const {src,trimBefore,volume} = children.props;
  return {asset:src.slice(1),start:from,end:from+durationInFrames,trimBefore,volume};
}

export function legacy(scene) {
  return {registry:legacyRegistry(parts,scene.objects,cue),options};
}
