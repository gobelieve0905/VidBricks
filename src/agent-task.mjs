import {resolveAgent,runAgent} from './agents.mjs';
import {taskChannel} from './agent-channel.mjs';
import {createAgentDraft,referencePacket,referencePrompt} from './agent-draft.mjs';
import {videoGuide} from './video-guide.mjs';
import {createTurnContext} from './turn-context.mjs';
import {createProjectWorkspaceView,projectViewDefinitions,describeProjectViewTools} from './agent-workspace-view.mjs';
import {createAgentProfile} from './agent-profile.mjs';
import {hash} from './files.mjs';

// One user request, one native turn. No message replay, hidden system prompt,
// automatic steering, quality gate, provider fallback or turn limit.
export async function withAgentTools(options,tools){
  const entry=resolveAgent(options);
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal??new AbortController().signal,controller.signal]);
  const context=createTurnContext(tools.context);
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
      if(entry.protocol==='external')options.report?.({phase:'handoffRead'});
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
  const link=await taskChannel({...tools,entry,signal,root:options.cwd,context,skill,catalog,execute});
  try{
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
    const target=entry.protocol==='external'&&context&&{composition:context.composition,frame:context.frame,
      names:context.selectedLayers?.map(row=>row.name||row.id),requestedModel:options.model,
      requestedThinking:options.thinking,profile};
    const runOptions={...options,signal,prompt,ticket:link.ticket,target,
      developerInstructions:skill,agentProfile:profile,
      capabilityDetails:{...options.capabilityDetails,codeVideoRuntime:'vidbricks-task-v1',
        codeVideoPipelineFingerprint:projectView.codeVideoPipeline?.fingerprint,
        skillHash:profile.skill.hash,toolCatalogHash:profile.toolCatalogHash}};
    return await Promise.race([runAgent(runOptions,entry),link.failure]);
  }finally{
    controller.abort();
    await link.close();
  }
}
export async function createWithAgent(options,request){
  const draft=await createAgentDraft({...request,root:options.cwd,prompt:options.prompt,
    report:options.report,signal:options.signal??new AbortController().signal});
  try{
    const result=await withAgentTools(options,{...draft});
    return {...result,draft:draft.snapshot()};
  }finally{draft.close();}
}
