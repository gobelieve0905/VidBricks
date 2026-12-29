import {z} from 'zod';
import {hash,projectText} from './files.mjs';
import {layerGraph} from './layers.mjs';
import {canvasSettings,replaceScene} from '../runtime/src/story.mjs';
import {briefCanvas} from '../runtime/src/brief.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {taskMedia,trackTaskMedia} from './task-media.mjs';
export {taskMedia};
import {drawingPath,attachDrawings} from '../runtime/generated-art.mjs';
import {prepareDraft,previewInputs} from '../runtime/creation-draft.mjs';
import {automaticSound,completeSound} from '../runtime/video-sound.mjs';
import {arrange} from '../runtime/agent-sound.mjs';
import {compileScene} from '../runtime/agent-scene.mjs';
import {creationIntent} from '../runtime/creation-intent.mjs';
import {expectations,requestedSubjects} from '../runtime/creation-verification.mjs';

const sessions=new WeakMap();
export function clearAuthoring(ledger){sessions.delete(ledger);}
export function activeTasks(ledger){return sessions.get(ledger)?.values()??[];}
// Keep the work/ filesystem, watch subscriptions and the original brief when
// the author abandons a composition to try another approach in the same task.
export function abandonProposals(ledger){
  ledger.plans.clear();
  for(const task of activeTasks(ledger)){
    task.drawings={};
    task.settings=task.initialSettings;
    delete task.pendingDrawing;
    delete task.delivery;
    delete task.review;
  }
}
export function authoring(ledger,id){
  if(!ledger)return {drawings:{}};
  if(!sessions.has(ledger))sessions.set(ledger,new Map());
  const all=sessions.get(ledger);
  if(!all.has(id))all.set(id,trackTaskMedia({drawings:{}}));
  return all.get(id);
}
export const beginFields={
  prompt:z.string().min(1).optional(),history:z.array(z.string()).optional(),
  references:z.array(z.string()).optional(),required:z.array(z.string()).optional(),
  referenceOnly:z.array(z.string()).optional(),excluded:z.array(z.string()).optional(),
  autoSound:z.boolean().optional(),reviewProfile:z.enum(['general','game-ad']).optional(),
  settings:z.object({width:z.number(),height:z.number(),fps:z.number(),seconds:z.number()}).optional()
};
// Switching an existing review does not rebind the brief, replace a
// candidate or approve it. The current user instruction takes precedence.
export function profileOnly(task,args){
  return !!args.reviewProfile&&[undefined,task.prompt,task.authorBrief].includes(args.prompt)&&
    Object.keys(args).every(k=>['composition','prompt','reviewProfile'].includes(k));
}
export function selectProfile(task,profile){
  const next=(task.userReviewProfile??profile)==='game-ad';
  if(next===!!task.casualAd)return false;
  task.casualAd=next;
  delete task.review;
  // A different review cannot clear an outstanding user requirement.
  if(task.delivery?.issue)task.delivery={failed:task.delivery.failed,issue:task.delivery.issue};
  else delete task.delivery;
  return true;
}
// Inferred numbers are suggestions only. A product label or a reference
// time code must not prevent the client from opening or sizing a project.
export function briefFor(task,raw){
  if(task.settings)return canvasSettings(task.settings);
  try{return canvasSettings(briefCanvas(effectiveBrief(task),raw));}
  catch{return {width:raw.width,height:raw.height,fps:raw.fps,seconds:raw.seconds};}
}
export function beginTask(task,args,settings,files){
  const {prompt,history=[],references=[],required=[],referenceOnly=[],excluded=[],autoSound}=args;
  if(!prompt)throw Error('请提供任务 prompt，或仅传 reviewProfile 切换复核');
  const paths=new Set(files.map(f=>f.path));
  for(const name of [...references,...required,...referenceOnly,...excluded])if(!paths.has(name))throw Error('素材不在工程清单 '+name);
  const blocked=new Set([...referenceOnly,...excluded]);
  const conflict=required.find(path=>blocked.has(path))??referenceOnly.find(path=>excluded.includes(path));
  if(conflict)throw Error('素材用途冲突，请核对必用、仅参考或排除选择 '+conflict);
  const next={prompt,history,references:[...new Set([...references,...referenceOnly])].filter(p=>!excluded.includes(p)),
    required,referenceOnly,excluded,settings:args.settings,requirementRevision:task.requirementRevision??0,
    casualAd:args.reviewProfile==='game-ad'};
  const {confirmDesign,requireDesignApproval,library}=task;
  if(task.design)throw Error('已有设计稿，请沿用当前任务。需要调整时请重新展示设计稿');
  if(autoSound!==undefined)next.autoSound=autoSound;
  next.settings=briefFor(next,settings);
  for(const key of Object.keys(task))delete task[key];
  Object.assign(task,next,{drawings:{},initialSettings:next.settings});
  if(library!==undefined)task.library=library;
  if(confirmDesign)task.confirmDesign=confirmDesign;
  if(requireDesignApproval)task.requireDesignApproval=true;
  return next;
}
export function stageDrawing(task,name,content){
  if(!drawingPath(name)||typeof content!=='string'||content.includes('\0')||Buffer.byteLength(content)>256000)
    throw Error('请提供 drawings/ 下有效的绘制模块，单文件不超过 256000 字节');
  const drawings={...task.drawings,[name]:content};
  if(Object.keys(drawings).length>64||Object.values(drawings).reduce((n,s)=>n+Buffer.byteLength(s),0)>1500000)
    throw Error('绘制模块最多 64 个、合计 1.5 MB');
  task.drawings=drawings;
  task.pendingDrawing=true;
  return {path:name,revision:hash(content),next:'Submit scene.json or video_compute replace to compile the drawing.'};
}
export function programSettings(program,base){
  const fps=program.fps??base.fps;
  const seconds=program.seconds??(program.duration==null?base.seconds:program.duration/fps);
  return canvasSettings({fps,seconds,width:program.width??base.width,height:program.height??base.height});
}
// A new scene replaces overrides belonging to removed source layers. Other
// compositions and incremental edits keep their own refinement state.
export function replacementValues(manifest,values,plan){
  if(!plan?.scene||plan.preserve)return values;
  return replaceScene({manifest,values},plan.scene.id,plan.scene).values;
}
export function proposalConfig(root,manifest,id,input,task,settings,priorSounds){
  const brief=effectiveBrief(task);
  const files=taskMedia(root,manifest,task,input);
  for(const path of priorSounds?.keys()??[])if(!files.some(f=>f.path===path))files.push({path,name:path.split('/').at(-1),kind:'audio'});
  const intent=creationIntent({prompt:brief,id,doc:{manifest}});
  const config={id,settings,files,brief,intent,assertions:expectations(intent),casualAd:task.casualAd===true,requirementRevision:task.requirementRevision??0};
  config.expectedSubjects=requestedSubjects(brief,config.assertions);
  const requestedAutoSound=Object.hasOwn(task,'autoSound')?task.autoSound:input.autoSound;
  config.autoSound=automaticSound(input,brief,requestedAutoSound);
  config.finalAudio=config.autoSound||!!input.soundtrack||!!input.objects.some(n=>n.sound);
  return config;
}
// Track only untouched additions made by the host to an unapproved draft.
// An explicit program submission establishes authorship of every supplied row.
function provisionalSound(task,scene,source,scored,previous){
  if(task.design||source.autoSound||source.soundtrack||Array.isArray(source.resourcePlan)&&source.resourcePlan.some(r=>r?.kind==='audio'))return;
  const present=new Set([...scene.objects,...source.objects].map(row=>row.id));
  const rows=new Map();
  for(const row of scored.objects){
    if(row.kind!=='audio'||row.path&&task.required?.includes(row.path))continue;
    const digest=hash(JSON.stringify(row));
    if(!present.has(row.id)||previous?.rows.get(row.id)===digest)rows.set(row.id,digest);
  }
  if(rows.size)return {start:task.briefStart??0,rows};
}

// Never edit the previous candidate. On a change of assignment recompile
// the patch against its authored tracks, including any edited automatic ones.
export function currentSoundInput(input,task,prior,values){
  const auto=prior?.provisionalSound;
  if(!auto||auto.start===(task.briefStart??0)||task.design)return input;
  const graph=layerGraph(prior.scene,values);
  const edited=new Set();
  function rememberEdits(record){
    for(const [key,value] of Object.entries(record)){
      if(auto.rows.has(key))edited.add(key);
      if(auto.rows.has(value))edited.add(value);
      if(value&&typeof value==='object')rememberEdits(value);
    }
  }
  rememberEdits(values);
  const dropped=new Set();
  for(const row of input.objects){
    if(!auto.rows.has(row.id)||auto.rows.get(row.id)!==hash(JSON.stringify(row)))continue;
    const node=graph.nodes.get(row.id);
    if(!node||edited.has(row.id)||[node,...graph.ancestors(node)].some(n=>n.disabled||n.locked||n.protect?.length))continue;
    dropped.add(row.id);
  }
  if(!dropped.size)return input;
  const next={...input,objects:input.objects.filter(row=>!dropped.has(row.id))};
  // completeSound adds new targets to authored simulation events.
  if(input.simulation?.events)next.simulation={...input.simulation,events:input.simulation.events.map(event=>
    event.targets?.some(id=>dropped.has(id))?{...event,targets:event.targets.filter(id=>!dropped.has(id))}:event)};
  return next;
}
export function compileProposal(root,manifest,id,input,task,base,preserve,priorSources,priorSounds,previous){
  const settings=programSettings(input,task.settings??base);
  const config=proposalConfig(root,manifest,id,input,task,settings,priorSounds);
  let {program}=prepareDraft(input,config);
  const cues=[],source=program;
  if(config.autoSound)program=completeSound(program,Array.isArray(program.resourcePlan)&&program.resourcePlan.some(n=>n?.kind==='audio')?
    {...config,onCue:cue=>cues.push(cue)}:config);
  const arranged=program.objects.some(n=>n.sound)?arrange(program,config):{program,config};
  let compiled,deferred;
  try{
    // Reading the source after the authoring write is valid as well.
    // Final verification checks the live ledger and the current media bytes.
    const deferMotion=Array.isArray(program.resourcePlan)&&program.resourcePlan.some(q=>q?.kind==='motion');
    compiled=compileScene(arranged.program,{...arranged.config,deferReferenceAnalysis:true,deferMotion},manifest.resources?.portable);
    deferred=compiled.pendingMotion;
  }catch(error){
    // A partial shot or layer batch is not an application candidate yet.
    // Recompile the full authoring program on every subsequent edit.
    const preview=previewInputs(arranged.program,arranged.config);
    compiled=compileScene(preview.program,preview.config,manifest.resources?.portable);
    deferred=error.message;
  }
  if(preserve){
    const rows=new Map(preserve.objects.map(row=>[row.id,row]));
    const untouched=new Set(input.objects.filter(row=>rows.has(row.id)&&
      JSON.stringify(row)===JSON.stringify(rows.get(row.id))).map(row=>row.id));
    const scene=compiled.scene;
    compiled.scene={...preserve,...scene,timing:{...preserve.timing,...scene.timing},
      objects:scene.objects.map(row=>untouched.has(row.id)?rows.get(row.id):row)};
  }
  const doc=replaceScene({manifest,values:{}},id,compiled.scene);
  const drawings=program.components?.length?task.drawings:{};
  const {next,sources}=attachDrawings(root,doc,program,drawings,id,priorSources);
  const plan={...arranged,cues,preserve,deferred,pendingMotion:compiled.pendingMotion,original:program,drawings,sources,subjects:compiled.subjects,needsMotion:compiled.needsMotion,assets:compiled.assets,
    scene:compiled.scene,revision:hash(JSON.stringify(compiled.scene))};
  if(config.autoSound||previous)plan.provisionalSound=provisionalSound(task,manifest.compositions.find(c=>c.id===id),source,program,previous);
  for(const [path,bytes] of priorSounds??[])if(compiled.assets.includes(path))(plan.sounds??=new Map()).set(path,bytes);
  return {plan,text:projectText(next.manifest)};
}
// Unbound references (e.g. a gameplay example) are intentionally absent
// from the timeline. Include them in the private proof copy, never in export.
export function referencePaths(plan,task){
  return plan?plan.config.files.filter(f=>f.reference).map(f=>f.path):task?.references??[];
}
export function checkList(previous,id,checks){
  if(!Array.isArray(checks))throw Error('checks 需要数组');
  return projectText([...JSON.parse(previous??'[]').filter(c=>c.composition!==id),...checks.map(c=>({...c,composition:id}))]);
}
