import {imageBlock} from './agent-delivery.mjs';
import {runtimeDiagnostic} from './runtime-diagnostic.mjs';
import {prepareAgentCopy} from './agent-copy.mjs';
import {binding} from './agent-sessions.mjs';
import {resolveAgent,runAgent} from './agents.mjs';
import {taskChannel} from './agent-channel.mjs';
import {createAgentDraft} from './agent-draft.mjs';
import {referencePacket,referencePrompt,referenceMessages} from './agent-reference.mjs';
import {videoGuide,mentionedSkills} from './video-guide.mjs';
import {createTurnContext} from './turn-context.mjs';
import {createProjectWorkspaceView,projectViewDefinitions,describeProjectViewTools} from './agent-workspace-view.mjs';
import {combineUsage} from './native-usage.mjs';
import {createAgentProfile} from './agent-profile.mjs';
import {hash} from './files.mjs';
import {normalizeTurnLoop,nextTurn} from './agent-turn-loop.mjs';
import {createAgentHost} from './agent-host.mjs';
import {checkDraftOutput} from './design-review.mjs';
import {decompositionIntake,decompositionQuestionText,resolveAgentRequestMode} from './decomposition-request.mjs';

// One user request uses one native turn by default. An explicit turnLoop can
// reuse this channel and native session for bounded observation and revision.
const handsOff=entry=>entry.protocol==='external'&&(!entry.launcherProtocol||entry.launcherProtocol==='terminal');
export async function withAgentTools(options,tools,entry=resolveAgent(options)){
  const externalHandoff=handsOff(entry);
  const freeCreation=options.freeCreation===true;
  const standalone=freeCreation&&options.standaloneCreation===true;
  // Existing project turns can use the native Agent without the default Skill.
  // Keep their project resource view and studio_selection context in prompts.
  const promptFreeCreation=standalone;
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal??new AbortController().signal,controller.signal]);
  let currentRequest=options.prompt;
  const context=createTurnContext(tools.context);
  // Every task gets one Host for both native and external entry points. A
  // caller may provide a longer-lived Host when several panels share a run.
  const agentHost=options.agentHost??createAgentHost({root:options.cwd,selection:context});
  const ownsAgentHost=!options.agentHost;
  const contextTools={
    context:{description:'Read the canonical VidBricks context for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    profile:{description:'Read the effective prompt, Skill, context and tool catalog hashes for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
  };
  const requestedSkills=mentionedSkills(options.prompt);
  const requestedSkillText=requestedSkills.map(row=>row.text).join('\n\n');
  const invitation=tools.catalog.studio_selection&&{
    catalog:{...tools.catalog,request:{description:'Read the original user request, active selection, references, attached images and frame.',
      inputSchema:{type:'object',properties:{},additionalProperties:false}}},
    execute(name,args,stop){
      if(name!=='request')return tools.execute(name,args,stop);
      if(externalHandoff)options.report?.({phase:'handoffRead'});
      return {content:[{type:'text',text:currentRequest},{type:'text',text:JSON.stringify(tools.currentContext?.()??context)},...(options.images??[]).filter(imageBlock).map(b=>({...b,type:'image'}))]};
    }
  };
  const shouldLoadDefaultSkill=options.decompositionMode==='decompose'||resolveAgentRequestMode(options.prompt,{level:options.decompositionLevel,
    sourceMode:options.decompositionSourceMode,codeSourceAvailable:options.codeSourceAvailable}).mode==='decompose';
  const skill=shouldLoadDefaultSkill?videoGuide('skill'):'';
  const effectiveSkill=[skill,requestedSkillText].filter(Boolean).join('\n\n');
  if(effectiveSkill)contextTools.skill={description:freeCreation?'Read the Skill explicitly requested with @ for this turn.':'Read the VidBricks Skill loaded for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}};
  const catalog={...(invitation?.catalog??tools.catalog),...contextTools};
  const legacyProject=Object.hasOwn(tools.catalog,'project_replace');
  // A raw free-creation task is a normal workspace. It must not acquire the
  // project resource view merely because the host happens to be VidBricks.
  if(!standalone&&!legacyProject)for(const [name,spec] of Object.entries(describeProjectViewTools()))
    if(!Object.hasOwn(catalog,name))catalog[name]=spec;
  const projectViewEnabled=!standalone&&!legacyProject&&Object.hasOwn(catalog,'project_context');
  let projectView;
  let profile;
  const transports=new Set();
  const execute=async(name,args,stop)=>{
    if(name==='context')return {content:[{type:'text',text:JSON.stringify(tools.currentContext?.()??context)}]};
    if(name==='skill')return {content:[{type:'text',text:effectiveSkill}]};
    if(name==='profile'){
      if(['stdio','cli'].includes(args?.probe)){
        transports.add(args.probe);
        options.report?.({phase:'taskReady',transport:args.probe});
      }
      return {content:[{type:'text',text:JSON.stringify(profile)}]};
    }
    const start=performance.now();
    let status='error',images=0,timings;
    try{
      const response=projectViewEnabled&&projectView&&Object.hasOwn(projectViewDefinitions,name)
        ?{content:[{type:'text',text:JSON.stringify(projectView.execute(name,args))}]}
        :await (invitation?.execute??tools.execute)(name,args,stop);
      images=response.content?.filter(b=>b.type==='image').length??0;
      timings=response.details?.performance;
      status=response.isError?'error':'returned';
      return response;
    }finally{
      options.report?.({phase:'toolFinished',tool:name,images,timings,status:stop?.aborted?'cancelled':status,
        elapsedMs:Math.round(performance.now()-start)});
    }
  };
  let link;
  try{
    link=await taskChannel({...tools,entry,signal,root:options.cwd,context,skill,catalog,execute,report:options.report,
      ...(standalone?{storage:'temp'}:{})});
    if(!standalone)projectView=createProjectWorkspaceView({root:options.cwd,composition:context?.composition,taskScratchpad:link.folder,agentCwd:options.cwd});
    // The Host already hashed this exact fresh mount. Do not read every
    // original a second time just to identify the initial workspace.
    const {status,different}=standalone?{status:'unavailable',different:false}:
      runtimeDiagnostic(options.bindingRoot??options.cwd).projectCli;
    const workspace=standalone
      ?{projectRoot:options.cwd,taskScratchpad:link.folder,agentCwd:options.cwd,
        projectCli:{status:'unavailable',different:false},mountHash:agentHost.baseVersion.workspace.hash,
        freeCreation:true}
      :{...projectView.boundaries,projectCli:{status,different},mountHash:ownsAgentHost?agentHost.baseVersion.workspace.hash:
        hash(JSON.stringify(projectView.manifest()))};
    const decomposition=Object.fromEntries(Object.entries({level:options.decompositionLevel,sourceMode:options.decompositionSourceMode,codeSource:options.codeSource})
      .filter(([,value])=>value!==undefined&&value!==null&&value!==''));
    const basePacket=referencePacket({request:options.prompt,context,link,images:options.images,catalog,skill,freeCreation:promptFreeCreation,requestedSkills,
      decomposition:Object.keys(decomposition).length?decomposition:undefined});
    const message=referenceMessages(basePacket);
    const basePrompt=message();
    profile=createAgentProfile({request:options.prompt,effectivePrompt:basePrompt,context,catalog,skill:effectiveSkill,entry,
      model:options.model,thinking:options.thinking,permissionProfile:context.permissionProfile,workspace,
      injectionLayer:externalHandoff?'userPrompt':'negotiated',mode:promptFreeCreation?'free-creation':'vidbricks-project'});
    options.report?.({phase:'agentProfile',profile});
    const packet={...basePacket,profile};
    link.writeContext(packet);
    const prompt=message({profile,includeSkill:!freeCreation});
    const target=externalHandoff&&context&&{composition:context.composition,frame:context.frame,
      names:context.selectedLayers?.map(row=>row.name||row.id),requestedModel:options.model,
      requestedThinking:options.thinking,profile};
    const runOptions={...options,signal,prompt,
      promptWithoutSkill:message({profile,includeSkill:false,includeRequestedSkills:false}),
      resumePrompt:message({profile,includeSkill:false,includeRequestedSkills:false,resume:true}),
      protectProject:!!invitation&&!options.bindingRoot&&(context.mode==='consult'||context.mode==='selection'),
      onSteer:options.onSteer&&((send,mode)=>options.onSteer(send&& (async message=>{
        const receipt=await send(message);
        currentRequest+='\n'+message;
        tools.revise?.(message);
        options.report?.({phase:'steerDelivered'});
        if(!tools.onContextChange)link.writeContext({...packet,request:currentRequest,context:tools.currentContext?.()??context});
        return receipt;
      }),mode)),ticket:link.ticket,draftTicket:invitation?link.ticket:undefined,taskFolder:link.folder,taskCommand:link.command,target,agentHost,
      ...(effectiveSkill?{developerInstructions:effectiveSkill}:{}),agentProfile:profile,taskTransports:transports,allowsTaskCommand:invitation?link.allowsTaskCommand:undefined,
      capabilityDetails:{...options.capabilityDetails,tools:Object.keys(catalog),codeVideoRuntime:standalone?'native-workspace':'vidbricks-task-v1',
        codeVideoPipelineFingerprint:standalone?undefined:projectView.codeVideoPipeline?.fingerprint,
        skillHash:profile.skill.hash,skillBundleHash:profile.skill.bundleHash,
        toolCatalogHash:profile.toolCatalogHash}};
    const turnLoop=normalizeTurnLoop(options.turnLoop);
    let result=await Promise.race([runAgent(runOptions,entry),link.failure]);
    let turns=1;
    while(turnLoop){
      const decision=await nextTurn({policy:turnLoop,turn:turns,result,
        snapshot:tools.snapshot?.(),context:tools.currentContext?.()??context,profile});
      if(!decision)break;
      if(turns>=turnLoop.maxTurns)break;
      // External handoff has no resumable native session. Rebuild the same
      // canonical packet so a follow-up turn keeps the Skill, project resource
      // view and task-channel link instead of receiving an isolated sentence.
      const nextPrompt=externalHandoff
        ?referencePrompt(referencePacket({request:decision.prompt,context:tools.currentContext?.()??context,link,images:options.images,catalog,skill,profile,freeCreation:promptFreeCreation,requestedSkills,
          decomposition:Object.keys(decomposition).length?decomposition:undefined}))
        :decision.prompt;
      const nextOptions={...runOptions,prompt:nextPrompt,promptWithoutSkill:undefined,
        ...(result?.session?{nativeSession:result.session}: {})};
      const prior=result.usage;
      result=await Promise.race([runAgent(nextOptions,entry),link.failure]);
      if(prior?.updates&&result.usage?.updates)result={...result,usage:combineUsage(prior,result.usage)};
      turns++;
    }
    if(result.projectVersion){
      const initial=new Map(agentHost.baseVersion.workspace.files.map(row=>[row.path,row]));
      const changes=[];
      for(const file of result.projectVersion.workspace.files){
        const prior=initial.get(file.path);
        if(prior?.digest!==file.digest)changes.push({path:file.path,action:prior?'modified':'created',bytes:file.bytes});
        initial.delete(file.path);
      }
      for(const name of initial.keys())changes.push({path:name,action:'removed'});
      result={...result,workspaceChanges:changes};
    }
    return {...result,...turnLoop?{turns,turnLoop:{schema:turnLoop.schema,maxTurns:turnLoop.maxTurns}}:{}};
  }finally{
    controller.abort();
    await link?.close();
    if(ownsAgentHost)await agentHost.close();
  }
}

/**
 * Build the smallest shared task surface for a raw creative run. It carries
 * the user request and attachments while leaving the Agent free to choose
 * files, scripts, media tools and their order. Native and external entries
 * use the same catalog and Host workspace.
 */
export function createFreeCreationTools({prompt='',references=[],attachments=[],permissionProfile='controlled-authoring',context={}}={}){
  const turnContext=createTurnContext({
    ...context,projectId:context.projectId??'free-creation',mode:'free-creation',
    permissionProfile, references, attachments
  });
  const catalog={};
  return {
    context:turnContext,
    catalog,
    currentContext:()=>turnContext,
    snapshot:()=>({mode:'free-creation',prompt:String(prompt??''),references:[...references]}),
    async execute(name){throw Error('自由创作模式未注册工具 '+name);}
  };
}

/** Run an Agent directly in a normal workspace, without a project document. */
export async function runFreeCreation(options,request={}){
  const entry=resolveAgent(options);
  const references=Array.isArray(request.references)?request.references.filter(value=>typeof value==='string'&&value):[];
  const tools=createFreeCreationTools({prompt:options.prompt,references,attachments:options.images,
    permissionProfile:options.permissionProfile,context:request.context});
  const result=await withAgentTools({...options,freeCreation:true,standaloneCreation:true},tools,entry);
  const files=result.projectVersion?.workspace?.files??[];
  return {...result,freeCreation:true,draft:{standalone:true,source:'workspace',previewOnly:false,checked:false,
    answer:result.answer,workspace:result.projectVersion?.workspace??null,files,
    workspaceChanges:result.workspaceChanges??[]}};
}

export async function createWithAgent(options,request={}){
  const decompositionRequested=options.decompositionRequested===true||request.decompositionRequested===true;
  const route=resolveAgentRequestMode(options.prompt,{level:options.decompositionLevel,
    sourceMode:options.decompositionSourceMode,codeSourceAvailable:options.codeSourceAvailable,decompositionRequested});
  const intake=decompositionIntake({prompt:options.prompt,level:options.decompositionLevel,
    sourceMode:options.decompositionSourceMode,codeSourceAvailable:options.codeSourceAvailable,decompositionRequested});
  if(intake.needsQuestion){
    const issue=decompositionQuestionText(intake);
    return {answer:issue,decompositionIntake:intake,decompositionRequested:true,agent:options.agent??'external',draft:{previewOnly:true,checked:false,issue}};
  }
  // The route is user-facing policy. Every ordinary request uses the native
  // Agent contract, including turns that already have a VidBricks document.
  // `freeCreation` here means no default VidBricks Skill injection. The
  // existing document and its editing tools remain available to the Agent.
  if(route.mode==='decompose')options.freeCreation=false;
  else options.freeCreation=true;
  if(intake.requested){
    if(intake.level)options.decompositionLevel=intake.level;
    if(intake.sourceMode)options.decompositionSourceMode=intake.sourceMode;
    if(!intake.sourceMode&&options.codeSourceAvailable===false)options.decompositionSourceMode='pixel-only';
  }
  if(route.mode==='decompose'&&!request.doc){
    return {answer:'已确认拆解程度。请进入 VidBricks 拆解流程继续生成工程。',
      decompositionIntake:{...intake,needsQuestion:false},decompositionRequested:true,decompositionRoute:true,
      requiresVidBricksSkill:true,draft:{previewOnly:true,checked:false,issue:'等待 VidBricks 拆解工程入口'}};
  }
  // `standalone` is intentionally explicit for callers that may also supply
  // a normal VidBricks document. A missing doc is accepted for the CLI raw
  // path, while existing project turns continue through createAgentDraft.
  if(options.freeCreation===true&&(request.standalone===true||!request.doc))
    return runFreeCreation(options,{...request,context:request.context});
  const entry=resolveAgent(options);
  // During manual handoff the host is already awaiting a reply. That
  // conversation presents the pictures and relays the user's decision.
  const confirmDesign=handsOff(entry)?undefined:options.confirmDesign??request.confirmDesign;
  const draft=await createAgentDraft({...request,root:options.cwd,prompt:options.prompt,confirmDesign,
    report:options.report,signal:options.signal??new AbortController().signal});
  const readOnly=()=>draft.currentContext().mode==='consult';
  let copy;
  try{
    const previous=binding(options.cwd,options.composition,options.chat);
    const isolated=request.isolate&&!handsOff(entry)&&((!previous||previous.resume===false)&&!options.nativeSession||previous?.isolated);
    if(isolated)copy=prepareAgentCopy(options.cwd,{...request,session:request.privateNotes?undefined:options.chat,signal:options.signal,report:options.report});
    if(copy&&!readOnly())draft.connectCopy(copy);
    let result;
    try{
      result=await withAgentTools(copy?{...options,cwd:copy.cwd,bindingRoot:options.cwd}:options,draft,entry);
    }catch(error){
      if(copy&&!readOnly()&&request.onDraft){
        try{
          const raw=copy.changed();
          if(raw)await request.onDraft({...draft.snapshot(),next:raw,checked:false,previewOnly:true,
            issue:'原生工作中断，保留最近的文件修改，仅供核对。'});
        }catch{options.report?.({phase:'checkpointUnavailable'});}
      }
      throw error;
    }
    const snapshot=draft.snapshot();
    let raw;
    if(copy&&!readOnly()){
      try{raw=copy.changed();}
      catch(error){
        if(!snapshot.next)throw error;
        snapshot.nativeIssue='原生文件未能解析，已保留工具候选。'+error.message;
      }
    }
    if(raw){
      const native=draft.fromFiles(raw,request.registry,request.merge);
      if(snapshot.next&&native.previewOnly){
        snapshot.nativeIssue='原生文件另存为待核对稿，当前显示工具候选。'+native.issue;
        await request.onDraft?.({...native,plan:undefined,output:undefined,sources:request.sources,changes:undefined,affected:undefined});
      }else{
        Object.assign(snapshot,native);
        await request.onDraft?.(snapshot);
      }
    }
    if(snapshot.issue&&!snapshot.previewOnly)throw Error('本次候选未通过验收。'+snapshot.issue);
    try{await checkDraftOutput(options.cwd,request.id,snapshot,draft.outputReview());}
    catch(error){
      if(error.code!=='MOTION_UNVERIFIED')throw error;
      // Preserve the original candidate for inspection and manual editing.
      // An automatic handoff must not publish an unverified draft.
      snapshot.checked=false;
      snapshot.scopeNote=[snapshot.scopeNote,error.message].filter(Boolean).join(' ');
      if(!request.isolate)Object.assign(snapshot,{previewOnly:true,issue:error.message});
    }
    return {...result,draft:snapshot};
  }finally{try{copy?.close();}finally{draft.close();}}
}
