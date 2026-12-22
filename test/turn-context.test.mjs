import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createTurnContext,assertTurnContext,TURN_CONTEXT_SCHEMA,normalizeScope} from '../src/turn-context.mjs';
import {createAgentDraft} from '../src/agent-draft.mjs';
import {readJson} from '../src/files.mjs';
import {readRefinement} from '../src/refine-store.mjs';

test('TurnContext 统一规范化选区、引用、附件和权限档位',()=>{
  const context=createTurnContext({
    projectId:'project-a',composition:'LayeredScene',revision:'rev-1',frame:48,
    scope:{kind:'selection',ids:['title','title'],from:0,to:90},
    selectedLayers:[{id:'title',component:'Title',parentId:null,from:0,to:90,locked:false,props:{text:'Hi'}}],
    mentions:[{type:'layer',id:'title'}],references:[{type:'asset',path:'public/logo.svg'}],
    attachments:[{kind:'frame',frame:48,mimeType:'image/png'}],permissionProfile:'controlled-authoring'
  });
  assert.equal(context.schema,TURN_CONTEXT_SCHEMA);
  assert.equal(context.projectId,'project-a');
  assert.deepEqual(context.scope,{kind:'selection',ids:['title'],from:0,to:90});
  assert.deepEqual(context.selection,['title']);
  assert.equal(context.selectedLayers[0].component,'Title');
  assert.equal(context.attachments[0].kind,'frame');
  assert.doesNotThrow(()=>assertTurnContext(context));
  assert.deepEqual(normalizeScope({kind:'unknown',ids:['']}),{kind:'all'});
});

test('createAgentDraft 对内置任务和外部交接返回同一 TurnContext',async t=>{
  const root=fileURLToPath(new URL('../starter/',import.meta.url));
  const id='LayeredScene';
  const doc={manifest:readJson(path.join(root,'vidbricks-project.json')),values:readRefinement(root).values};
  const task=await createAgentDraft({root,id,doc,projectId:'starter-project',frame:25,
    scope:{kind:'selection',ids:['cards:a:tile']},attachments:[{kind:'note',id:'n1'}],
    permissionProfile:'controlled-authoring',prompt:'检查选区',signal:AbortSignal.timeout(10000)});
  t.after(()=>task.close());
  assert.equal(task.context.schema,TURN_CONTEXT_SCHEMA);
  assert.equal(task.context.projectId,'starter-project');
  assert.equal(task.context.composition,id);
  assert.equal(task.context.frame,25);
  assert.deepEqual(task.context.scope,{kind:'selection',ids:['cards:a:tile']});
  assert.equal(task.context.selectedLayers[0].id,'cards:a:tile');
  assert.equal(task.context.attachments[0].id,'n1');
  const current=JSON.parse((await task.execute('studio_selection',{})).content[0].text);
  assert.equal(current.schema,TURN_CONTEXT_SCHEMA);
  assert.equal(current.projectId,'starter-project');
  assert.equal(current.selectedLayers[0].id,'cards:a:tile');
  assert.doesNotThrow(()=>assertTurnContext(current));
});
