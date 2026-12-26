import {hash,projectText} from './files.mjs';
import {resourceNeeds,reusePolicy} from '../runtime/resource-plan.mjs';
import {publicLibrary} from '../runtime/resource-selection.mjs';
import {inCopy} from '../runtime/trial.mjs';
import {prepare} from '../runtime/host.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {chooseResources,applyWinners} from '../runtime/library-trial.mjs';
import {replacementValues} from './authoring-session.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';

// Only explicit optional placements participate. The untouched compilation
// stays usable if a package, local audition or second validation fails.
export async function trialProposal(root,base,values,compiled,task,signal){
  const {plan,text}=compiled;
  const brief=effectiveBrief(task);
  const {resourcePlan:requests,...original}=plan.original;
  const requested=requests.slice(0,6);
  const fallback=reason=>({...compiled,resourceTrials:requested.map(q=>({target:q?.target,from:'original',reason}))});
  if(plan.deferred&&!plan.pendingMotion)return fallback('待场景完整后试用');
  const plans=[],seen=new Set(),decisions=[],required=new Set();
  for(const q of requested){
    const [need]=resourceNeeds({...original,resourcePlan:[q]},plan.cues,plan.config.intent?.user?.prohibited,false)
      .filter(n=>q?.query===n.query&&n.kind===q.kind&&(q.target?n.target===q.target:n.frame===q.frame));
    if(!need||seen.has(need.target)){
      if(q?.required===true)throw Error('必用资源缺少有效的用途、目标或时段');
      decisions.push({target:q?.target,from:'original',reason:'请检查用途、目标、时段或重复绑定'});continue;
    }
    if(q.required===true)required.add(need.target);
    const policy=reusePolicy(brief,need.kind);
    if(!policy.public&&(!policy.project||need.candidate?.from==='public')){
      decisions.push({target:need.target,from:'original',reason:policy.reason});continue;
    }
    seen.add(need.target);
    plans.push(need);
  }
  if(requests.slice(6).some(q=>q?.required===true))throw Error('请将必用资源分批试用，每批最多 6 项');
  if(requests.length>6)decisions.push({from:'original',reason:'超出单批 6 项，请分批提交',count:requests.length-6});
  const checkRequired=()=>{
    for(const target of required){
      const item=decisions.find(d=>d.target===target);
      if(!item||item.from==='original')throw Error('必用资源未采用 '+target+' · '+(item?.reason??'试用未完成'));
    }
  };
  const unchanged=()=>{checkRequired();return {...compiled,plan:{...plan,original},resourceTrials:decisions};};
  if(!plans.length)return unchanged();
  try{
    const manifest=JSON.parse(text),id=plan.scene.id;
    const doc={manifest,values:replacementValues(base,values,plan)};
    const snapshot=await inCopy(root,doc,directory=>prepare({directory,id}),[],plan.sources,plan.sounds);
    const trial=await chooseResources({snapshot,plans,brief,directory:root,files:plan.config.files,
      signal,split:plan.split,library:task.library===undefined?publicLibrary:task.library});
    decisions.push(...trial.decisions);
    checkRequired();
    if(!trial.winners.size)return unchanged();
    const scene=trial.scene;
    for(const {item,definition,file} of trial.winners.values()){
      if(item.local)continue;
      const resources=manifest.resources??={version:1};
      if(!definition){
        const assets=resources.assets??={};
        assets[file.path]??={name:item.name};
        continue;
      }
      const list=resources.portable??=[];
      const existing=list.find(row=>row.hash===definition.id);
      if(existing&&JSON.stringify(existing.effect)!==JSON.stringify(definition))throw Error('工程资源标识冲突');
      if(!existing)list.push({hash:definition.id,name:definition.name,effect:definition});
    }
    manifest.compositions=manifest.compositions.map(s=>s.id===id?scene:s);
    const used=new Set(scene.objects.flatMap(n=>n.content?.asset?.options?.map(o=>o.path)??[]));
    const sounds=new Map([...plan.sounds??[],...trial.sounds].filter(([key])=>used.has(key)));
    validateProject(schema(manifest),manifest,doc.values);
    signal?.throwIfAborted();
    // Subsequent patches bind to the chosen project snapshots, without
    // re-querying the library or replacing a user-edited sound.
    const applied=applyWinners(original,trial.winners);
    if(original.effectDefinitions)applied.effectDefinitions=original.effectDefinitions;
    else delete applied.effectDefinitions;
    // A request for motion may rely entirely on an editable effect. Only
    // clear that specific pending check after the real scene gained a track.
    const resolved=plan.pendingMotion&&scene.objects.some(row=>trial.winners.get(row.id)?.definition&&row.effects?.length);
    return {text:projectText(manifest),resourceTrials:decisions,plan:{...plan,scene,original:applied,
      ...(resolved?{deferred:undefined,pendingMotion:undefined}:{}),
      sounds,assets:[...new Set([...plan.assets.filter(p=>!plan.sounds?.has(p)||used.has(p)),...used])],
      revision:hash(JSON.stringify(scene))}};
  }catch(error){
    signal?.throwIfAborted();
    checkRequired();
    if(required.size)throw error;
    return fallback('试用校验未通过，保留原版');
  }
}
