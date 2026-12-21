import {completeSound,automaticSound} from '../../../runtime/video-sound.mjs';
import {arrange,publishSounds} from '../../../runtime/agent-sound.mjs';
import {expand} from '../../../runtime/creation-layer.mjs';
import path from 'node:path';
import {resourceNeeds,allowReuse} from '../../../runtime/resource-plan.mjs';
import {listMedia} from '../../../runtime/media-library.mjs';

// CLI generate writes native layers, not App scene.json. Materialize only the
// missing tracks on the new project, using the same editable WAVs as the App.
export async function addAdSound(root,manifest,brief,stage,reuse=false,options={}){
  const files=listMedia(root,manifest);
  let changed=false;
  for(const scene of manifest.compositions){
    if(!scene.objects?.length||options.requestedOnly&&!automaticSound(scene,brief))continue;
    const {fps,timing}=scene;
    const cues=[];
    const config={onCue:reuse?q=>cues.push(q):undefined,brief,casualAd:options.ad??true,files,settings:{fps,seconds:(scene.duration??timing.duration)/fps}};
    const count=scene.objects.length;
    const filled=completeSound({objects:scene.objects,events:timing?.events,soundtrack:scene.soundtrack,resourcePlan:scene.resourcePlan},config);
    if(filled.objects.length===count)continue;
    const prepared=arrange(filled,config);
    const sources=new Map(prepared.config.files.map(f=>[f.path,f]));
    const layers=prepared.program.objects.slice(count).map(row=>expand(row,scene,sources,0,1));
    // completeSound adds a shared link only to a cue's owner.
    scene.objects=[...filled.objects.slice(0,count),...layers];
    if(manifest.componentVersions)for(const row of layers)manifest.componentVersions[row.component]??=1;
    if(stage)stage.set(scene.id,{sounds:prepared.sounds,split:prepared.split,cues});
    else await publishSounds(root,manifest,prepared.sounds,scene,[]);
    changed=true;
  }
  return changed;
}

// CLI generation stages the original soundtrack too. Rejected packages and
// unused synthetic stems never enter the project media folder.
export async function finishResources(root,manifest,brief,{ad,reuse,signal,library}){
  reuse=reuse&&allowReuse(brief);
  let prohibited=[];
  if(reuse){
    // CLI briefs may exceed the per-message limit of the App's requirement ledger.
    const [prompt,...parts]=brief.match(/[\s\S]{1,8000}/g)??[''];
    const {creationIntent}=await import('../../../runtime/creation-intent.mjs');
    prohibited=creationIntent({prompt},parts).user.prohibited;
  }
  const stage=new Map(),report=[];
  await addAdSound(root,manifest,brief,stage,reuse,{ad,requestedOnly:true});
  let remaining=6;
  for(const [i,base] of manifest.compositions.entries()){
    signal?.throwIfAborted();
    const {cues=[],sounds=new Map(),split}=stage.get(base.id)??{};
    const plans=reuse?resourceNeeds(base,cues,prohibited).slice(0,remaining):[];
    remaining-=plans.length;
    delete base.resourcePlan;
    if(plans.length){
      try{
        const {inCopy}=await import('../../../runtime/trial.mjs');
        const {readJson}=await import('../../../src/files.mjs');
        const {prepare}=await import('../../../runtime/host.mjs');
        const {chooseResources}=await import('./library-trial.mjs');
        const {checkDesktopProject}=await import('../../../src/migration.mjs');
        const values=readJson(path.join(root,'vidbricks-refine.json'));
        const pending=new Map([...stage.values()].flatMap(entry=>[...entry.sounds]));
        const snapshot=await inCopy(root,{manifest,values},directory=>prepare({directory,id:base.id}),[],undefined,pending);
        const trial=await chooseResources({snapshot,plans,files:listMedia(root,manifest),directory:root,signal,split,
          library:library===undefined?(await import('../../../runtime/resource-selection.mjs')).publicLibrary:library});
        if(trial.winners.size){
          const next={...manifest,compositions:manifest.compositions.map(s=>s===base?trial.scene:s)};
          const effects=[...trial.winners.values()].filter(w=>w.definition&&!w.item.local);
          if(effects.length){
            const portable=[...manifest.resources?.portable??[]];
            for(const {definition:effect} of effects){
              if(!portable.some(entry=>entry.hash===effect.id))portable.push({name:effect.name,hash:effect.id,effect});
            }
            next.resources={version:1,...manifest.resources,portable};
          }
          for(const [path,bytes] of trial.sounds)pending.set(path,bytes);
          await inCopy(root,{manifest:next,values},directory=>checkDesktopProject(directory,{edits:true}),[],undefined,pending);
          manifest.compositions[i]=trial.scene;
          if(effects.length)manifest.resources=next.resources;
          for(const [path,bytes] of trial.sounds)sounds.set(path,bytes);
        }
        report.push(...trial.decisions);
      }catch{
        signal?.throwIfAborted();
        report.push(...plans.map(({target})=>({target,from:'original',reason:'试用未通过'})));
      }
    }
    const scene=manifest.compositions[i];
    const used=new Set(scene.objects.map(row=>row.content?.asset?.default));
    await publishSounds(root,manifest,new Map([...sounds].filter(([file])=>used.has(file))),scene,[]);
  }
  return report;
}
