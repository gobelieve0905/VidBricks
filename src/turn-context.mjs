// Canonical context shared by the built-in task channel, window tools, CLI and
// native Agent handoff. Keep this payload declarative. It identifies what the
// Agent may inspect and edit without prescribing a workflow or tool order.
export const TURN_CONTEXT_SCHEMA='vidbricks.turn-context.v1';

const kinds=new Set(['all','selection','range','shot']);
const arrayOfStrings=value=>Array.isArray(value)?[...new Set(value.filter(item=>typeof item==='string'&&item))]:[];
const finiteInt=(value,fallback)=>Number.isSafeInteger(value)?value:fallback;

export function normalizeScope(scope={kind:'all'}){
  const source=scope&&typeof scope==='object'&&!Array.isArray(scope)?scope:{};
  const kind=kinds.has(source.kind)?source.kind:'all';
  const result={kind};
  const ids=arrayOfStrings(source.ids),targets=arrayOfStrings(source.targets);
  if(ids.length)result.ids=ids;
  if(targets.length)result.targets=targets;
  if(Number.isSafeInteger(source.from))result.from=source.from;
  if(Number.isSafeInteger(source.to))result.to=source.to;
  return result;
}

function normalizeLayer(row){
  if(!row||typeof row!=='object'||Array.isArray(row))return;
  const copy={...row};
  if(typeof copy.id!=='string'||!copy.id)return;
  if(copy.parentId!==undefined&&copy.parentId!==null)copy.parentId=String(copy.parentId);
  for(const key of ['from','to'])if(copy[key]!==undefined)copy[key]=finiteInt(copy[key],undefined);
  return copy;
}

export function normalizeSelectedLayers(rows=[]){
  return (Array.isArray(rows)?rows:[]).map(normalizeLayer).filter(Boolean);
}

function normalizeReferences(value){
  return (Array.isArray(value)?value:[]).filter(item=>item&&typeof item==='object'&&!Array.isArray(item)).map(item=>({...item}));
}

/**
 * Build the only supported TurnContext shape. Unknown fields are retained so
 * newer clients can carry data through older transports, while required core
 * fields are normalized to the same types at every entry point.
 */
export function createTurnContext(input={}){
  const source=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
  const context={...source,schema:TURN_CONTEXT_SCHEMA};
  if(source.projectId!==undefined&&source.projectId!==null&&String(source.projectId).trim())context.projectId=String(source.projectId);
  else if(source.project!==undefined&&source.project!==null&&String(source.project).trim())context.projectId=String(source.project);
  else context.projectId='unregistered';
  if(source.composition!==undefined)context.composition=String(source.composition);
  if(source.revision!==undefined)context.revision=String(source.revision);
  context.frame=finiteInt(source.frame,0);
  context.scope=normalizeScope(source.scope);
  context.selectedLayers=normalizeSelectedLayers(source.selectedLayers);
  context.selection=arrayOfStrings(source.selection?.length?source.selection:context.selectedLayers.map(row=>row.id));
  context.mentions=normalizeReferences(source.mentions);
  // Media bindings use paths. Older clients also pass structured references.
  context.references=(Array.isArray(source.references)?source.references:[]).flatMap(item=>
    typeof item==='string'&&item?[item]:normalizeReferences([item]));
  context.attachments=normalizeReferences(source.attachments);
  context.permissionProfile=typeof source.permissionProfile==='string'&&source.permissionProfile.trim()?
    source.permissionProfile:'controlled-authoring';
  if(source.canvas&&typeof source.canvas==='object')context.canvas={...source.canvas};
  if(source.settings&&typeof source.settings==='object')context.settings={...source.settings};
  for(const key of ['required','excluded','referenceOnly'])if(source[key]!==undefined)context[key]=arrayOfStrings(source[key]);
  if(source.mediaBindings!==undefined)context.mediaBindings=normalizeReferences(source.mediaBindings);
  if(source.mode!==undefined)context.mode=String(source.mode);
  if(source.codeVideoPipelineFingerprint!==undefined)
    context.codeVideoPipelineFingerprint=String(source.codeVideoPipelineFingerprint);
  return context;
}

export function updateTurnContext(context,patch={}){
  return createTurnContext({...context,...patch});
}

export function assertTurnContext(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.schema!==TURN_CONTEXT_SCHEMA)
    throw Error('无效的 VidBricks TurnContext');
  if(typeof value.projectId!=='string'||!value.projectId)throw Error('TurnContext 缺少项目');
  if(typeof value.composition!=='string'||!value.composition)throw Error('TurnContext 缺少合成');
  if(!Number.isSafeInteger(value.frame)||value.frame<0)throw Error('TurnContext 帧无效');
  if(!value.scope||!kinds.has(value.scope.kind))throw Error('TurnContext 范围无效');
  if(!Array.isArray(value.selectedLayers)||!Array.isArray(value.selection))throw Error('TurnContext 选区无效');
  if(!Array.isArray(value.mentions)||!Array.isArray(value.references)||!Array.isArray(value.attachments))
    throw Error('TurnContext 引用无效');
  if(typeof value.permissionProfile!=='string'||!value.permissionProfile)
    throw Error('TurnContext 权限档位无效');
  if(value.codeVideoPipelineFingerprint!==undefined&&
    !/^[a-f\d]{64}$/i.test(value.codeVideoPipelineFingerprint))throw Error('代码视频管线指纹无效');
  return value;
}
