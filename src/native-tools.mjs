import {unitWarnings} from '../runtime/requirement-evidence.mjs';
import {requireDesign,designInfo} from './design-review.mjs';
import {sceneProgram} from '../runtime/creation-native.mjs';
import {afterWrite,watch,watching} from './author-watch.mjs';
import {authorTools} from './author-tools.mjs';
import {workspaceTool,resetWorkspace,runtimeStatus} from './author-workspace.mjs';
import {authoring,beginFields,beginTask,profileOnly,selectProfile,currentSoundInput,proposalConfig,compileProposal,stageDrawing,programSettings,taskMedia} from './authoring-session.mjs';
import {directives,effectiveBrief,requestedProfile} from '../runtime/src/turn-directives.mjs';
import {extractRotation} from '../runtime/creation-motion.mjs';
import {taskMediaBindings} from './task-media.mjs';
import {adDirection,authoringCapabilities} from './video-guide.mjs';
import {expand} from '../runtime/creation-layer.mjs';
import {creationDefaults} from '../runtime/creation-defaults.mjs';
// Native compositions and Studio drafts share the same computation, append,
// patch and query implementations. The storage adapter owns commit semantics.
import {z} from 'zod';
import {appendTool} from './scene-append.mjs';
import {patchTool} from './scene-patch.mjs';
import {computeTool} from './scene-compute.mjs';
import {queryContext,scopedPage} from './creation-query.mjs';
import {hash,projectText} from './files.mjs';
import {listMedia} from '../runtime/media-library.mjs';
import {attachDrawings,drawingBundle} from '../runtime/generated-art.mjs';
import {createCodeVideoPipeline,collectCodeVideoFonts} from './code-video-pipeline.mjs';

const file='vidbricks-project.json',composition=z.string().optional(),page=z.number().int().positive().optional();
const base={composition,revision:z.string().describe('Use sceneRevision from video_task or the latest scene write. Not a file, layer or render hash.').optional()};
const nativeView=current=>({...current,duration:current.timing?.duration??current.duration,events:current.timing?.events??[]});
const sceneHash=current=>hash(JSON.stringify(nativeView(current)));
const item=z.record(z.string(),z.unknown());
export const nativeTools={
  ...Object.fromEntries(Object.entries(authorTools).map(([name,[description,shape]])=>[name,[description,{...shape,composition}]])),
  video_image:['Reopen a reference by source path or its number from video_begin. Use video_frames for arbitrary frames.',{composition,image:z.number().int().positive().optional(),source:z.string().min(1).optional()}],
  video_begin:['Bind prompt, settings, reference paths, required originals, referenceOnly (inspect without placing) and excluded paths. Preserve user choices. Use only user-authorized material. To change checks on an existing task or draft, send only reviewProfile (general or game-ad). Explicit user controls take priority. autoSound opts into automatic scoring.',{composition,...beginFields}],
  video_task:['Read the selected composition, revision, current edit scope, staging options and detected video_run languages. Sections include layers, assets, editable drawings and observation evidence. Long results use page.',{composition,page,section:z.enum(['task','layers','assets','evidence','instruction','history','drawings']).optional()}],
  video_context:['Read one staged native layer by id and optional fields or absolute [from,to) frame interval.',{composition,page,id:z.string(),fields:z.array(z.string()).optional(),from:z.number().int().optional(),to:z.number().int().optional()}],
  video_append:['Append native objects or App kind layers (ellipse, rectangle, text, group, audio, image, video) with unique IDs. Optional shot uses shot-relative keys.',{...base,objects:z.array(item).min(1),shot:z.object({name:z.string(),from:z.number().int(),to:z.number().int()}).optional()}],
  video_patch:['Patch native layers by id and changes including text, color, pivot, size, opacity, keys (props merge, keyEdits update existing frames), or upsert timing events.',{...base,patches:z.array(z.object({id:z.string(),changes:item})).optional(),events:z.array(item).optional()}],
  video_compute:[computeTool().description+' In replace mode return a Studio scene with objects and no id to compile repeat, parts, simulation and editableSets. Or return a native {...scene,objects} with its id. Use project media paths for sound.',{...base,page,expression:z.string(),mode:z.enum(['inspect','append','patch','replace'])}]
};
function taskCapabilities(surface,workspace,context,task,design){
  const capabilities={...authoringCapabilities(surface),...runtimeStatus()};
  if(workspace.bound)capabilities.target='Stage a task candidate. Application is outside this tool channel.';
  const readOnly=context?.mode==='consult';
  const choice=context?.access==='awaiting_choice';
  const review=design&&!['approved','relayed'].includes(design.status);
  if(readOnly||choice||review||context?.mode==='selection'){
    if(surface==='window')capabilities.selection='Read the current scope and revision with studio_selection. Inspect with studio_layers.';
    if(surface==='project')capabilities.selection='Inspect layers and revision with video_layers.';
    if(readOnly||choice||review){
      const reason=readOnly?'Read only.':choice?'Wait for the user to choose.':'Wait for user approval of the current design.';
      capabilities.target=reason+' Inspect and experiment in work/ without staging.';
      capabilities.scene=capabilities.target;
    }else{
      capabilities.scene='Stage within the user scope via studio_preview. Edits may also come from a workFile.';
    }
    capabilities.source=capabilities.scene;
    delete capabilities.stageFile;
  }
  if(task.casualAd)capabilities.specialist=adDirection(effectiveBrief(task),{active:true});
  return capabilities;
}
export function nativeTool(root,workspace,stage,name,args,signal,surface,ledger){
  const run=async()=>{
    const result=await executeNative(root,workspace,stage,name,args,signal,surface,ledger);
    if(!result.details?.written?.length||!ledger)return result;
    const current=JSON.parse(workspace.read(file)).compositions.find(s=>!args.composition||s.id===args.composition);
    const task=authoring(ledger,current.id);
    if(task.pendingDrawing)return result;
    return afterWrite(task,result,async query=>{
      const input={...query,composition:current.id};
      if(workspace.capture)return workspace.capture(input);
      const {observe}=await import('./agent-observe.mjs');
      return observe(root,'video_frames',input,signal,{workspace,sounds:ledger.plan(current.id)?.sounds});
    },signal);
  };
  return ledger?ledger.capture(name,run):run();
}
async function executeNative(root,workspace,stage,name,args,signal,surface,ledger){
  const raw=workspace.read(file),manifest=JSON.parse(raw);
  const index=manifest?.compositions?.findIndex(s=>!args.composition||s.id===args.composition);
  if(index==null||index<0)throw Error('请指定已有合成，可用 ID '+(manifest.compositions??[]).map(s=>s.id).join(', '));
  const original=manifest.compositions[index],duration=original.timing?.duration??original.duration;
  const {width,height,fps,id}=original,task=authoring(ledger,id);
  if(['video_write','video_stage_file','video_append','video_patch'].includes(name)||name==='video_compute'&&args.mode!=='inspect')
    requireDesign(task);
  const settings=task.settings??{width,height,fps,seconds:duration/fps};
  const scene=nativeView(original);
  const codeVideoPipeline=manifest.runtimeVersion===1?createCodeVideoPipeline({directory:root,manifest,scene:original,
    fontPaths:collectCodeVideoFonts(...(manifest.compositions??[])),mode:'preview'}):null;
  const text=JSON.stringify(scene),revision=hash(text);
  // A write receipt historically returned the proposal hash. Accept it
  // only while that exact proposal is current. Never accept a file hash.
  if(args.revision&&args.revision!==revision&&args.revision!==workspace.proposalRevision?.())
    throw Error('合成已变化或版本类型不匹配，请读取 video_task 的 sceneRevision 并核对当前内容。文件、图层、画面版本不能用于合成写入');
  const staged=async(text,plan)=>{
    const receipt=await stage(file,text,plan);
    const current=JSON.parse(workspace.read(file)).compositions.find(s=>s.id===id);
    return {...receipt,proposalRevision:receipt.revision,sceneRevision:sceneHash(current)};
  };
  ledger?.selectAuthor?.(task,name==='video_begin');
  const result=value=>({details:{revision,...(name==='video_task'?{section:args.section??'task',returned:'text'}:{})},content:[{type:'text',text:scopedPage(root,JSON.stringify(value),args.page)}]});
  if(name==='video_image'){
    if(args.source!=null&&args.image!=null)throw Error('请仅指定 source 或 image');
    const asset=args.source??task.references?.[args.image-1];
    if(!asset)throw Error('请先通过 video_begin 绑定参考路径，或直接用 video_pick');
    const {observe}=await import('./agent-observe.mjs');
    const r=await observe(root,'video_frames',{asset,frames:[0],maxEdge:720,composition:id},signal);
    return {...r,details:{...r.details,image:args.image}};
  }
  if(name==='video_begin'){
    if(profileOnly(task,args)){
      if(selectProfile(task,args.reviewProfile))workspace.profileChanged?.();
      return result({reviewProfile:task.casualAd?'game-ad':'general',casualAd:!!task.casualAd,
        specialist:task.casualAd?adDirection(effectiveBrief(task),{active:true}):undefined});
    }
    // A client can add context without replacing the user's original
    // instructions or dropping media selected in the editor.
    const brief=workspace.bound?{...args,prompt:task.prompt||args.prompt,settings:args.settings??task.settings,
      history:args.history??task.history,reviewProfile:task.userReviewProfile??args.reviewProfile??(task.casualAd?'game-ad':'general'),
      references:[...new Set([...task.userReferences??[],...args.references??task.references??[]])],
      required:[...new Set([...task.userRequired??[],...args.required??task.required??[]])],
      referenceOnly:[...new Set([...task.userReferenceOnly??[],...args.referenceOnly??task.referenceOnly??[]])],
      excluded:[...new Set([...task.userExcluded??[],...args.excluded??task.excluded??[]])],
      autoSound:task.autoSound??args.autoSound}:{...args,reviewProfile:requestedProfile(directives(args.prompt),args.reviewProfile)};
    const retained=workspace.bound&&{mediaBase:task.mediaBase,userReferences:task.userReferences,userRequired:task.userRequired,
      userReferenceOnly:task.userReferenceOnly,userExcluded:task.userExcluded,mentions:task.mentions,
      drawings:task.drawings,pendingDrawing:task.pendingDrawing,delivery:task.delivery,
      briefStart:task.briefStart,userReviewProfile:task.userReviewProfile};
    const info=beginTask(task,brief,settings,listMedia(root,manifest,{fonts:true}));
    if(retained)Object.assign(task,retained);
    else task.declaredBy='agent';
    info.reviewProfile=task.casualAd?'game-ad':'general';
    if(info.casualAd)info.specialist=adDirection(effectiveBrief(task),{active:true});
    if(workspace.bound&&brief.prompt!==args.prompt){
      task.authorBrief=args.prompt;
      task.authorBriefStart=task.briefStart??0;
      return result({...info,prompt:task.authorBrief,userPrompt:task.prompt});
    }
    if(!workspace.bound){
      resetWorkspace(task);
      watch(task,{action:'unwatch'});
      ledger?.reset();
    }
    return result(info);
  }
  const drawing=()=>{
    const pending=workspace.sources??(workspace.proposal&&new Map(workspace.proposal().filter(c=>c.name.startsWith('src/')).map(c=>[c.name,c.after])));
    const bundle=drawingBundle(root,manifest,pending);
    return {...bundle,pending};
  };
  if(name==='video_task'&&args.section==='drawings'){
    const {files,components}=drawing();
    return result({components,files:Object.keys({...files,...task.drawings})});
  }
  const context=workspace.currentContext?.();
  const binding=context?{mediaBindings:context.mediaBindings,excluded:context.excluded,referenceOnly:context.referenceOnly,taskRevision:context.taskRevision,baseRevision:context.baseRevision,scope:context.scope,
    access:context.access,reviewProfile:context.reviewProfile,origins:context.origins,autoSound:context.autoSound}:{reviewProfile:task.casualAd?'game-ad':'general',
    mediaBindings:taskMediaBindings(root,manifest,task),excluded:task.excluded,referenceOnly:task.referenceOnly};
  if(name==='video_task'&&args.section==='instruction')return result({...binding,prompt:task.authorBrief??task.prompt??'',userPrompt:task.authorBrief?task.prompt:undefined,settings,references:task.references,required:task.required,...Object.hasOwn(task,'autoSound')?{autoSound:task.autoSound}:{} });
  if(name==='video_task'&&args.section==='history')return result(task.history??[]);
  if(name==='video_task'&&args.section==='evidence')return result({...ledger?.summary(),watch:watching(task),providerInput:ledger?.providerInput?.()});
  if(name==='video_task'){
    if(args.section==='assets')return result(taskMedia(root,manifest,task));
    if(args.section==='layers')return result(scene.objects.map(({id,component,from,to,parentId,editGroup,anchor,link})=>({id,component,from,to,parentId,editGroup,anchor,link})));
    const design=designInfo(task),capabilities=taskCapabilities(surface,workspace,context,task,design);
    return result({...binding,snapshotAt:context?.snapshotAt,revision,sceneRevision:revision,proposalRevision:context?.proposalRevision??workspace.proposalRevision?.(),previewRevision:workspace.previewRevision,id,settings,design,brief:task.prompt,references:task.references,required:task.required,duration,events:scene.events,objects:scene.objects.length,capabilities,codeVideoPipeline});
  }
  if(name==='video_context')return result({...queryContext(root,args,scene),codeVideoPipeline});
  const prior=ledger?.plan(id);
  const authored=prior?.native?undefined:prior?.original;
  const matches=!prior||prior.revision===hash(JSON.stringify(original));
  if(Object.hasOwn(authorTools,name)){
    const {prompt,references,required,authorBrief}=task;
    const watched=name==='video_workspace'&&watch(task,args);
    if(watched)return watched;
    const getCurrent=()=>{
      const live=JSON.parse(workspace.read(file));
      const current=live.compositions.find(s=>s.id===id);
      if(!current)throw Error('合成已变化，请重新读取');
      const plan=ledger?.plan(id);
      const native=JSON.stringify(nativeView(current));
      const program=!plan?.native&&plan?.revision===hash(JSON.stringify(current))&&plan.original;
      return {scene:program?JSON.stringify(program):task.prompt&&!current.objects.length?'{"objects":[]}':native,
        manifest:live,values:workspace.values??JSON.parse(workspace.read('vidbricks-refine.json')??'{}'),
        drawings:{...drawing().files,...task.drawings},sceneRevision:hash(native)};
    };
    return workspaceTool({owner:task,workspaceFile:workspace.workspaceFile,root,id,manifest,settings,task:{prompt,authorBrief,references,required,composition:id,...workspace.context,...binding},assets:taskMedia(root,manifest,task),getCurrent,
      // Compile a private sketch. No stage, plan, final receipts or watch.
      renderDesign:async(input,files,query)=>{
        const sketch={...task,drawings:{},autoSound:false};
        for(const [key,content] of files)stageDrawing(sketch,key,content);
        const program=sceneProgram(input,id);
        if(!Array.isArray(program?.objects)||program.id!==undefined)
          throw Error('临时设计稿请使用顶层含 objects 的场景文件');
        const {plan,text}=compileProposal(root,manifest,id,program,sketch,settings,undefined,workspace.sources);
        const doc={manifest:JSON.parse(text),values:{positions:{},landings:{}}};
        const {observe}=await import('./agent-observe.mjs');
        return observe(root,'video_frames',{composition:id,...query},signal,
          {doc,previewOnly:true,sources:plan.sources,sounds:plan.sounds});
      },
      stage:(target,content,expected)=>executeNative(root,workspace,stage,'video_write',{composition:id,path:target,content,revision:expected},signal,surface,ledger),
      capture:async(source,frame,options)=>{
        const query={...options,composition:id,frames:[frame],...(source==='draft'?{}:{asset:source})};
        if(workspace.capture)return workspace.capture(query);
        const {observe}=await import('./agent-observe.mjs');
        const {original:before,candidate,...input}=query;
        if(candidate)throw Error('candidate 只用于窗口精修');
        if(source==='original')delete input.asset;
        return observe(root,'video_frames',input,signal,before||source==='original'?{previewOnly:true}:{workspace,sounds:prior?.sounds});
      }},name,args,signal);
  }
  const useProgram=authored&&(name==='video_append'||name==='video_patch'||['append','patch'].includes(args.mode));
  if(useProgram&&!matches)throw Error('原生图层已独立修改，请读取当前版本并重新绑定场景，避免覆盖改动');
  const appendProgram=task.prompt&&!authored&&!original.objects.length&&(name==='video_append'||args.mode==='append');
  const buffer=useProgram?JSON.stringify(authored):appendProgram?'{"objects":[]}':text;
  const writer={settings,read:()=>workspace.read(file)===raw?buffer:null,execute:async(_,{content})=>{
    workspace.assertSceneWrite?.();
    if(workspace.read(file)!==raw)throw Error('工程已变化，请重读并重试');
    let next=sceneProgram(JSON.parse(content),id);
    // Both direct and computed appends can introduce authoring constructs into
    // an existing native composition. Keep the untouched original rows verbatim.
    let preserve=useProgram?prior.preserve:undefined;
    if(next.id===id&&(name==='video_append'||args.mode==='append')&&
        next.objects.slice(original.objects.length).some(n=>n.repeat||n.sound||n.part||n.resourceId||n.motion)){
      preserve=original;
      next={objects:next.objects,events:next.events,shots:next.shots};
    }
    // A Studio program has no native composition identity. Compile it
    // before staging, without treating its expression fields as native keys.
    if(next.id===undefined&&Array.isArray(next.objects)){
      const start=performance.now();
      if(useProgram)next=currentSoundInput(next,task,prior,workspace.values??{});
      let compiled=compileProposal(root,manifest,id,next,task,settings,preserve,workspace.sources,prior?.sounds,useProgram?prior.provisionalSound:undefined);
      if(Array.isArray(compiled.plan.original.resourcePlan)&&compiled.plan.original.resourcePlan.length){
        const {trialProposal}=await import('./resource-trials.mjs');
        const values=workspace.values??JSON.parse(workspace.read('vidbricks-refine.json')??'{}');
        compiled=await trialProposal(root,manifest,values,compiled,task,signal);
      }
      const {plan,text:proposal,resourceTrials}=compiled;
      const compileMs=Math.round(performance.now()-start);
      signal?.throwIfAborted();
      if(workspace.read(file)!==raw)throw Error('工程已变化，请重读并重试');
      const receipt=await staged(proposal,plan);
      if(resourceTrials)receipt.resourceTrials=resourceTrials;
      receipt.performance={compileMs};
      const warnings=unitWarnings(plan.scene,{});
      if(warnings.length)receipt.unitWarnings=warnings;
      if(plan.deferred)Object.assign(receipt,{final:false,pending:plan.deferred});
      ledger?.recordPlan(plan.scene,plan.subjects,plan);
      task.settings=plan.config.settings;
      task.pendingDrawing=false;
      return {details:{written:['scene.json'],...receipt},content:[{type:'text',text:JSON.stringify(receipt)}]};
    }
    if(!Array.isArray(next.objects)||next.id!==original.id)throw Error('请保留原生合成的标识');
    // A partial replacement inherits the native contract (including the
    // layer version). Resolve the clock before expanding any layer.
    const flat=next.duration,clock=next.timing?.duration;
    if(flat!==undefined&&flat!==duration&&clock!==undefined&&clock!==duration&&clock!==flat)
      throw Error('合成 duration 与 timing.duration 不一致');
    const changedDuration=flat!==undefined&&flat!==duration?flat:
      clock??flat??Math.round((next.seconds??settings.seconds)*(next.fps??settings.fps));
    if(!Number.isSafeInteger(changedDuration)||changedDuration<=0)throw Error('合成 duration 需为正整数帧');
    const canvas=programSettings({...next,seconds:undefined,duration:changedDuration},settings);
    if(next.seconds!==undefined&&Math.round(next.seconds*canvas.fps)!==changedDuration)
      throw Error('合成 seconds 与 duration 不一致');
    delete next.seconds;
    const events=next.events??next.timing?.events??original.timing?.events??[];
    next={...original,...next,width:canvas.width,height:canvas.height,fps:canvas.fps,duration:changedDuration,events,
      ...(original.timing||next.timing?{timing:{...original.timing,...next.timing}}:{})};
    const files=listMedia(root,manifest,{fonts:true});
    const media=new Map(files.map(f=>[f.path,f]));
    const ids=new Set();
    next.objects=next.objects.map(row=>{
      if(!row?.id||ids.has(row.id))throw Error('缺少或重复的图层 ID '+row?.id);
      ids.add(row.id);
      let layer=row;
      if(row.kind){
        if(row.sound||row.repeat)throw Error('原生工程请提供音频素材路径，并用 video_compute 展开重复层');
        const normalized=creationDefaults({objects:[row]},{settings:canvas,files}).objects[0];
        layer=expand(normalized,{...next,timing:{...next.timing,duration:changedDuration}},media,0,1);
      }else{
        if(row.keys?.some(k=>k.rotate!==undefined||k.rotation!==undefined)){
          if(row.effects?.some(e=>e.id?.startsWith('vb-rotate-')))
            throw Error(row.id+' 已有角度轨道，请直接修改 effects 中的旋转关键帧，避免重复旋转');
          extractRotation(row,fps);
        }
        for(const key of ['text','color'])if(Object.hasOwn(row,key)){
          if(key==='color'&&row.component==='Shape')row.props={...row.props,tint:row.color};
          else row.content={...row.content,[key]:row[key]};
          delete row[key];
        }
        for(const key of ['x','y','scale','rotate','rotation','fontSize','volume','motion','sound'])
          if(Object.hasOwn(row,key))throw Error(key+' 请用原生 keys、effects、typography、opacity 或 props 修改');
      }
      if(!layer.component||Object.hasOwn(Object.prototype,layer.component))throw Error('请提供有效的 component 或 kind');
      if(manifest.componentVersions)manifest.componentVersions[layer.component]??=1;
      return layer;
    });
    if(original.duration===undefined)delete next.duration;
    if(original.timing||next.events?.length)next.timing={...next.timing,duration:changedDuration,events:next.events??next.timing?.events??[]};
    delete next.events;
    manifest.compositions[index]=next;
    const receipt=await staged(projectText(manifest));
    // Native replacements supersede the Studio source. Retain generated
    // audio bytes still referenced by the new scene, never its old verdict.
    if(prior){
      const assets=new Set(next.objects.flatMap(row=>row.content?.asset?.options?.map(o=>o.path)??[]));
      const sounds=new Map([...(prior.sounds??[])].filter(([name])=>assets.has(name)));
      if(sounds.size)ledger.recordPlan(next,[],{native:true,original:next,scene:next,sounds,assets:[...assets],
        config:proposalConfig(root,manifest,id,next,task,canvas,sounds),revision:hash(JSON.stringify(next))});
      else ledger.plans.delete(id);
    }
    task.settings=canvas;
    return {details:{written:[file],...receipt},content:[{type:'text',text:JSON.stringify(receipt)}]};
  }};
  if(name==='video_write'){
    if(args.path==='scene.json')return writer.execute(name,args);
    const {files,components,pending}=drawing();
    if(Object.hasOwn(files,args.path)&&components.length){
      const update={drawings:{...files,...task.drawings}};
      stageDrawing(update,args.path,args.content);
      const drawings=update.drawings;
      const {next,sources}=attachDrawings(root,{manifest},{components},drawings,id,pending);
      signal?.throwIfAborted();
      const plan={...prior,components,drawings,sources,verdict:undefined};
      const receipt=await staged(projectText(next.manifest),plan);
      if(prior)ledger.recordPlan(original,prior.ids,plan);
      task.drawings=drawings;
      task.pendingDrawing=false;
      return {details:{written:[args.path],...receipt},content:[{type:'text',text:JSON.stringify(receipt)}]};
    }
    const reply=result(stageDrawing(task,args.path,args.content));
    reply.details.written=[args.path];
    return reply;
  }
  if(name==='video_read'){
    if(args.path==='scene.json')return result(matches&&authored||scene);
    const source=task.drawings[args.path]??drawing().files[args.path];
    if(typeof source!=='string')throw Error('当前任务没有这份绘制源码');
    return {content:[{type:'text',text:scopedPage(root,source,args.page)}]};
  }
  const append=appendTool(root,writer),patch=patchTool(root,writer);
  const tool={video_append:append,video_patch:patch,video_compute:computeTool(root,writer,append,patch)}[name];
  return tool.execute(name,{...args,revision:undefined},signal);
}
