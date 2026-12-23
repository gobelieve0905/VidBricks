import {resolveAgent,runAgent} from './agents.mjs';
import {taskChannel} from './agent-channel.mjs';
import {createAgentDraft,referencePacket,referencePrompt} from './agent-draft.mjs';
import {videoGuide} from './video-guide.mjs';
import {createTurnContext} from './turn-context.mjs';
import {createProjectWorkspaceView,projectViewDefinitions,describeProjectViewTools} from './agent-workspace-view.mjs';
import {createAgentProfile} from './agent-profile.mjs';
import {hash} from './files.mjs';
import {normalizeTurnLoop,nextTurn} from './agent-turn-loop.mjs';
import {createAgentHost} from './agent-host.mjs';
import {checkDraftOutput} from './design-review.mjs';

// One user request uses one native turn by default. An explicit turnLoop can
// reuse this channel and native session for bounded observation and revision.
const handsOff=entry=>entry.protocol==='external'&&(!entry.launcherProtocol||entry.launcherProtocol==='terminal');
export async function withAgentTools(options,tools,entry=resolveAgent(options)){
  const externalHandoff=handsOff(entry);
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal??new AbortController().signal,controller.signal]);
  const context=createTurnContext(tools.context);
  // Every task gets one Host for both native and external entry points. A
  // caller may provide a longer-lived Host when several panels share a run.
  const agentHost=options.agentHost??createAgentHost({root:options.cwd,selection:context});
  const ownsAgentHost=!options.agentHost;
  const contextTools={
    context:{description:'Read the canonical VidBricks context for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    skill:{description:'Read the default VidBricks Skill loaded for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    profile:{description:'Read the effective prompt, Skill, context and tool catalog hashes for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
  };
  const invitation=tools.catalog.studio_selection&&{
    catalog:{...tools.catalog,request:{description:'Read the original user request, active selection, references and any attached frame.',
      inputSchema:{type:'object',properties:{},additionalProperties:false}}},
    execute(name,args,stop){
      if(name!=='request')return tools.execute(name,args,stop);
      if(externalHandoff)options.report?.({phase:'handoffRead'});
      return {content:[{type:'text',text:options.prompt},{type:'text',text:JSON.stringify(context)},...options.images??[]]};
    }
  };
  const skill=videoGuide('skill');
  const catalog={...(invitation?.catalog??tools.catalog),...contextTools};
  const legacyProject=Object.hasOwn(tools.catalog,'project_replace');
  if(!legacyProject)for(const [name,spec] of Object.entries(describeProjectViewTools()))
    if(!Object.hasOwn(catalog,name))catalog[name]=spec;
  const projectViewEnabled=!legacyProject&&Object.hasOwn(catalog,'project_context');
  let projectView;
  let profile;
  const execute=async(name,args,stop)=>{
    if(name==='context')return {content:[{type:'text',text:JSON.stringify(context)}]};
    if(name==='skill')return {content:[{type:'text',text:skill}]};
    if(name==='profile')return {content:[{type:'text',text:JSON.stringify(profile)}]};
    if(projectViewEnabled&&projectView&&Object.hasOwn(projectViewDefinitions,name))
      return {content:[{type:'text',text:JSON.stringify(projectView.execute(name,args))}]};
    return (invitation?.execute??tools.execute)(name,args,stop);
  };
  let link;
  try{
    link=await taskChannel({...tools,entry,signal,root:options.cwd,context,skill,catalog,execute});
    projectView=createProjectWorkspaceView({root:options.cwd,taskScratchpad:link.folder,agentCwd:options.cwd});
    const workspace={...projectView.boundaries,mountHash:hash(JSON.stringify(projectView.manifest()))};
    const basePacket=referencePacket({request:options.prompt,context,link,images:options.images,catalog,skill});
    const basePrompt=referencePrompt(basePacket);
    profile=createAgentProfile({request:options.prompt,effectivePrompt:basePrompt,context,catalog,skill,entry,
      model:options.model,thinking:options.thinking,permissionProfile:context.permissionProfile,workspace,
      injectionLayer:entry.protocol==='codex'&&!options.session?'developerInstructions+userPrompt':'userPrompt'});
    options.report?.({phase:'agentProfile',profile});
    const packet=referencePacket({request:options.prompt,context,link,images:options.images,catalog,skill,profile});
    link.writeContext(packet);
    const prompt=referencePrompt(packet);
    const target=externalHandoff&&context&&{composition:context.composition,frame:context.frame,
      names:context.selectedLayers?.map(row=>row.name||row.id),requestedModel:options.model,
      requestedThinking:options.thinking,profile};
    const runOptions={...options,signal,prompt,ticket:link.ticket,taskFolder:link.folder,taskCommand:link.command,target,agentHost,
      developerInstructions:skill,agentProfile:profile,
      capabilityDetails:{...options.capabilityDetails,codeVideoRuntime:'vidbricks-task-v1',
        codeVideoPipelineFingerprint:projectView.codeVideoPipeline?.fingerprint,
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
        ?referencePrompt(referencePacket({request:decision.prompt,context,link,images:options.images,catalog,skill,profile}))
        :decision.prompt;
      const nextOptions={...runOptions,prompt:nextPrompt,
        ...(result?.session?{nativeSession:result.session}: {})};
      result=await Promise.race([runAgent(nextOptions,entry),link.failure]);
      turns++;
    }
    return {...result,...turnLoop?{turns,turnLoop:{schema:turnLoop.schema,maxTurns:turnLoop.maxTurns}}:{}};
  }finally{
    controller.abort();
    await link?.close();
    if(ownsAgentHost)await agentHost.close();
  }
}
export async function createWithAgent(options,request){
  const entry=resolveAgent(options);
  // During manual handoff the host is already awaiting a reply. That
  // conversation presents the pictures and relays the user's decision.
  const confirmDesign=handsOff(entry)?undefined:options.confirmDesign??request.confirmDesign;
  const draft=await createAgentDraft({...request,root:options.cwd,prompt:options.prompt,confirmDesign,
    report:options.report,signal:options.signal??new AbortController().signal});
  try{
    const result=await withAgentTools(options,draft,entry);
    const snapshot=draft.snapshot();
    if(snapshot.issue)throw Error('本次候选未通过验收。'+snapshot.issue);
    await checkDraftOutput(options.cwd,request.id,snapshot);
    return {...result,draft:snapshot};
  }finally{draft.close();}
}
