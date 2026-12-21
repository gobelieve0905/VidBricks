import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {PNG} from 'pngjs';
import {hash,saveJson} from '../src/files.mjs';
import {withAuthorFiles} from './legacy/author-files.mjs';
import {workspaceTool,initializeWorkspace,workspaceCaptures,resetWorkspace} from '../src/author-workspace.mjs';
import {authorTools} from '../src/author-tools.mjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import {z} from 'zod';

const shell=shellPath();
const offline={skip:shell&&fs.existsSync(shell)?false:'本机未配置离线渲染'};
const scene=x=>JSON.stringify({objects:[{id:'bird',kind:'ellipse',pivot:[x,2]}]});
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-work-history-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  let candidate=scene(0);
  const drawings={},getCurrent=()=>({scene:candidate,sceneRevision:hash(candidate),drawings});
  function task(root=home,persistent=false){
    const owner={};
    const ctx={root,owner,persistent,manifest:{},assets:[],task:{},settings:{fps:30,seconds:2},id:'test',getCurrent,
      stage(target,content,expected){
        assert.equal(expected,hash(candidate));
        if(target==='scene.json')candidate=content;
        else drawings[target]=content;
        return {content:[{type:'text',text:JSON.stringify({written:[target]})}]};
      }};
    const call=(name,args)=>workspaceTool(ctx,name,z.object(authorTools[name][1]).strict().parse(args));
    const work=(action,args={})=>call('video_workspace',{action,...args});
    const json=async(action,args)=>JSON.parse((await work(action,args)).content[0].text);
    const run=async args=>JSON.parse((await call('video_run',{language:'typescript',...args})).content[0].text);
    const stage=(file,args)=>call('video_stage_file',{path:file,target:'scene.json',...args});
    return {ctx,owner,work,json,run,stage};
  }
  return {task,home,getCurrent,change:value=>{candidate=scene(value);},drawings};
}

test('旧文件不能覆盖新场景，比较标记绑定当前稿、目标与工作文件。恢复实验不改变工作稿',async t=>{
  const {task,change,getCurrent,drawings}=fixture(t);
  const {work,json,stage}=task();
  const file='work/out.json',target='scene.json';
  const {revision}=await json('write',{path:file,content:scene(10)});
  const checkpoint=(await json('checkpoint',{label:'早期构图'})).id;
  change(20);
  await assert.rejects(stage(file),/生成后场景已修改/);
  await assert.rejects(stage(file,{fileRevision:revision,sceneRevision:getCurrent().sceneRevision}),/compare/);
  const diff=await json('compare',{path:file,target});
  assert.deepEqual(diff.objects.changedIds,['bird']);
  change(30);
  await assert.rejects(stage(file,{conflictToken:diff.conflictToken}),/compare/);
  await work('edit',{path:file,before:'[10,2]',after:'[32,2]'});
  const changes=await json('diff',{path:file,checkpoint});
  assert.match(changes[0].diff.after,/32,2/);
  await assert.rejects(stage(file),/目标已有修改/);
  const {conflictToken}=await json('compare',{path:file,target});
  await stage(file,{conflictToken});
  assert.equal(getCurrent().scene,scene(32));
  const {previous}=await json('restore',{checkpoint});
  assert.equal((await work('read',{path:file})).content[0].text,scene(10));
  assert.equal(getCurrent().scene,scene(32));
  await assert.rejects(stage(file),/compare/);
  await json('restore',{checkpoint:previous});
  const module='work/bird.tsx';
  await work('write',{path:module,content:'export const bird=1;'});
  drawings['drawings/bird.tsx']='export const bird=2;';
  await assert.rejects(stage(module,{target:'drawings/bird.tsx'}),/绘制模块已修改/);
});

test('跨文件 TS 和 JS 生成器在隔离环境内运行，阻止过期模块与重新生成的旧稿，实验可重开',offline,async t=>{
  const {task,home,change,getCurrent}=fixture(t);
  const {run,work,json,stage}=task(home,true);
  const script='work/scripts/main.ts',path='work/output.json',target='scene.json';
  const source='import {bird} from "../parts/bird.ts";\nconst x:number=9; await vb.writeText("work/output.json",JSON.stringify({objects:[bird(x)]})); return x;';
  await work('write',{path:script,content:source});
  await work('write',{path:'work/parts/bird.ts',content:'import {pair} from "./point.js"; export function bird(x:number){return {id:"bird",kind:"ellipse",pivot:pair(x)}}'});
  await work('write',{path:'work/parts/point.js',content:'if (typeof fetch!=="undefined" || typeof process!=="undefined") throw Error("host");\nexport const pair=x=>[x,2];'});
  const initial=await run({path:script});
  assert.equal(initial.code,0,initial.stderr);
  assert.equal(initial.result,9);
  const find=await json('search',{query:'pair=x'});
  assert.equal(find.matches[0].line,2);
  await work('edit',{path:find.matches[0].path,before:'[x,2]',after:'[x+1,2]'});
  await assert.rejects(stage(path),/生成输入已变化/);
  const fixed=await run({path:script});
  assert.equal(fixed.code,0,fixed.stderr);
  await stage(path);
  assert.equal(getCurrent().scene,scene(10));
  change(42);
  const resumed=task(home,true);
  assert.equal((await resumed.work('script')).content[0].text,source);
  assert.equal((await resumed.json('output')).checkpoint,fixed.checkpoint);
  assert.equal((await resumed.json('history')).length,2);
  const again=await resumed.run({path:script});
  assert.equal(again.code,0,again.stderr);
  await assert.rejects(resumed.stage(path,{sceneRevision:again.sceneRevision}),/上次暂存后另有修改/);
  assert.equal(getCurrent().scene,scene(42));
  await resumed.json('restore',{checkpoint:initial.checkpoint});
  assert.equal((await resumed.work('read',{path})).content[0].text,scene(9));
  const diff=await resumed.json('compare',{path,target});
  assert(diff.issues.length>0);
  assert.equal(getCurrent().scene,scene(42));
});

test('导入只能使用私有工作区相对静态源码，子模块也受相同限制',offline,async t=>{
  const {task}=fixture(t);
  const {run,work}=task();
  for(const source of ['import x from "node:fs";','import "../project/key.js";','import "work/a.js";','import "./.x.js";',
      'import "./a.json";','import "./no.js";','return import("./a.ts")','import "https://example.invalid/a.ts";']){
    const result=await run({source});
    assert.equal(result.code,1,source);
  }
  await work('write',{path:'work/a.ts',content:'export * from "../project/settings.js"'});
  const runModule=()=>run({source:'import "./a.ts";'});
  assert.equal((await runModule()).code,1);
  await work('write',{path:'work/a.ts',content:'await import("node:fs")'});
  assert.equal((await runModule()).code,1);
});

test('固定裁切画面跨同一授权恢复，覆盖后失效，重置不继承旧文件或实验',async t=>{
  const {task,home}=fixture(t);
  const file=path.join(home,'private.json'),name='work/frame.png';
  const image={type:'image',mimeType:'image/png',data:PNG.sync.write(new PNG({width:2,height:2})).toString('base64')};
  const expected={source:'draft',frame:4,maxEdge:120,crop:{x:1,y:2,width:2,height:2},layer:'bird'};
  async function turn(run,resetWorkspace=false){
    const root=fs.mkdtempSync(path.join(home,'turn-'));
    saveJson(path.join(root,'.studio.json'),{author:true,local:true,selection:{ids:['bird']},access:'same-scope'});
    return withAuthorFiles({studio:true,author:true,cwd:root,resetWorkspace},file,()=>run(task(root,true)));
  }
  await turn(async({ctx,work,json,owner})=>{
    ctx.capture=(source,frame,options)=>{
      assert.deepEqual({source,frame,...options},expected);
      return {content:[image],details:{revision:'r0',frames:[{frame}]}};
    };
    await work('capture',{path:name,...expected,pin:true});
    const pinned=workspaceCaptures(owner,true);
    assert.equal(pinned.length,1);
    assert.deepEqual(pinned[0].block,image);
    assert.deepEqual(pinned[0].args,expected);
    await json('checkpoint',{label:'构图参考'});
  });
  await turn(async({ctx,owner,work,json})=>{
    initializeWorkspace(ctx);
    assert.equal(workspaceCaptures(owner,true)[0].details.revision,'r0');
    assert.equal((await work('view',{path:name})).details.capture.args.layer,'bird');
    await work('unpin',{path:name});
    assert.deepEqual(workspaceCaptures(owner,true),[]);
    await work('pin',{path:name});
    await work('write',{path:name,content:'changed'});
    assert.deepEqual(workspaceCaptures(owner),[]);
    await assert.rejects(work('pin',{path:name}),/未被改写/);
    const item=(await json('history'))[0];
    await json('restore',{checkpoint:item.id});
    assert.equal(workspaceCaptures(owner,true).length,1);
    resetWorkspace(owner);
    assert.deepEqual(workspaceCaptures(owner),[]);
  });
  await turn(async({json})=>{
    assert.deepEqual(await json('history'),[]);
    assert.deepEqual(await json('list'),[]);
  },true);
});

test('窗口制作链路中手调与脚本冲突，传最新版本仍拒绝覆盖，处理后只更新暂存稿',async t=>{
  const {fixture:project}=await import('../runtime/test/creation-case.mjs');
  const {liveProduction}=await import('../src/live-production.mjs');
  const {home}=fixture(t);
  const {doc,id}=project(home,false);
  const original=JSON.stringify(doc);
  const win={},snap={...doc,composition:id,base:1,generation:1,production:true};
  const call=(method,args)=>liveProduction(home,win,snap,{method,...args},()=>assert.fail('未授权应用'));
  const work=(action,args)=>call('video_workspace',{action,...args});
  const path='work/scene.json',target='scene.json';
  const draft=x=>JSON.stringify({objects:[{id:'tile',kind:'ellipse',size:[30,30],pivot:[x,140]}]});
  await call('video_begin',{prompt:'圆形图层',settings:{width:640,height:360,fps:30,seconds:3}});
  await work('write',{path,content:draft(90)});
  await call('video_stage_file',{path,target});
  await call('video_patch',{patches:[{id:'tile',changes:{pivot:[201,140]}}]});
  const status=JSON.parse((await work('status')).content[0].text);
  await assert.rejects(call('video_stage_file',{path,target,sceneRevision:status.sceneRevision}),/compare/);
  const read=async()=>JSON.parse((await call('video_read',{path:target})).content[0].text);
  assert.deepEqual((await read()).objects[0].pivot,[201,140]);
  await work('edit',{path,before:'[90,140]',after:'[201,153]'});
  const {conflictToken}=JSON.parse((await work('compare',{path,target})).content[0].text);
  await call('video_stage_file',{path,target,conflictToken});
  assert.deepEqual((await read()).objects[0].pivot,[201,153]);
  assert.equal(JSON.stringify(doc),original);
});

test('旧版副本仅限读取与显式对比，保存后可跨版本恢复，重复内容只保留一份',async t=>{
  const {task,home}=fixture(t);
  const file=path.join(home,'.author-work.json'),key='work/old.json';
  saveJson(file,{version:1,entries:[[key,Buffer.from(scene(7)).toString('base64')]]});
  const {json,stage}=task(home,true);
  assert.deepEqual(await json('read',{path:key}),JSON.parse(scene(7)));
  await assert.rejects(stage(key),/缺少来源版本/);
  for(let i=0;i<14;i++)await json('checkpoint',{label:'尝试 '+i});
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.version,2);
  assert.equal(saved.blobs.length,1);
  assert.equal(saved.history.length,12);
  const {work}=task(home,true);
  assert.equal((await work('read',{path:key})).content[0].text,scene(7));
});
