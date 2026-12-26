import '../runtime/test/offline-environment.mjs';
import {starterFixture} from './starter-fixture.mjs';
import {test} from 'node:test';
import {expandKeyEdits} from '../src/key-edits.mjs';
import {mergeIndependent} from '../runtime/agent-turn.mjs';
import {createProjectWorkspaceView} from '../src/agent-workspace-view.mjs';
import {createAgentDraft} from '../src/agent-draft.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {proposal} from '../runtime/src/guard.mjs';
import {propertyChanges} from '../runtime/src/manual-edits.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const make=async(root,id,doc,prompt,more={})=>createAgentDraft({root,id,doc,frame:15,prompt,autoSound:false,settings:{width:640,height:360,seconds:3,fps:30},signal:AbortSignal.timeout(12000),...more});
test('空工程创作、手改后再交接，局改和重交都只改目标',async()=>{
for(const [title,human,agent] of [['Weekend market','Dec 24','Doors open'],['Camera basics','Exposure','Lesson 2']]){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-doc-check-'));
 let task;
 try{
  const manifest=JSON.parse(fs.readFileSync('starter/vidbricks-project.json','utf8'));
  delete manifest.art; delete manifest.components; delete manifest.componentVersions.Ribbon;
  const s=manifest.compositions[0],id=s.id; s.objects=[];
  const values={positions:{},scales:{},landings:{},timing:{}};
  fs.mkdirSync(path.join(root,'public'));
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(manifest));
  fs.writeFileSync(path.join(root,'vidbricks-refine.json'),JSON.stringify(values));
  task=await make(root,id,{manifest,values},title);
  const program={soundtrack:false,objects:[
    {id:'background',kind:'rectangle',size:[640,360],color:'#273947'},
    {id:'title',kind:'text',text:title,editGroup:'caption',pivot:[320,80],size:[540,80],keys:[{f:0,x:-70},{f:60,x:12}]},
    {id:'label',kind:'text',text:'Info',editGroup:'caption',pivot:[320,240],size:[400,80]}]};
  await task.execute('video_write',{path:'scene.json',content:JSON.stringify(program)});
  const {next,issue}=task.snapshot(); assert(next);assert.equal(issue,undefined);task.close();task=null;
  assert.equal(next.manifest.compositions[0].objects.find(n=>n.id==='title').editGroup,'caption');
  const hand=proposal(schema(next.manifest),next,id,15,{kind:'selection',ids:['title']},[{id:'title',op:'text',value:human}]).next;
  task=await make(root,id,hand,'仅修改标签',{scope:{kind:'selection',ids:['label']}});
  const {revision}=JSON.parse((await task.execute('studio_selection')).content[0].text);
  await task.execute('studio_preview',{revision,operations:[{id:'label',op:'text',value:agent}]});
  const edited=task.snapshot().next;
  const changes=propertyChanges(hand,edited,id);
  assert.deepEqual(changes.map(c=>c.layer),['label']);
  task.close();
  task=await make(root,id,hand,'仅修改标签');
  await task.execute('video_patch',{patches:[{id:'label',changes:{text:agent}}]});
  const delta=task.snapshot().next;
  assert.deepEqual([...new Set(propertyChanges(hand,delta,id).map(c=>c.layer))],['label']);
  task.close();
  task=await make(root,id,hand,'仅修改标签');
  program.objects[2].text=agent;
  await task.execute('video_write',{path:'scene.json',content:JSON.stringify(program)});
  const replaced=task.snapshot().next;
  assert.deepEqual([...new Set(propertyChanges(hand,replaced,id).map(c=>c.layer))],['label']);
  task.revise('改为无声');
  assert.match(task.snapshot().issue,/更新/);
  task.close();
  task=await make(root,id,hand,'仅修改标签',{scope:{kind:'selection',ids:['label']}});
  await assert.rejects(task.execute('video_write',{path:'scene.json',content:JSON.stringify(program)}),/选区/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'vidbricks-project.json'))).compositions[0].objects.length,0);
 } finally {task?.close();fs.rmSync(root,{recursive:true,force:true});}
}
});

test('各类组件内不扩大到同族兄弟层',()=>{
const manifest = JSON.parse(fs.readFileSync('./starter/vidbricks-project.json', 'utf8'))
const base = manifest.compositions[0]
const textLayer = base.objects.find(row => row.component === 'Title')
for (const family of ['group', 'vb-part-example', 'vb-free-example']) {
  const group = {id: 'root', name: 'Root', group: true, component: 'Group',
    family, from: 0, to: base.duration, pivot: [30, 30]}
  const children = ['credit', 'name'].map(id => ({...textLayer, id, parentId: group.id}))
  const scene = {...base, objects: [group, ...children]}
  const doc = {manifest: {...manifest, compositions: [scene]}, values: {}}
  const scope = {kind: 'selection', ids: [children[0].id]}
  const edit = [{id: children[1].id, op: 'text', value: 'changed'}]
  const result = proposal(schema(doc.manifest), doc, scene.id, 0, scope, edit)
  assert.deepEqual(result.outside,['name']);
}
});
import {callWindow} from '../src/studio-tools.mjs'
import {createHub} from '../src/app-hub.mjs'

test('单窗、多窗经连接层完整调用全部工程工具',async t=>{
const cases = {
  project_context: {}, project_list: {}, project_assets: {},
  project_read: {path: 'src/art.tsx'}, project_search: {query: 'export'}
}
for (const count of [1, 2]) {
  const studios = new Map()
  for (let i = 0; i < count; i++) {
    studios.set('local' + i, {ready: true, project: {id: 'p' + i, root: starterFixture(t)}})
  }
  const hub = createHub(studios)
  for (const [name, data] of Object.entries(cases)) {
    const answers = []
    for (const mode of ['direct', 'trusted', 'explicit']) {
      const metadata = mode === 'direct' ? {} : {mcpTrusted: true}
      const input = mode === 'explicit' ? {project: 'p0', ...data} : data
      const request = (method, args) =>
        hub.dispatch({method, ...args, ...metadata}, AbortSignal.timeout(5000))
      try {
        const result = await callWindow(request, name, input)
        answers.push('ok/' + Boolean(result.content))
      } catch (error) {
        answers.push(error.issues?.[0].keys?.join(',') ?? error.message)
      }
    }
    assert.equal(answers.at(-1),'ok/true');
    for(const row of answers.slice(0,2))assert.match(row,count===1?/ok\/true/:/指定唯一/);
  }
}
});
test('脚本和说明在授权范围内可查可读，分页保留末项并隔离敏感项',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-view-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.copyFileSync('starter/vidbricks-project.json',path.join(root,'vidbricks-project.json'));
 fs.mkdirSync(path.join(root,'scripts'),{recursive:true});
 fs.writeFileSync(path.join(root,'scripts/notes.js'),'pattern-value\n'.repeat(250));
 fs.writeFileSync(path.join(root,'README.md'),'pattern-value');
 fs.writeFileSync(path.join(root,'.env'),'pattern-value');
 const view=createProjectWorkspaceView({root});
 const search=page=>view.execute('project_search',{query:'pattern-value',page,limit:100});
 assert.equal(search(1).total,251);
 assert.equal(search(3).matches.length,51);
 assert.equal(view.execute('project_read',{path:'README.md'}).text,'pattern-value');
 assert.throws(()=>view.execute('project_read',{path:'.env'}));
});
test('增删、修改同批关键帧保留独立轴，重复帧拒绝',()=>{
 const row={keys:[{f:0,scale:2},{f:8,x:10}]};
 assert.deepEqual(expandKeyEdits(row,{keyRemove:[8],keyInsert:[{f:9,y:22}],keyEdits:[{f:0,scaleX:3}]}).keys,
 [{f:0,scale:2,scaleX:3},{f:9,y:22}]);
 assert.throws(()=>expandKeyEdits(row,{keyInsert:[{f:8,y:2}]}));
 assert.equal(row.keys[1].x,10);
});
test('同层不同属性合并，同一属性冲突不覆盖手改',()=>{
 const manifest=JSON.parse(fs.readFileSync('starter/vidbricks-project.json'));
 const base={manifest,values:{}},scene=manifest.compositions[0],id=scene.id;
 const title=scene.objects.find(o=>o.component==='Title').id;
 const edit=(op,value)=>proposal(schema(manifest),base,id,0,{kind:'selection',ids:[title]},[{op,id:title,value}]).next;
 const local=edit('text','Local'),other=edit('text','Other');
 const alternate=structuredClone(base);
 alternate.manifest.compositions[0].objects.find(o=>o.id===title).name='Changed';
 const merged=mergeIndependent(id,base,local,alternate);
 assert.deepEqual(merged.values,local.values);
 assert.deepEqual(merged.manifest,alternate.manifest);
 assert.throws(()=>mergeIndependent(id,base,local,other),/变化/);
});

import {prepareAgentCopy} from '../src/agent-copy.mjs';
test('受邀原生工作副本使用未保存值，脚本和直接写入均不会写穿原件',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-isolated-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'demo.js'),'original');
 fs.writeFileSync(path.join(root,'.env'),'not available');
 const doc={manifest:{compositions:[]},values:{positions:{caption:[2,3]}}};
 const copy=prepareAgentCopy(root,{id:'example',doc});
 try{
  assert.equal(copy.changed(),undefined);
  assert.equal(fs.existsSync(path.join(copy.cwd,'.env')),false);
  fs.writeFileSync(path.join(copy.cwd,'demo.js'),'updated');
  fs.writeFileSync(path.join(copy.cwd,'vidbricks-refine.json'),JSON.stringify({positions:{}}));
  assert.deepEqual(copy.changed().values.positions,{});
  assert.equal(fs.readFileSync(path.join(root,'demo.js'),'utf8'),'original');
  assert.equal(fs.existsSync(path.join(root,'vidbricks-refine.json')),false);
 }finally{copy.close();}
});
import {cachedObservation} from '../runtime/observations.mjs';
import {automaticSound} from '../runtime/video-sound.mjs';
import {setDetail,parameter} from '../runtime/src/effect-detail.mjs';
import {templates,sampleEffects} from '../runtime/src/effects.mjs';
import {effectKey} from '../runtime/src/note-detail.mjs';
import {bind} from '../src/agent-sessions.mjs';
import {agentMcpInjection} from '../src/agent-mcp.mjs';
test('缓存按输入隔离，取消和调用者自行改值不影响后续观察',async()=>{
 let calls=0;
 const load=async()=>({content:[{type:'text',text:String(++calls)}]});
 const a=await cachedObservation('one',undefined,load);
 a.content[0].text='edited';
 assert.equal((await cachedObservation('one',undefined,load)).content[0].text,'1');
 assert.equal((await cachedObservation('two',undefined,load)).content[0].text,'2');
 await assert.rejects(cachedObservation('one',AbortSignal.abort(),load),/abort/i);
 assert.equal(calls,2);
});
test('普通创作和专项创作由作者决定配乐，不覆盖原声和静音',()=>{
 for(const brief of ['讲解建筑空间','制作一个游戏投放广告']){
   assert.equal(automaticSound({},brief),false);
   assert.equal(automaticSound({soundtrack:'auto'},brief),true);
   assert.equal(automaticSound({soundtrack:'auto'},brief+'，全片静音'),false);
   assert.equal(automaticSound({soundtrack:'authored'},brief,true),false);
 }
});
test('可调效果由有效参数决定，面板和批注使用同一字段',()=>{
 for(const type of ['shake','pulse']){
   const fx=templates.find(f=>f.type===type),spec=parameter(fx);
   assert.equal(effectKey(spec.label[0]),spec.key);
   const next=setDetail(fx,40);
   assert.notDeepEqual(sampleEffects([next],.08,100,100),sampleEffects([fx],.08,100,100));
   assert.deepEqual(setDetail(next,null),fx);
 }
 assert.equal(parameter({type:'program',program:{x:2}}),undefined);
});
test('无原生恢复能力时开新会话，不重复使用旧 ID，WSL 不注入 Windows 路径',t=>{
 const reports=[],options={cwd:starterFixture(t),composition:'Scene',chat:crypto.randomUUID(),report:event=>reports.push(event)};
 const entry={id:'demo',identity:'demo',protocol:'acp'};
 const first=bind(options,entry);
 try{first.bound('a',{resume:false});}finally{first.release();}
 const next=bind(options,entry);
 try{assert.equal(next.session,undefined);next.bound('b');}finally{next.release();}
 assert(reports.some(e=>e.phase==='newSession'));
 assert.equal(agentMcpInjection({protocol:'codex',wsl:'Linux'},'/mnt/c/Project').status,'bridge-only');
});
import {rangeValues,protection} from '../runtime/src/guard.mjs';
test('并发剪辑合并不相交的半开区间，重叠的同一属性保留冲突',()=>{
 const manifest=JSON.parse(fs.readFileSync('starter/vidbricks-project.json'));
 const base={manifest,values:JSON.parse(fs.readFileSync('starter/vidbricks-refine.json'))};
 const scene=manifest.compositions[0],title=scene.objects.find(o=>o.component==='Title').id;
 const edit=(from,to,value)=>proposal(schema(manifest),base,scene.id,from,{kind:'range',targets:[title],from,to},[{op:'text',id:title,value}]).next;
 const a=edit(12,22,'Local'),b=edit(22,35,'Other');
 const next=mergeIndependent(scene.id,base,a,b);
 const read=f=>rangeValues(next.manifest.compositions[0],next.values,f).content?.[title]?.text;
 assert.deepEqual([11,12,21,22,34,35].map(read),[undefined,'Local','Local','Other','Other',undefined]);
 assert.throws(()=>mergeIndependent(scene.id,base,a,edit(21,34,'Overlap')),/变化/);
});
test('相对位移按已有覆盖切开，锁住单轴时另一轴仍可修改',()=>{
 const manifest=JSON.parse(fs.readFileSync('starter/vidbricks-project.json'));
 const base={manifest,values:JSON.parse(fs.readFileSync('starter/vidbricks-refine.json'))};
 const scene=manifest.compositions[0],id=scene.objects.find(o=>o.component==='Title').id;
 const change=(doc,from,to)=>proposal(schema(manifest),doc,scene.id,from,{kind:'range',targets:[id],from,to},[{op:'move',id,value:[10,2]}]).next;
 const next=change(change(base,12,22),18,33);
 const read=f=>rangeValues(next.manifest.compositions[0],next.values,f).positions?.[id]?.[0]??0;
 assert.deepEqual([11,12,17,18,21,22,32,33].map(read),[0,10,10,20,20,10,10,0]);
 const locked={manifest,values:protection(scene,base.values,[id],['scaleX'],true)};
 const scale=value=>proposal(schema(manifest),locked,scene.id,10,{kind:'selection',ids:[id]},[{op:'layer',id,value}]);
 assert(scale({scaleX:120}).conflicts.length);
 assert(scale({scaleY:110}).next);
});

test('续作只保留私有工作文件，工程换源、未保存值和检索版本同时刷新',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-resume-copy-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const doc={manifest:{compositions:[]},values:{positions:{}}};
 const request={id:'composition',doc,session:'author'};
 const file=path.join(root,'source.txt');
 fs.writeFileSync(file,'v1 needle needle');
 const view=createProjectWorkspaceView({root});
 const search={query:'needle',limit:1};
 const first=view.execute('project_search',search);
 assert.equal(first.next,2);
 assert.equal(view.execute('project_search',{...search,page:2,ifRevision:first.revision}).matches.length,1);
 const a=prepareAgentCopy(root,request);
 try{
  fs.mkdirSync(path.join(a.cwd,'work'));
  fs.writeFileSync(path.join(a.cwd,'work','edit.py'),'print(42)');
  fs.writeFileSync(path.join(a.cwd,'work','.env'),'private');
  fs.writeFileSync(path.join(a.cwd,'source.txt'),'scratch');
 }finally{a.close();}
 fs.writeFileSync(file,'v2 needle');
 assert.throws(()=>view.execute('project_search',{...search,page:2,ifRevision:first.revision}),/变化/);
 doc.values.positions.title=[2,3];
 const b=prepareAgentCopy(root,request);
 try{
  assert.equal(fs.readFileSync(path.join(b.cwd,'work','edit.py'),'utf8'),'print(42)');
  assert(!fs.existsSync(path.join(b.cwd,'work','.env')));
  assert.equal(fs.readFileSync(path.join(b.cwd,'source.txt'),'utf8'),'v2 needle');
  assert.equal(b.changed(),undefined);
 }finally{b.close();}
});

test('相同输入合并并发取帧，取消单个请求不影响其他调用，全部取消可重试',async()=>{
  let reads=0,release,shared;
  const load=signal=>new Promise(resolve=>{
    reads++;shared=signal;
    release=()=>resolve({content:[{type:'text',text:'ok'}]});
  });
  const a=new AbortController(),b=new AbortController();
  const first=cachedObservation('parallel-one',a.signal,load);
  const second=cachedObservation('parallel-one',b.signal,load);
  await Promise.resolve();
  a.abort();
  await assert.rejects(first,/abort/i);
  assert.equal(reads,1);
  assert.equal(shared.aborted,false);
  release();
  assert.equal((await second).content[0].text,'ok');
  const third=cachedObservation('parallel-two',b.signal,load);
  await Promise.resolve();
  b.abort();
  await assert.rejects(third,/abort/i);
  assert.equal(shared.aborted,true);
  release();
  const retry=await cachedObservation('parallel-two',undefined,async()=>({content:[{type:'text',text:'retry'}]}));
  assert.equal(retry.content[0].text,'retry');
});
