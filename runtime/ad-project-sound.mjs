import {completeSound} from './video-sound.mjs';
import {arrange,publishSounds} from './agent-sound.mjs';
import {expand} from './creation-layer.mjs';
import {listMedia} from './media-library.mjs';

// CLI generate writes native layers, not App scene.json. Materialize only the
// missing tracks on the new project, using the same editable WAVs as the App.
export async function addAdSound(root,manifest,brief){
  const files=listMedia(root,manifest);
  let changed=false;
  for(const scene of manifest.compositions){
    if(!scene.objects?.length)continue;
    const {fps,timing}=scene;
    const config={brief,casualAd:true,files,settings:{fps,seconds:(scene.duration??timing.duration)/fps}};
    const count=scene.objects.length;
    const filled=completeSound({objects:scene.objects,events:timing?.events},config);
    if(filled.objects.length===count)continue;
    const prepared=arrange(filled,config);
    const sources=new Map(prepared.config.files.map(f=>[f.path,f]));
    const layers=prepared.program.objects.slice(count).map(row=>expand(row,scene,sources,0,1));
    // completeSound adds a shared link only to a cue's owner.
    scene.objects=[...filled.objects.slice(0,count),...layers];
    if(manifest.componentVersions)for(const row of layers)manifest.componentVersions[row.component]??=1;
    await publishSounds(root,manifest,prepared.sounds,scene,[]);
    changed=true;
  }
  return changed;
}
