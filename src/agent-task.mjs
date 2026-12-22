import {resolveAgent,runAgent} from './agents.mjs';
import {taskChannel} from './agent-channel.mjs';
import {createAgentDraft} from './agent-draft.mjs';

// One user request, one native turn. No message replay, hidden system prompt,
// automatic steering, quality gate, provider fallback or turn limit.
export async function withAgentTools(options,tools){
  const entry=resolveAgent(options);
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal??new AbortController().signal,controller.signal]);
  const context=tools.context;
  const invitation=tools.catalog.studio_selection&&{
    catalog:{...tools.catalog,request:{description:'Read the original user request, active selection, references and any attached frame.',
      inputSchema:{type:'object',properties:{},additionalProperties:false}}},
    execute(name,args,stop){
      if(name!=='request')return tools.execute(name,args,stop);
      if(entry.protocol==='external')options.report?.({phase:'handoffRead'});
      return {content:[{type:'text',text:options.prompt},{type:'text',text:JSON.stringify(context)},...options.images??[]]};
    }
  };
  const link=await taskChannel({...tools,...invitation,entry,signal,root:options.cwd});
  const catalog=context.assetCatalog;
  const assetInstruction=catalog&&[
    `宿主已预读当前项目素材目录，共 ${catalog.total} 项。匹配需求的候选：${JSON.stringify(catalog.matches)}`,
    '开始写入前必须调用 video_task({section:"assets"}) 复核完整清单，并用 video_pick 或 video_frames 查看与当前意图相关的原件。素材目录是可用上下文，Agent 结合意图、画面和审美自行决定复用、组合或自绘，不能因为用户没有点名就忽略目录中的合适素材。'
  ].join('\n');
  const help=[
    'VidBricks · '+JSON.stringify(context),
    link.ticket&&'已连接 VidBricks MCP 的会话也可通过 studio_task '+JSON.stringify({ticket:link.ticket,tool:'studio_selection',args:{}})+' 访问同一份工作稿。保持 ticket，按需替换 tool 和 args，工具列表用 list，参数用 help 和 {"name":"工具名"}。',
    '本轮临时工具连接'+(link.windows?'（PowerShell）':'')+'，可用 '+link.command+' list 或将 list 换成 help 工具名、工具名 JSON、工具名 @参数文件、工具名 -（标准输入）。工具名前可加 --json 获取结构化结果和媒体路径。',
    assetInstruction,
    'Skill 选择由 Agent 根据用户意图负责。先调用 video_guide() 读取通用 VidBricks Skill，再仅在该 Skill 的适用范围与当前意图相符时读取对应专用 Skill。不要根据素材文件名、具体 UI 名称或当前项目样例猜测 Skill。',
    '所有视频默认需要音频编排。Agent 结合内容决定 BGM、动作音效、旁白或配音，并与动作卡点。用户明确关闭某一类时只关闭该类，明确整片静音或纯视觉时才全部关闭。',
    '工具可访问未保存的工作稿、项目内全部素材、画面和音频。未在用户原话中点名的项目素材也可以主动发现、查看并复用。先用 video_assets 或 video_task({section:"assets"}) 读取完整索引，再用 video_pick/video_frames 查看候选原件。video_run 默认可从只读 assets/ 读取项目内媒体。video_guide 可读取创作 Skill，studio_guide 可读取编辑协议。不要把项目外的文件当作素材。',
    tools.help,
    '这个连接只用于本轮，工作稿交由用户预览和应用。不要覆盖工程原件。'
  ].filter(Boolean).join('\n');
  try{
    const prompt=[options.prompt,help].join('\n\n');
    const target=entry.protocol==='external'&&context&&{composition:context.composition,frame:context.frame,
      names:context.selectedLayers?.map(row=>row.name||row.id)};
    return await Promise.race([runAgent({...options,signal,prompt,ticket:link.ticket,target},entry),link.failure]);
  }finally{
    controller.abort();
    await link.close();
  }
}
export async function createWithAgent(options,request){
  const draft=await createAgentDraft({...request,root:options.cwd,prompt:options.prompt,
    report:options.report,signal:options.signal??new AbortController().signal});
  try{
    const help=draft.context.mode==='consult'?'本轮只咨询。':
      (draft.context.mode==='selection'?'选区工作稿用 studio_preview 写入，可用 operations、layers、components 和 drawings，也可用 workFile 直接引用脚本生成的修改。':
      '合成工作稿可用 video_write、video_append、video_patch、video_compute、video_stage_file 或 studio_preview 编辑。')+
      ' video_begin 已由窗口提供。studio_preview 使用上面的 revision，连续追改和取帧默认基于最新候选。';
    const result=await withAgentTools(options,{...draft,help});
    return {...result,draft:draft.snapshot()};
  }finally{draft.close();}
}
