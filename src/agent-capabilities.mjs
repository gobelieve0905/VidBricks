import {hash} from './files.mjs';

export const CAPABILITY_SCHEMA='vidbricks.agent-capabilities.v1';

const optionalBool=value=>value===true||value===false?value:null;
const text=value=>typeof value==='string'&&value.trim()?value:null;

// A capability profile describes the effective surface exposed to one Agent
// turn. Unknown values stay null so callers can distinguish an unverified
// capability from a confirmed negative capability.
export function capabilityProfile({entry,ctx,details={}}={}){
  const projectCwd=text(details.projectCwd??ctx?.cwd);
  const detailOr=(key,fallback)=>Object.hasOwn(details,key)?details[key]:fallback;
  const host=details.hostCapabilities&&typeof details.hostCapabilities==='object'?details.hostCapabilities:null;
  return {
    schema:CAPABILITY_SCHEMA,
    agentId:text(entry?.id)??'unknown',
    protocol:text(entry?.protocol)??'unknown',
    identity:text(entry?.identity),
    version:text(details.version),
    projectCwd,
    cwdVerified:optionalBool(detailOr('cwdVerified',null)),
    tools:details.tools??[],
    mcp:optionalBool(details.mcp),
    mcpInjection:text(details.mcpInjection),
    imageInput:optionalBool(details.imageInput),
    audioInput:optionalBool(details.audioInput),
    sessionResume:optionalBool(detailOr('sessionResume',ctx?.session?true:null)),
    modelSelection:optionalBool(detailOr('modelSelection',ctx?.model?true:null)),
    reasoningSelection:optionalBool(detailOr('reasoningSelection',ctx?.thinking?true:null)),
    permissionRequests:optionalBool(detailOr('permissionRequests',true)),
    codeVideoRuntime:text(details.codeVideoRuntime),
    codeVideoPipelineFingerprint:text(details.codeVideoPipelineFingerprint??details.codeVideoPipeline?.fingerprint),
    skillHash:text(details.skillHash),
    skillBundleHash:text(details.skillBundleHash),
    toolCatalogHash:text(details.toolCatalogHash),
    runSpecFingerprint:text(details.runSpecFingerprint),
    nativePermissions:details.nativePermissions??null,
    ...(details.taskChannel?{taskChannel:{...details.taskChannel}}:{}),
    agentHost:host?{
      scope:'host',
      schema:text(host.schema),
      fingerprint:hash(JSON.stringify(host)),
      workspaceRead:optionalBool(host.workspaceRead),
      workspaceWrite:optionalBool(host.workspaceWrite),
      shell:optionalBool(host.shell),
      terminal:optionalBool(host.terminal),
      codeExecution:optionalBool(host.codeExecution),
      network:optionalBool(host.network),
      appBridge:optionalBool(host.appBridge),
      versionSnapshot:optionalBool(host.versionSnapshot),
      versionRestore:optionalBool(host.versionRestore)
    }:null,
    permissionProfile:text(details.permissionProfile??ctx?.permissionProfile)
  };
}

export function capabilityFingerprint(profile){
  if(!profile||typeof profile!=='object')throw Error('能力档案无效');
  return hash(JSON.stringify(profile));
}

export function capabilityRequirements(requirements={}){
  const source=requirements&&typeof requirements==='object'&&!Array.isArray(requirements)?requirements:{};
  return {
    workspaceWrite:source.workspaceWrite===true||source.nativePermissions?.workspaceWrite===true,
    projectCwd:source.projectCwd===true,
    cwdVerified:source.cwdVerified===true,
    mcp:source.mcp===true,
    mcpInjection:text(source.mcpInjection),
    imageInput:source.imageInput===true,
    audioInput:source.audioInput===true,
    sessionResume:source.sessionResume===true,
    modelSelection:source.modelSelection===true,
    reasoningSelection:source.reasoningSelection===true,
    permissionRequests:source.permissionRequests===true,
    codeVideoRuntime:text(source.codeVideoRuntime),
    codeVideoPipelineFingerprint:text(source.codeVideoPipelineFingerprint),
    ...(Array.isArray(source.tools)?{tools:source.tools.filter(text)}:{})
  };
}

export function assertCapabilityRequirements(profile,requirements={}){
  const required=capabilityRequirements(requirements),missing=[];
  const labels={projectCwd:'项目工作目录',cwdVerified:'工作目录校验',mcp:'VidBricks MCP',
    imageInput:'图片输入',audioInput:'音频输入',sessionResume:'会话恢复',modelSelection:'模型选择',
    reasoningSelection:'推理强度选择',permissionRequests:'权限请求'};
  for(const key of Object.keys(labels)){
    if(!required[key])continue;
    const satisfied=key==='projectCwd'?typeof profile?.projectCwd==='string'&&profile.projectCwd.length>0:profile?.[key]===true;
    if(!satisfied)missing.push(labels[key]);
  }
  if(required.mcpInjection&&profile?.mcpInjection!==required.mcpInjection)
    missing.push('VidBricks MCP 注入 '+required.mcpInjection);
  if(required.codeVideoRuntime&&profile?.codeVideoRuntime!==required.codeVideoRuntime)
    missing.push('代码视频运行时 '+required.codeVideoRuntime);
  if(required.codeVideoPipelineFingerprint&&profile?.codeVideoPipelineFingerprint!==required.codeVideoPipelineFingerprint)
    missing.push('代码视频管线指纹 '+required.codeVideoPipelineFingerprint);
  for(const tool of required.tools??[])if(!profile?.tools?.includes(tool))missing.push(tool);
  if(required.workspaceWrite&&profile?.nativePermissions?.workspaceWrite!==true)missing.push('原生工作区写入');
  if(missing.length)throw Error('Agent 能力不足，未发送任务。缺少或未确认：'+missing.join('、'));
  return profile;
}
