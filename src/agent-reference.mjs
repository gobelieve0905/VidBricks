import {isDeepStrictEqual} from 'node:util';

// The only host-owned payload shared by every Agent entry point. It contains
// user references, explicit task mode and transport metadata, never a tool order.
export function referencePacket({request='',context={},link,images=[],catalog={},skill='',profile,freeCreation=false,decomposition,requestedSkills=[]}={}){
  const skills=(Array.isArray(requestedSkills)?requestedSkills:[]).map(row=>{
    if(typeof row==='string')return {name:'custom',text:row};
    return {name:String(row?.name??'custom'),text:String(row?.text??'')};
  }).filter(row=>row.text.trim());
  return {
    schema:'vidbricks.reference.v1',
    request:String(request??''),
    mode:freeCreation===true?'free-creation':'vidbricks-project',
    decomposition,
    context:{...context},
    channel:link?{ticket:link.ticket,command:link.command,transport:freeCreation===true?'agent task channel':'VidBricks task channel'}:undefined,
    bridgeTools:Object.keys(catalog).sort(),
    skill:typeof skill==='string'&&skill.trim()?skill:undefined,
    requestedSkills:skills.length?skills:undefined,
    profile,
    attachments:images.map(image=>({mimeType:image?.mimeType,bytes:image?.data?.length??0}))
  };
}
// These tables only describe the prompt. CLI context, studio_selection and
// the task file always retain the original ordered records and permissions.
function compactRows(context,field,tableName,identity){
  const rows=context[field];
  if(!Array.isArray(rows)||rows.length<2||Object.hasOwn(context,tableName)||
    !rows.every(row=>row&&typeof row[identity]==='string'))return context;
  const common=Object.fromEntries(Object.entries(rows[0]).filter(([key,value])=>
    key!==identity&&rows.every(row=>Object.hasOwn(row,key)&&isDeepStrictEqual(row[key],value))));
  const copies=identity==='id'?['name','source'].filter(key=>!Object.hasOwn(common,key)&&
    rows.every(row=>Object.hasOwn(row,key)&&row[key]===row.id)):[];
  const entries=rows.map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>
    !Object.hasOwn(common,key)&&!copies.includes(key))));
  const table={common};
  if(copies.length)table.copyIdTo=copies;
  const rules=[];
  if(identity==='id'&&isDeepStrictEqual(context.selection,entries.map(row=>row.id))&&
    entries.every(row=>Object.keys(row).length===1)){
    table.idsFrom='selection';
    rules.push('one row per id in selection');
  }else{
    table.rows=entries;
    // Use positional fields only for uniform layers. Always label media
    // permissions, and distinguish absent fields from explicit null values.
    const columns=Object.keys(entries[0]);
    if(identity==='id'&&entries.every(row=>Object.keys(row).length===columns.length&&
      columns.every(key=>Object.hasOwn(row,key)&&row[key]!==undefined))){
      table.columns=columns;
      table.rows=entries.map(row=>columns.map(key=>row[key]));
      rules.push('zip columns with each row');
    }
  }
  if(copies.length)rules.push('copy id to fields in copyIdTo');
  table.decode=field+': '+[...rules,'merge common into each row in order'].join(', ')+'. Full: studio_selection.';
  const bytes=value=>Buffer.byteLength(JSON.stringify(value));
  if(bytes({[tableName]:table})>=bytes({[field]:rows}))return context;
  const {[field]:original,...rest}=context;
  return {...rest,[tableName]:table};
}

export function promptContext(context,request){
  // Elide a quote only when the original request can supply those exact
  // UTF-16 units. A different instruction, e.g. from the Agent, stays intact.
  if(request&&context.mediaBindings?.some(row=>row?.quote)){
    context={...context,mediaBindings:context.mediaBindings.map(row=>{
      if(!row||typeof row.quote!=='string'||!row.quote||Object.hasOwn(row,'quoteInRequestUtf16'))return row;
      const at=request.indexOf(row.quote);
      if(at<0)return row;
      const {quote,...binding}=row;
      return {...binding,quoteInRequestUtf16:[at,at+quote.length]};
    })};
  }
  const layers=compactRows(context,'selectedLayers','selectedLayerTable','id');
  return compactRows(layers,'mediaBindings','mediaBindingTable','path');
}

// All variants for this turn use one snapshot. Never reuse it on a later turn.
export function referenceMessages(packet){
  const wire=JSON.stringify({schema:packet.schema,context:promptContext(packet.context,packet.request),channel:packet.channel,attachments:packet.attachments});
  const freeCreation=packet.mode==='free-creation';
  return ({resume=false,profile=packet.profile,includeSkill=true,includeRequestedSkills=true}={})=>[
    packet.request,
    freeCreation?'【用户选择与批注上下文】':'【VidBricks 用户选择与批注上下文】',
    wire,
    !resume&&profile&&`【VidBricks 能力档案】\n${JSON.stringify(profile)}`,
    profile?.workspace?.projectCli?.status==='different'&&'工程附带的 CLI 与当前宿主实现不同。当前任务的工具以邀请通道 list 和 help 为准，旧 CLI 可用于复现原版工程。',
    !freeCreation&&includeSkill&&packet.skill&&`【VidBricks 默认 Skill】\n${packet.skill}`,
    includeRequestedSkills&&packet.requestedSkills?.map(row=>`【用户指定 Skill @${row.name}】\n${row.text}`).join('\n\n'),
    freeCreation&&'【自由创作模式】此处只提供用户选中的对象、画面、帧和附件。创作方法、工具、素材、代码、结构和验收方式由原生 Agent 自主决定。',
    packet.decomposition&&`【已确认的拆解选择】\n${JSON.stringify(packet.decomposition)}`,
    !freeCreation&&!resume&&packet.bridgeTools.includes('studio_selection')&&'当前草稿和素材可直接用本轮 VidBricks MCP（如 video_pick、video_verify），工具可延迟发现。只读终端优先用可用的 MCP，无需提权写文件。任务 CLI 可用 probe 实测队列，工具名前加 --files 返回单份 JSON 和按请求顺序的媒体路径、帧号、版本，--collect 自动续取。按返回索引查看，勿按目录时间推测。原生工具的参考观察可直接在 video_verify.references 补交。',
    !freeCreation&&`【VidBricks 工程资源视图】\nVidBricks · ${packet.channel?.command??''} list。${resume?'工具目录未变，按需用 list 或 help 查看':'可用工具名：'+packet.bridgeTools.join(', ')}。原生工具、已授权工程目录和任务工具均可自主使用。project_* 查看磁盘资源，video_* 和 studio_selection 读取编辑器当前草稿。资源不可见时必须返回诊断，不能凭空重建或静默替代。`,
    !freeCreation&&packet.bridgeTools.includes('studio_selection')&&'编辑器任务直接返回候选，由用户在编辑器应用。续改以当前草稿为准。仅确认应用时保留原候选，找不到时说明情况，勿重新创作。'
  ].filter(Boolean).join('\n\n');
}

export function referencePrompt(packet,options){return referenceMessages(packet)(options);}
