import {starterFixture} from './starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createProjectWorkspaceView,describeProjectViewTools} from '../src/agent-workspace-view.mjs';
import {createWithAgent} from '../src/agent-task.mjs';
import {createHub} from '../src/app-hub.mjs';
import {readJson} from '../src/files.mjs';
import {readRefinement} from '../src/refine-store.mjs';

test('project workspace view exposes one safe manifest and three explicit boundaries',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-project-view-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'src','components'),{recursive:true});
  fs.mkdirSync(path.join(root,'public'),{recursive:true});
  fs.mkdirSync(path.join(root,'node_modules','private'),{recursive:true});
  fs.writeFileSync(path.join(root,'src','components','Card.tsx'),'export const Card = 1;\n');
  fs.writeFileSync(path.join(root,'public','logo.svg'),'<svg/>');
  fs.writeFileSync(path.join(root,'public','pixel.png'),Buffer.from([137,80,78,71]));
  fs.writeFileSync(path.join(root,'.env'),'TOKEN=private');
  fs.writeFileSync(path.join(root,'package-lock.json'),'{}');
  fs.writeFileSync(path.join(root,'dependency-lock.json'),'{}');
  fs.writeFileSync(path.join(root,'node_modules','private','secret.js'),'secret');
  const view=createProjectWorkspaceView({root,taskScratchpad:path.join(root,'.task'),agentCwd:root});
  const context=view.execute('project_context');
  assert.equal(context.schema,'vidbricks.project-view.v1');
  assert.equal(context.boundaries.projectRoot,fs.realpathSync(root));
  assert.equal(context.boundaries.agentCwd,fs.realpathSync(root));
  assert.equal(context.boundaries.taskScratchpad,path.join(root,'.task'));
  const mounted=context.mount.map(row=>row.path);
  assert(mounted.includes('src/components/Card.tsx'));
  assert(mounted.includes('public/logo.svg'));
  assert(mounted.includes('package-lock.json'));
  assert(mounted.includes('dependency-lock.json'));
  assert(!mounted.includes('.env'));
  assert(!mounted.some(name=>name.startsWith('node_modules/')));
  assert.equal(view.execute('project_list',{directory:'src'}).find(row=>row.path==='src/components/')?.kind,'directory');
  const read=view.execute('project_read',{path:'src/components/Card.tsx'});
  assert.match(read.text,/export const Card/);
  assert.equal(view.execute('project_read',{path:'src/components/Card.tsx',ifRevision:read.revision}).unchanged,true);
  const search=view.execute('project_search',{query:'Card',path:'src'});
  assert.equal(search.matches[0].path,'src/components/Card.tsx');
  assert.equal(search.matches[0].line,1);
  assert(view.execute('project_assets').some(row=>row.path==='public/logo.svg'));
  assert(view.execute('project_assets').some(row=>row.path==='public/pixel.png'));
  assert.throws(()=>view.execute('project_read',{path:'../outside.ts'}),/项目资源路径/);
  assert.throws(()=>view.execute('project_read',{path:'.env'}),/项目资源路径/);
  assert.throws(()=>view.execute('project_read',{path:'node_modules/private/secret.js'}),/项目资源路径/);
  assert.throws(()=>view.execute('project_read',{path:'public/pixel.png'}),/二进制素材/);
});

test('project workspace view rejects symlinks and exposes JSON schemas for adapters',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-project-view-link-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'src'));
  fs.writeFileSync(path.join(root,'src','ok.ts'),'ok');
  let linked=false;
  try{fs.symlinkSync(os.tmpdir(),path.join(root,'src','linked'),'junction');linked=true;}catch{}
  const view=createProjectWorkspaceView({root});
  if(linked)assert.throws(()=>view.execute('project_list',{directory:'src/linked'}),/符号链接/);
  const tools=describeProjectViewTools();
  assert.deepEqual(Object.keys(tools).sort(),['project_assets','project_context','project_list','project_read','project_search']);
  assert.equal(tools.project_read.readOnly,true);
  assert.equal(tools.project_read.inputSchema.additionalProperties,false);
});

test('外部交接目录携带同一套项目资源工具',async t=>{
  const root=starterFixture(t);
  const doc={manifest:readJson(path.join(root,'vidbricks-project.json')),values:readRefinement(root).values};
  const result=await createWithAgent({agent:'external',cwd:root,prompt:'读取项目资源',
    handoff:async message=>{
      const file=message.split("'").find(value=>path.basename(value)==='vb.mjs');
      assert(file);
      const catalog=JSON.parse(fs.readFileSync(path.join(path.dirname(file),'catalog.json'),'utf8'));
      for(const name of ['project_context','project_list','project_read','project_search','project_assets'])
        assert(catalog[name],name);
      return {answer:'已读取'};
    }},{id:'LayeredScene',projectId:'starter-project',doc,frame:0});
  assert.equal(result.answer,'已读取');
});

test('窗口入口通过同一工具名读取绑定工程资源',async t=>{
  const root=starterFixture(t);
  const studios=new Map([['token',{token:'token',ready:true,project:{id:'starter-project',root}}]]);
  const hub=createHub(studios);
  const result=await hub.dispatch({method:'project_read',path:'src/art.tsx'},AbortSignal.timeout(5000));
  assert.equal(result.path,'src/art.tsx');
  assert.match(result.text,/export/);
});

test('内置任务入口通过同一工具名读取项目资源',async t=>{
  const root=starterFixture(t);
  const doc={manifest:readJson(path.join(root,'vidbricks-project.json')),values:readRefinement(root).values};
  const {createAgentDraft}=await import('../src/agent-draft.mjs');
  const task=await createAgentDraft({root,id:'LayeredScene',projectId:'starter-project',doc,
    prompt:'读取项目源码',signal:AbortSignal.timeout(5000)});
  t.after(()=>task.close());
  const context=JSON.parse((await task.execute('project_context')).content[0].text);
  assert.equal(context.schema,'vidbricks.project-view.v1');
  assert.equal(context.boundaries.projectRoot,fs.realpathSync(root));
  const source=JSON.parse((await task.execute('project_read',{path:'src/art.tsx'})).content[0].text);
  assert.match(source.text,/export/);
});


test('大文本可跨解码块读取并检索，UTF-16 游标完整，换源后拒绝续取',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-text-view-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const view=createProjectWorkspaceView({root});
 for(const [name,prefix] of [['art.py','x'.repeat(131070)],['transcript.txt','a'.repeat(8*1024*1024-2)]]){
   const target=path.join(root,name);
   fs.writeFileSync(target,prefix+'🌙标记\n第二行\n标记');
   const call=(args={})=>view.execute('project_read',{path:name,offset:prefix.length,limit:1,...args});
   const first=call();
   assert.equal(first.text,'🌙');
   assert.equal(call({offset:first.next,limit:2,expectedRevision:first.revision}).text,'标记');
   const found=view.execute('project_search',{path:name,query:'标记'});
   assert.deepEqual(found.matches.map(r=>r.line),[1,3]);
   assert.equal(view.execute('project_search',{path:name,query:'🌙标记'}).matches[0].offset,prefix.length);
   fs.writeFileSync(target,'新版');
   assert.throws(()=>call({expectedRevision:first.revision}),/变化/);
 }
});
