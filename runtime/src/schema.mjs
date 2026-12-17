import definitions from './builtins.json' with {type:'json'};
import {register} from './contract.mjs';
import {extendCatalog} from './catalog.mjs';

const builtins=register(definitions.map(({audio,...data})=>({...data,[audio?'cue':'render']:()=>null})));
export function schema(manifest) {
  return extendCatalog(builtins,manifest);
}
