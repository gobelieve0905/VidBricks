import {buildIdentity} from '../runtime/build-identity.mjs';
import {hash} from './files.mjs';
import {skillIdentity} from './skill-manifest.mjs';

export const AGENT_PROFILE_SCHEMA='vidbricks.agent-profile.v1';

function ordered(value){
  if(Array.isArray(value))return value.map(ordered);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])]));
  return value;
}

export function stableJson(value){
  return JSON.stringify(ordered(value));
}

function digest(value){return hash(typeof value==='string'?value:stableJson(value));}

/**
 * Record the effective context used for a native or built-in turn. The raw
 * prompt remains available for debugging, while hashes make the profile safe
 * to persist in task history and compare across transports.
 */
export function createAgentProfile({request='',effectivePrompt='',context={},catalog={},skill='',entry,
  model,thinking,permissionProfile,workspace,injectionLayer='userPrompt',mode='vidbricks-project'}={}){
  const skillText=String(skill??'');
  const promptText=String(effectivePrompt??'');
  const freeCreation=mode==='free-creation';
  const skillInfo=freeCreation?undefined:skillIdentity(skillText);
  const skillRecord=freeCreation
    ?{path:null,hash:digest(''),bytes:0,source:'none',consistent:true}
    :{path:skillInfo.primary.path,hash:digest(skillText),bytes:Buffer.byteLength(skillText),
      bundleHash:skillInfo.bundleHash,source:skillInfo.source,consistent:skillInfo.consistent};
  return {
    schema:AGENT_PROFILE_SCHEMA,build:buildIdentity(),mode,
    agent:entry?.id,
    protocol:entry?.protocol,
    model:model??null,
    thinking:thinking??null,
    permissionProfile:permissionProfile??context.permissionProfile??'controlled-authoring',
    prompt:{requestHash:digest(String(request??'')),effectiveHash:digest(promptText),injectionLayer},
    skill:skillRecord,
    contextHash:digest(context),
    toolCatalogHash:digest(catalog),
    workspace:workspace??null
  };
}

export function assertAgentProfile(value){
  if(!value||typeof value!=='object'||value.schema!==AGENT_PROFILE_SCHEMA)
    throw Error('无效的 VidBricks Agent 能力档案');
  for(const key of ['contextHash','toolCatalogHash'])if(typeof value[key]!=='string'||!/^[a-f0-9]{64}$/.test(value[key]))
    throw Error('Agent 能力档案缺少上下文或工具指纹');
  if(!value.skill||typeof value.skill.hash!=='string'||!/^[a-f0-9]{64}$/.test(value.skill.hash))
    throw Error('Agent 能力档案缺少 Skill 指纹');
  if(value.skill.bundleHash!==undefined&&!/^[a-f0-9]{64}$/.test(value.skill.bundleHash))
    throw Error('Agent 能力档案缺少 Skill bundle 指纹');
  return value;
}
