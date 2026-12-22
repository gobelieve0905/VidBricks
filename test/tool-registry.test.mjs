import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createToolRegistry,registerTool,describeTools,toolAnnotations} from '../src/agent-tool-registry.mjs';
import {studioTools,describeTools as describeStudioTools} from '../src/studio-tools.mjs';
import {taskTools} from '../src/agent-draft.mjs';
import {z} from 'zod';

test('统一工具注册表拒绝同名工具的 schema 或描述漂移',()=>{
  const registry=createToolRegistry();
  registerTool(registry,{name:'video_read',description:'Read a project file.',schema:z.object({path:z.string()}),surfaces:['window']});
  assert.throws(()=>registerTool(registry,{name:'video_read',description:'Read a project file.',schema:z.object({path:z.string(),page:z.number().optional()}),surfaces:['task']}),/schema 不一致/);
  assert.throws(()=>registerTool(registry,{name:'video_read',description:'Read another file.',schema:z.object({path:z.string()}),surfaces:['task']}),/描述不一致/);
});

test('窗口工具和内置任务工具来自同一注册表描述器',()=>{
  const windowCatalog=describeStudioTools(studioTools({bound:true}));
  for(const [name,spec] of Object.entries(windowCatalog)){
    assert.equal(taskTools[name]?.description,spec.description,name);
    assert.deepEqual(taskTools[name]?.inputSchema,spec.inputSchema,name);
  }
});

test('工具权限元数据可转换为传输无关的 MCP annotations',()=>{
  const registry=createToolRegistry();
  const spec=registerTool(registry,{name:'video_read',description:'Read.',schema:z.object({}),readOnly:true});
  assert.deepEqual(toolAnnotations(spec),{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false});
});
