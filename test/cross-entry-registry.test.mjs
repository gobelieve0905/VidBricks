import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {z} from 'zod';
import {studioTools,describeTools as describeStudioTools} from '../src/studio-tools.mjs';
import {taskTools} from '../src/agent-draft.mjs';
import {createToolRegistry,describeTools,toolAnnotations} from '../src/agent-tool-registry.mjs';
import {makeMcpServer} from '../src/mcp.mjs';
import {sourceOnlyTools} from '../src/agent-project.mjs';

function schemaOf(schema){
  return z.toJSONSchema(schema,{io:'input'});
}

function mcpCatalog(server){
  assert(server.toolRegistry instanceof Map,'MCP 必须暴露统一工具注册表');
  return describeTools(server.toolRegistry);
}

test('legacy video_* 在 task、window 和 MCP 入口使用同一 descriptor',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-cross-entry-'));
  try{
    const windowRegistry=studioTools({bound:true});
    const windowCatalog=describeStudioTools(windowRegistry);
    const server=makeMcpServer(root);
    const mcpCatalogValue=mcpCatalog(server);
    const names=Object.keys(windowCatalog).filter(name=>name.startsWith('video_')&&taskTools[name]&&mcpCatalogValue[name]);
    assert.ok(names.length>0,'至少应有一个跨入口 video_* 工具');
    for(const name of names){
      assert.deepEqual(taskTools[name],windowCatalog[name],`${name} task/window descriptor 不一致`);
      assert.deepEqual(mcpCatalogValue[name],windowCatalog[name],`${name} MCP/window descriptor 不一致`);
    }
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('legacy video_* 的 readOnly、permissions 与 MCP annotations 保持一致',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-cross-meta-'));
  try{
    const registry=studioTools({bound:true});
    const server=makeMcpServer(root);
    assert(server.toolRegistry instanceof Map);
    const names=[...registry.keys()].filter(name=>name.startsWith('video_')&&server.toolRegistry.has(name));
    assert.ok(names.length>0);
    for(const name of names){
      const local=registry.get(name),remote=server.toolRegistry.get(name);
      assert.equal(remote.readOnly,local.readOnly,name);
      assert.deepEqual(remote.permissions,local.permissions,name);
      assert.deepEqual(toolAnnotations(remote),toolAnnotations(local),name);
      const registered=server._registeredTools?.[name];
      assert.deepEqual(registered?.annotations,toolAnnotations(remote),`${name} MCP annotations`);
    }
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('source-only project_replace 使用统一 registry descriptor 且拒绝额外参数',()=>{
  const registry=sourceOnlyTools();
  assert(registry instanceof Map);
  const spec=registry.get('project_replace');
  assert(spec,'source-only 必须注册 project_replace');
  assert.equal(spec.description,'Stage an exact unique text replacement. Use empty before for a new file.');
  assert.equal(spec.readOnly,false);
  assert.deepEqual(spec.permissions,['write']);
  const schema=schemaOf(spec.schema);
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(Object.keys(schema.properties).sort(),['after','before','path']);
  assert.doesNotThrow(()=>spec.schema.parse({path:'src/a.ts',before:'old',after:'new'}));
  assert.throws(()=>spec.schema.parse({path:'src/a.ts',before:'old',after:'new',extra:true}),/Unrecognized key/);
});

test('source-only registry 与通用 registry 使用相同 descriptor 约束',()=>{
  const common=createToolRegistry();
  const source=sourceOnlyTools();
  const projectReplace=source.get('project_replace');
  assert.equal(source.version,common.version);
  assert.equal(projectReplace.method,'project_replace');
  assert.equal(projectReplace.surfaces.includes('project'),true);
  assert.equal(projectReplace.readOnly,false);
  assert.deepEqual(toolAnnotations(projectReplace),{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false});
});
