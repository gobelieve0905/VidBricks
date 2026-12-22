import {z} from 'zod';

// All Agent-facing entry points use this descriptor shape. The registry keeps
// transport details out of tool definitions so task channels, window tools and
// MCP adapters can expose the same name, schema and permission metadata.
export const TOOL_REGISTRY_VERSION='vidbricks.tool-registry.v1';

function jsonSchema(schema){
  if(schema&&typeof schema==='object'&&schema._zod)
    return z.toJSONSchema(schema,{io:'input'});
  return schema;
}
function signature(schema){
  return JSON.stringify(jsonSchema(schema));
}

export function createToolRegistry(){
  const registry=new Map();
  Object.defineProperty(registry,'version',{value:TOOL_REGISTRY_VERSION,enumerable:false});
  return registry;
}

export function registerTool(registry,{name,description,schema,method=name,readOnly=true,permissions=[],surfaces=[]}){
  if(!(registry instanceof Map)||!name||typeof description!=='string'||!schema)
    throw Error('工具注册项无效');
  const existing=registry.get(name);
  if(existing){
    if(signature(existing.schema)!==signature(schema))throw Error(`工具 ${name} schema 不一致`);
    if(existing.description!==description)throw Error(`工具 ${name} 描述不一致`);
    return existing;
  }
  const spec={name,method,description,schema,readOnly:!!readOnly,
    permissions:[...new Set(permissions)],surfaces:[...new Set(surfaces)]};
  registry.set(name,spec);
  return spec;
}

export function describeTools(registry){
  if(!(registry instanceof Map))throw Error('工具注册表无效');
  return Object.fromEntries([...registry].map(([name,spec])=>[
    name,{description:spec.description,inputSchema:jsonSchema(spec.schema)}
  ]));
}

export function toolAnnotations(spec){
  return {readOnlyHint:!!spec.readOnly,destructiveHint:!spec.readOnly,
    idempotentHint:!!spec.readOnly,openWorldHint:false};
}

export function toolSchema(spec){
  return jsonSchema(spec.schema);
}
