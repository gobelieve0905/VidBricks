import fs from 'node:fs';
import {PNG} from 'pngjs';
import {assetFile} from '../src/content-project.mjs';
import {hash} from '../src/files.mjs';
import {layerGraph,layerFrame} from '../src/layers.mjs';
import {assetUrl} from './src/scene.mjs';
import {checkEffect,sampleEffects} from './src/effects.mjs';
import {rewardLayers} from './src/reward-renderer.mjs';
import {still} from './delivery.mjs';
import {sessionDecoder} from './audio.mjs';
import {analyzeCue,audition,cueFit} from './library-audio.mjs';
import {reusePolicy} from './resource-plan.mjs';
import {rankResources,catalogFor,localRows} from './resource-selection.mjs';

const sceneOf=({job})=>job.manifest.compositions.find(s=>s.id===job.scene.id);
function variant(snapshot,scene,asset){
  const {job,assets}=snapshot;
  const manifest={...job.manifest,compositions:job.manifest.compositions.map(s=>s.id===scene.id?scene:s)};
  return {...snapshot,job:{...job,manifest},assets:asset?new Map(assets).set(assetUrl(asset.path),['audio/wav',asset.bytes]):assets};
}

function licensed(item,payload){
  if(item.local)return true;
  const credit=item.kind==='motion'?payload.effect:payload.credit;
  if(!credit||item.kind==='audio'&&(credit.author!==item.author||credit.license!==item.license))return false;
  return item.license==='CC0-1.0'||item.license==='MIT'&&typeof credit.notice==='string'&&
    /copyright/i.test(credit.notice)&&/permission is hereby granted/i.test(credit.notice)&&/as is/i.test(credit.notice);
}
function provenance({id,author,license,version,sha256}){
  return {id,author,license,version,sha256};
}

async function motionTrial(state,need,item,{effect},node,render){
  const {snapshot,signal}=state,{fps}=snapshot.job.scene;
  const scene=sceneOf(snapshot),target=node.id;
  if(snapshot.job.scene.width*snapshot.job.scene.height>9000000)return;
  if(!effect||effect.disabled||effect.reward&&!rewardLayers||node.audio||node.effects?.length||
    effect.shared||effect.dependencies?.length||effect.program&&!item.local)return;
  const frame=need.frame??node.cutIn;
  const duration=need.duration??effect.duration;
  if(!Number.isInteger(frame)||frame<node.cutIn||duration*fps<4||duration>4||
    frame+Math.round(duration*fps)>node.cutOut||effect.type==='bounce'&&(frame!==node.cutIn||node.verifyVisible))return;
  const params={duration,delay:(frame-node.cutIn)/fps,loop:false};
  // Bounce starts at zero scale. At the opening cut take the visible
  // pre-roll so a one-subject ad never starts on a blank frame.
  if(frame===0&&effect.type==='bounce')params.delay=-duration*.12;
  if(need.strength!==undefined)params.strength=need.strength;
  // Estimate the maximum footprint in the renderer's own units before
  // spending a render. This affects automatic trials only, never editing.
  const strength=params.strength??effect.strength;
  const excess=effect.type==='pulse'?strength*.16>.25:
    effect.type==='shake'?strength*.1>.16:
    effect.type==='glow'?strength*.12>.25:strength>1.3;
  if(excess||effect.type==='bounce'&&Math.abs(effect.squash)>.5)return;
  if(effect.keys?.some((k,i)=>Math.abs(k.x)>node.size[0]*.35||Math.abs(k.y)>node.size[1]*.35||
    Math.abs(k.scale)>40||Math.abs(k.rotate??0)>18||Math.abs(k.opacity)>25||
    i===effect.keys.length-1&&(k.x||k.y||k.scale||k.rotate||k.opacity)))return;
  const definition=item.local?effect:{...effect,id:'public-'+hash(item.sha256??JSON.stringify(effect)).slice(0,24),originCredit:provenance(item)};
  const fx=checkEffect({...definition,...params});
  const next=variant(snapshot,{...scene,objects:scene.objects.map(row=>row.id===target?{...row,effects:[fx]}:row)});
  const graph=layerGraph(scene,snapshot.job.values);
  // Probe the visible part of the action. Reject weak or canvas-wide changes
  // and clipping at the frame edge, independent of the catalogue label.
  const phase=fx.type==='pulse'?.5:['shake','glow'].includes(fx.type)?.25/fx.cycles:.12;
  const probe=fx.delay<0?0:frame+Math.max(1,Math.round(duration*fps*phase));
  const n=layerFrame(graph,snapshot.job.values,probe).nodes.get(target);
  if(!n.visible||n.alpha<.5)return;
  let active=false;
  sampleEffects([fx],(probe-node.cutIn)/fps,...node.size,()=>{active=true;});
  if(!active)return;
  if(!state.before.has(probe))state.before.set(probe,PNG.sync.read(await render(snapshot,probe)));
  const before=state.before.get(probe);
  signal?.throwIfAborted();
  const after=PNG.sync.read(await render(next,probe));
  const {width,height}=before;
  if(width!==after.width||height!==after.height)return;
  let changed=0,edge=0;
  for(let i=0;i<width*height;i++){
    const p=i*4;
    const a=before.data,b=after.data;
    if(Math.abs(a[p]-b[p])>14||Math.abs(a[p+1]-b[p+1])>14||
      Math.abs(a[p+2]-b[p+2])>14||Math.abs(a[p+3]-b[p+3])>14){
      changed++;
      if(i%width===0||i%width===width-1||i<width||i>=width*(height-1))edge++;
    }
  }
  const fraction=changed/(width*height);
  if(edge>2||changed<12||fraction<.0001||fraction>.16)return;
  const value=Math.min(8,Math.round(8*changed/(node.size[0]*node.size[1]*n.tr.scale**2*.2)));
  return {next,value,params,definition,probe};
}

async function audioTrial(state,need,item,payload,node){
  const {snapshot,directory,signal,decoder,split}=state,{fps}=snapshot.job.scene;
  const scene=sceneOf(snapshot),target=node.id;
  if(!node.audio||node.props?.loop||node.props?.trimBefore||node.start!==node.cutIn||
    need.frame!=null&&need.frame!==node.start)return;
  let bytes;
  if(item.local){
    const file=assetFile(directory,(snapshot.job.manifest.publicDir??'public')+'/'+item.id);
    if(fs.statSync(file).size>3<<20)return;
    bytes=fs.readFileSync(file);
  }else bytes=Buffer.from(payload.wav,'base64');
  const key=item.local?item.id:item.sha256??item.id;
  if(!state.cues.has(key))state.cues.set(key,analyzeCue(bytes));
  const cue=state.cues.get(key);
  if(!cue)return;
  const length=node.cutOut-node.cutIn;
  const fit=cueFit(cue.features,[need.query,need.style].join(' '),Math.min(need.duration??4,length/fps),fps);
  if(fit===undefined)return;
  // Local assets retain their original file and credit. Only short, already
  // aligned WAVs qualify for direct reuse.
  if(item.local&&(cue.features.onset>1/fps||cue.features.onset+cue.features.seconds>length/fps))return;
  if(!item.local)bytes=cue.render({...payload.credit,...provenance(item)});
  const path=item.local?item.id:'Media/VB-sfx-'+hash(bytes).slice(0,24)+'.wav';
  const file={path,name:path.split('/').at(-1),kind:'audio'};
  const asset={kind:'audio',default:path,options:[{name:file.name,path}]};
  const siblings=new Set(split.get(target)?.slice(1));
  const objects=scene.objects.filter(r=>!siblings.has(r.id)).map(row=>row.id===target?
    {...row,content:{...row.content,asset}}:row);
  const trial={...scene,objects};
  if(siblings.size&&scene.timing?.events)trial.timing={...scene.timing,events:scene.timing.events.map(e=>
    e.targets?{...e,targets:e.targets.filter(id=>!siblings.has(id))}:e)};
  const next=variant(snapshot,trial,{path,bytes});
  const heard=await audition(next,target,node.cutIn,Math.min(length,Math.ceil((cue.features.seconds+.02)*fps)),signal,decoder);
  if(heard===undefined)return;
  return {next,value:fit+heard,asset,file,bytes:item.local?undefined:bytes,probe:node.cutIn,
    to:objects.find(r=>r.id===target).to};
}

// Only host-created cue ids may be substituted. Public files stay in RAM
// until the winning composition has passed the normal project checks.
export async function chooseResources({snapshot,plans,brief,library,files,directory,split=new Map(),signal,render=still}){
  const local=localRows(snapshot.job.manifest,files);
  const state={snapshot,directory,signal,decoder:sessionDecoder(),split,before:new Map(),cues:new Map()};
  const winners=new Map(),decisions=[],sounds=new Map();
  let catalog;
  const packages=new Map();
  for(const need of plans.slice(0,6)){
    signal?.throwIfAborted();
    state.before.clear();
    const target=need.target;
    if(winners.has(target))continue;
    const node=layerGraph(sceneOf(state.snapshot),snapshot.job.values).nodes.get(target);
    const skip=reason=>decisions.push({target,from:'original',reason});
    if(!node||node.group||node.invisible||node.disabled||node.locked||node.removed||node.repeatOut!==undefined||
       (need.kind==='motion'&&node.effects?.length)||node.protect?.length){
      skip('目标不可替换');continue;
    }
    const policy=reusePolicy(brief,need.kind);
    const ref=need.candidate;
    if(ref&&(!['public','project'].includes(ref.from)||!ref.id||ref.from==='public'&&(!ref.version||!Number.isSafeInteger(ref.catalogRevision)))){
      skip('候选引用不完整，请重新查询');continue;
    }
    const eligible=items=>!ref?items:items.filter(i=>i.id===ref.id&&
      (i.local?ref.from==='project':ref.from==='public'&&i.version===ref.version&&(!ref.contentKey||i.sha256?.slice(0,16)===ref.contentKey)));
    let best;
    const candidates=policy.project?rankResources(need,eligible(local)):[];
    if(policy.public&&ref?.from!=='project'&&(!candidates.length||candidates[0].score<96)){
      if(library&&catalog===undefined)catalog=await catalogFor(library,signal);
      if(ref&&catalog&&ref.catalogRevision!==catalog.revision){skip('目录版本已变化，请重新查询');continue;}
      if(ref?.contentKey&&catalog&&!eligible(catalog.items).length){skip('候选内容已变化，请重新查询');continue;}
      candidates.push(...rankResources(need,eligible(catalog?.items??[])));
      candidates.sort((a,b)=>b.score-a.score);
    }
    for(const {item,score} of candidates.slice(0,3)){
      let timer;
      try{
        signal?.throwIfAborted();
        let payload=item;
        if(!item.local){

          const key=[item.id,item.version,catalog.revision,item.sha256].join(':');
          if(!packages.has(key))packages.set(key,library({action:'resolve',id:item.id,contentVersion:item.version,catalogRevision:catalog.revision}));
          payload=await Promise.race([packages.get(key),
            new Promise(resolve=>{timer=setTimeout(()=>resolve(null),4500);})]);
        }
        if(!payload||!licensed(item,payload))continue;
        signal?.throwIfAborted();
        const result=need.kind==='motion'?await motionTrial(state,need,item,payload,node,render):
          await audioTrial(state,need,item,payload,node);
        if(!result)continue;
        const total=score+result.value;
        if(total>=90&&(!best||best.total<total))best={...result,item,total};
      }catch{signal?.throwIfAborted();}finally{clearTimeout(timer);}
    }
    if(!best){
      const reason=candidates.length?'试用未通过':policy.reason??(catalog===null?'公开库不可用':'无合适匹配');
      decisions.push({target,from:'original',reason});
      continue;
    }
    const {next,...winner}=best;
    state.snapshot=next;
    winners.set(target,winner);
    if(best.bytes)sounds.set(best.file.path,best.bytes);
    decisions.push({target,id:best.item.id,version:best.item.version,name:best.item.name,from:best.item.local?'project':'public',frame:best.probe});
  }
  signal?.throwIfAborted();
  return {winners,sounds,decisions,scene:sceneOf(state.snapshot)};
}

export function applyWinners(program,winners){
  const effectDefinitions=[...program.effectDefinitions??[]];
  const objects=program.objects.map(row=>{
    const match=winners.get(row.id);
    if(!match)return row;
    const {item,definition,params,asset,file,to}=match;
    if(definition){
      if(!item.local&&!effectDefinitions.some(f=>f.id===definition.id))effectDefinitions.push(definition);
      return {...row,effects:[{id:item.local?item.id:definition.id,params}]};
    }
    const {sound,kind,...layer}=row;
    return row.anchor?{...layer,component:'AgentSfx',related:true,to,content:{asset}}:{...layer,kind,path:file.path,to};
  });
  return {...program,objects,...(effectDefinitions.length?{effectDefinitions}:{})};
}
