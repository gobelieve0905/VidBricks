import {resolveAgent,runAgent} from './agents.mjs';
import {taskChannel} from './agent-channel.mjs';
import {createAgentDraft} from './agent-draft.mjs';
import {videoGuide} from './video-guide.mjs';

function canonicalContext(context,link){
  return {
    ...context,
    skill:{document:'skills/vidbricks/SKILL.md',loaded:true},
    channel:{
      ticket:link.ticket,
      command:link.command,
      files:{context:'context.json',skill:'SKILL.md',catalog:'catalog.json'},
      transport:'VidBricks task channel'
    }
  };
}

function turnPrompt(raw,skill,context,link,catalog){
  const user=String(raw??'');
  const tools=Object.keys(catalog??{}).sort();
  const attachment=[
    'VidBricks 上下文附件。第一段保留用户原始要求，后续内容提供默认 Skill、选区和标注信息。',
    skill&&`【默认 Skill：skills/vidbricks/SKILL.md】\n${skill}`,
    `【本轮规范化上下文】\n${JSON.stringify(context)}`,
    `【统一工具通道】\nVidBricks · ${link.command} list。需要 VidBricks 工具时按需调用，工具参数以 catalog.json 为准。可用工具名：${tools.join(', ')}`
  ].filter(Boolean);
  return [user,...attachment].join('\n\n');
}

function agentInstructions(skill,context,link){
  return [
    'VidBricks 默认加载以下 Skill，并提供当前选区、播放头、标注和工程上下文。Agent 自主决定工具、观察方式和制作顺序。',
    `【${context.skill.document}】\n${skill}`,
    `【规范化上下文】\n${JSON.stringify(context)}`,
    'VidBricks 工具通过原生动态工具命名空间 vidbricks 提供。工具调用没有宿主预设顺序，Agent 可按需求选择。',
    `需要兼容文件通道时使用 ${link.command}，上下文和 Skill 也保存在同一任务目录。`
  ].join('\n\n');
}

// One user request, one native turn. No message replay, hidden system prompt,
// automatic steering, quality gate, provider fallback or turn limit.
export async function withAgentTools(options,tools){
  const entry=resolveAgent(options);
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal??new AbortController().signal,controller.signal]);
  const context=tools.context;
  const contextTools={
    context:{description:'Read the canonical VidBricks context for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    skill:{description:'Read the default VidBricks Skill loaded for this turn.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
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
  const execute=async(name,args,stop)=>{
    if(name==='context')return {content:[{type:'text',text:JSON.stringify(context)}]};
    if(name==='skill')return {content:[{type:'text',text:skill}]};
    return (invitation?.execute??tools.execute)(name,args,stop);
  };
  const link=await taskChannel({...tools,entry,signal,root:options.cwd,context,skill,catalog,execute});
  try{
    const attached=canonicalContext(context,link);
    link.writeContext(attached);
    const prompt=entry.protocol==='codex'?String(options.prompt??''):turnPrompt(options.prompt,skill,attached,link,catalog);
    const target=entry.protocol==='external'&&context&&{composition:context.composition,frame:context.frame,
      names:context.selectedLayers?.map(row=>row.name||row.id)};
    return await Promise.race([runAgent({...options,signal,prompt,ticket:link.ticket,target,
      ...(entry.protocol==='codex'?{agentSkill:skill,agentContext:attached,agentInstructions:agentInstructions(skill,attached,link),
        toolCatalog:catalog,toolExecute:execute}: {})},entry),link.failure]);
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
