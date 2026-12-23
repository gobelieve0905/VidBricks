import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {notes} from '../notes.mjs';
import {validateNote,validateNotes} from '../src/notes.mjs';
const note={composition:'Main',edition:'master',baseline:'a'.repeat(64),width:640,height:360,fps:30,from:60,to:72,limit:true,
  box:[10,20,30,40],targets:['gel-23'],property:'width',event:'fusion',offset:-5,message:'调宽',status:'draft'};
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-notes-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('T5.1 首写才建目录，草拟、修改、关闭、删除和恢复独立于工程',t=>{
  const root=setup(t);
  const call=(action,sequence,id,patch)=>notes(root,{action,sequence,id,note:patch});
  assert.deepEqual(call('list').items,[]);
  assert.deepEqual(fs.readdirSync(root),[]);
  const {id}=call('create',0,null,note).items[0];
  assert.equal(call('update',1,id,{status:'open',box:[30,20,0,0],to:61}).items[0].status,'open');
  assert.throws(()=>call('close',1,id),/另一窗口/);
  assert.equal(call('close',2,id).items[0].status,'closed');
  assert.ok(call('delete',3,id).items[0].deleted);
  assert.equal(call('restore',4,id).items[0].deleted,false);
  assert.equal(call('list').items[0].number,1);
  assert.deepEqual(fs.readdirSync(root),['.vidbricks']);
  assert.deepEqual(fs.readdirSync(path.join(root,'.vidbricks')),['notes']);
});
test('T5.1 拒绝未知版本、越界、路径注入、重复目标、错误事件',()=>{
  assert.throws(()=>validateNotes({version:2,revision:0,items:[]}));
  for(const patch of [{box:[641,0,0,0]},{from:72},{file:'../'},{targets:['id','id']},{offset:null},{baseline:'?'}])
    assert.throws(()=>validateNote({...note,...patch}));
});

import {pointAt,noteFrame} from '../src/notes.mjs';
test('T5.2 模拟双屏负坐标、显示缩放、平移、留白和旋转父层，合成坐标与绝对帧',()=>{
  for(const scale of [.25,.75,1,1.25,2,4])for(const left of [-1920,321.5,2560]){
    const rect={left,top:71.25,width:640*scale,height:360*scale};
    const a=Math.PI/3;
    const x=320+24*Math.cos(a)-50*Math.sin(a),y=180+24*Math.sin(a)+50*Math.cos(a);
    const [u,v]=pointAt(rect,note,left+x*scale,rect.top+y*scale);
    assert.ok(Math.hypot(x-u,y-v)<=1);
    assert.deepEqual(pointAt(rect,note,left-20,rect.top-20),[0,0]);
    for(let f=15;f<90;f++)assert.equal(noteFrame(rect,15,90,left+(f-15)*rect.width/75),f);
  }
});

import {groupNotes,reviewGroups,notePrompt} from '../src/note-review.mjs';
import {prepare} from '../host.mjs';
import {assistant,history} from '../../test/legacy/runtime/assistant.mjs';
import {layerGraph} from '../../src/layers.mjs';
import {noteDigest} from '../src/notes.mjs';

async function sample(t){
  const root=setup(t);
  fs.cpSync(new URL('../../starter/',import.meta.url),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  const state=await prepare({directory:root});
  const {manifest,values}=state.job,scene=manifest.compositions[0],current={manifest,values};
  const baseline=await noteDigest(current),graph=layerGraph(scene,values);
  const n={id:'first',number:1,composition:scene.id,edition:'||',baseline,width:scene.width,height:scene.height,
    fps:scene.fps,from:4,to:6,targets:['scene:title'],property:'text',message:'改标题',limit:true,status:'open'};
  const opts={scene,values,edition:'||',baseline,graph};
  return {root,state,current,n,opts};
}
test('T5.4 合并重复标记，跨镜头拆分，冲突与空交集不放宽，同帧附件只附一次',async t=>{
  const {n,opts,current}=await sample(t);
  const scene={...opts.scene,shots:[{from:0,to:5},{from:5,to:90}]};
  const split=groupNotes([n,n],{...opts,scene});
  assert.deepEqual(split.map(g=>[g.scope.from,g.scope.to]),[[4,5],[5,6]]);
  assert.equal(split[0].notes.length,1);
  assert.throws(()=>groupNotes([n,{...n,id:'two',message:'其他'}],opts),/重叠/);
  for(const [a,b] of [['','text'],['radius','光晕半径']])
    assert.throws(()=>groupNotes([{...n,property:a},{...n,id:'two',property:b,message:'其他'}],opts),/重叠/);
  for(const patch of [{selection:['other']},{references:['other']},{baseline:'b'.repeat(64)}])
    assert.throws(()=>groupNotes([n],{...opts,...patch}));
  const groups=groupNotes([n,{...n,id:'two',targets:['scene:artwork'],property:'asset'}],opts);
  let calls=0,images=0;
  await reviewGroups(groups,{current,composition:n.composition},true,async body=>{
    calls++;images+=Number(!!body.attachment);
    return {next:current};
  });
  assert.equal(calls,2);assert.equal(images,1);
});
test('T5.4 仅发送明确选中意见到固定模型，限帧精修，不写入会话历史',async t=>{
  const {root,state,current,n,opts}=await sample(t);
  const groups=groupNotes([n],opts);
  assert.ok(!notePrompt(groups[0]).includes(n.baseline));
  let count=0;
  const ctx={directory:root,state,signal:AbortSignal.timeout(15000),invoke:async input=>{
    count++;
    assert.match(input.prompt,/改标题/);
    assert.ok(!input.images);
    return JSON.stringify({operations:[{op:'text',id:'scene:title',value:'晨光'}]});
  }};
  const result=await reviewGroups(groups,{current,composition:n.composition},false,body=>assistant(ctx,body));
  assert.equal(count,1);assert.deepEqual(history(root),[]);
  assert.equal(result.results[0].diff[0].complete,true);
  assert.ok(result.next.manifest.compositions[0].regions.length);
});

import {statusOf,associations,noteDiff} from '../src/note-review.mjs';
test('T5.5 差异与采用关联，部分完成、中止、删除、调速与过期修订',async t=>{
  const {root,n,current,opts,state}=await sample(t);
  const first=notes(root,{action:'create',sequence:0,note:n}).items[0];
  const group=groupNotes([first],opts)[0];
  const empty=noteDiff(group,current,current,n.composition);
  assert.throws(()=>associations([{diff:empty}],n.baseline,'b'.repeat(64),'c'.repeat(64)),/未全部/);
  const draft={current,composition:n.composition};
  await assert.rejects(reviewGroups([group],draft,false,async()=>{throw Error('取消');}),/取消/);
  assert.equal(notes(root,{action:'list'}).items[0].status,'open');
  const wrong=structuredClone(current);
  wrong.values.content={'scene:title':{text:'清晨'}};
  assert.throws(()=>noteDiff(group,current,wrong,n.composition),/超出/);
  const {proposal}=await import('../src/guard.mjs');
  const {next}=proposal(state.registry,current,n.composition,4,group.scope,[{op:'text',id:'scene:title',value:'清晨'}]);
  const diff=noteDiff(group,current,next,n.composition);
  const later={...group,notes:[{...first,id:'second',number:2}]};
  const partial=proposal(state.registry,current,n.composition,4,{...group.scope,to:5},[{op:'text',id:'scene:title',value:'清晨'}]);
  const overwritten=await reviewGroups([group,later],draft,false,async body=>body.doc===current?{next}:partial);
  assert.equal(overwritten.results[0].diff[0].complete,false);
  assert.throws(()=>associations(overwritten.results,n.baseline,'b'.repeat(64),'c'.repeat(64)),/未全部/);
  const digest=await noteDigest(next);
  const links=associations([{diff}],n.baseline,digest,digest);
  const applied=notes(root,{action:'associate',sequence:1,links}).items[0];
  assert.equal(statusOf(applied,digest),'applied');
  assert.equal(statusOf(applied,n.baseline),'open');
  assert.equal(statusOf(applied,'a'.repeat(64)),'stale');
  assert.throws(()=>notes(root,{action:'associate',sequence:1,links}),/另一窗口/);
  assert.throws(()=>groupNotes([{...first,event:'cards:highlight',offset:0}],opts),/事件/);
  assert.throws(()=>groupNotes([{...first,targets:['missing']}],opts),/删除/);
});

import {deliver} from '../delivery.mjs';
import {BatchQueue} from '../batch.mjs';
import {exportBundle,capturePart} from '../resource-store.mjs';
import {createPart} from '../src/editor/custom-parts.mjs';
import {unpack} from '../src/resource-package.mjs';
test('T5.6 批注内容与标记不进入 PNG、MP4、批量任务或组件包，损坏不妨碍导出',async t=>{
  const {root,n,current,opts}=await sample(t);
  const id=n.composition,message='private-note-'+crypto.randomUUID();
  const png=path.join(root,'a.png'),after=path.join(root,'b.png');
  const snapshot=await prepare({directory:root,mode:'export'});
  await deliver(snapshot,png,{frame:5});
  notes(root,{action:'create',sequence:0,note:{...n,message,box:[2,2,120,120]}});
  const withNote=await prepare({directory:root,mode:'export'});
  assert.ok(!JSON.stringify(withNote.job).includes(message));
  await deliver(withNote,after,{frame:5});
  assert.ok(fs.readFileSync(png).equals(fs.readFileSync(after)));
  const group=createPart(opts.scene,current.values,['scene:title','scene:artwork'],'独立组件');
  const part=capturePart(opts.scene,{...current,values:group.values},group.id);
  const output=exportBundle(root,current.manifest,[{part,name:'独立组件'}]);
  assert.ok(!JSON.stringify(unpack(fs.readFileSync(output.location))).includes(message));
  fs.writeFileSync(path.join(root,'.vidbricks/notes/index.json'),'{');
  assert.throws(()=>notes(root,{action:'list'}));
  const reopened=await prepare({directory:root,mode:'export'});
  assert.deepEqual(reopened.job.manifest,snapshot.job.manifest);
  const queue=new BatchQueue(root);
  try{
    queue.start({version:'local',snapshots:new Map([[id,reopened]])},{id,choices:[{}],template:'sample'});
    await queue.worker;
    const result=queue.status();
    assert.equal(result.done,1,JSON.stringify(result.jobs[0].error));
    for(const file of [result.manifest,result.jobs[0].destination]){
      const bytes=fs.readFileSync(file);
      assert.ok(bytes.length>100&&!bytes.includes(message));
    }
  }finally{await queue.close();}
});

import {noteTargets} from '../src/editor/notes.mjs';
test('T7.2 使用父层旋转后画面包围盒，按实例识别同名目标，保护与框选不自动授权',()=>{
  const parent={id:'group'};
  const nodes=new Map(['a','b'].map(id=>[id,{id,name:'标题'}]));
  const graph={nodes,ancestors:r=>r.id==='a'?[parent]:[]};
  const angle=Math.PI/2;
  const x=320+40*Math.cos(angle)-20*Math.sin(angle),y=180+40*Math.sin(angle)+20*Math.cos(angle);
  const boxes=['a','b'].map(id=>({id,left:x-5,top:y-20,width:10,height:40}));
  const resolve=(ids,box=[300,220,0,0],id)=>noteTargets(graph,boxes,ids,{box,id});
  assert.equal(resolve(['a']).pick,'a');
  assert.equal(resolve(['b']).pick,'b');
  assert.equal(resolve(['a','b']).pick,'');
  assert.equal(resolve([]).pick,'');
  assert.equal(resolve(['a'],[295,209,10,10]).pick,'');
  assert.deepEqual(resolve([],[360,200,0,0]).candidates,[]);
  assert.equal(resolve(['a'],undefined,'saved').pick,'');
  assert.equal(noteTargets(graph,boxes.slice(0,1),[],{box:[300,220,0,0]}).pick,'a');
  parent.protect=['position'];
  assert.ok(resolve([]).locked('a'));
  assert.equal(resolve(['a']).pick,'');
});

test('T7.3 旧批注补绑保留编号，拒绝跨合成和另一窗口过期写入',t=>{
  const root=setup(t);
  const old={...note,targets:[]};
  delete old.property;
  const {id}=notes(root,{action:'create',sequence:0,note:old}).items[0];
  const update=patch=>notes(root,{action:'update',sequence:1,id,note:patch});
  assert.throws(()=>update({composition:'Other'}),/跨合成/);
  assert.throws(()=>update({edition:'other'}),/跨合成/);
  const row=update({targets:['title'],box:[22,11,0,0],from:61,to:75}).items[0];
  assert.deepEqual([row.id,row.number,row.message,row.box,row.from,row.to],[id,1,note.message,[22,11,0,0],61,75]);
  assert.throws(()=>update({message:'覆盖'}),/另一窗口/);
  assert.deepEqual(notes(root,{action:'list'}).items[0],row);
  const graph={nodes:new Map([['new',{name:'标题'}]]),ancestors:()=>[]};
  const result=noteTargets(graph,[{id:'new',left:0,top:0,width:80,height:80}],[],row);
  assert.ok(result.locked('title'));
  assert.equal(result.pick,'');
});

test('T7.4 目标、版本、事件和意见冲突在请求前阻断整批',async t=>{
  const {n,opts,current}=await sample(t);
  let calls=0;
  for(const [rows,patch] of [
    [[n],{selection:['other']}],
    [[n],{baseline:'b'.repeat(64)}],
    [[{...n,event:'missing',offset:0}],{}],
    [[n,{...n,id:'other',message:'不同要求'}],{}],
    [[n,{...n,id:'private',targets:[]}],{}]
  ])await assert.rejects(async()=>reviewGroups(groupNotes(rows,{...opts,...patch}),
    {current,composition:n.composition},false,async()=>{calls++;return {next:current};}));
  assert.equal(calls,0);
});

test('T7.5 30 fps 末帧、整镜和跨镜的请求范围',async t=>{
  const {n,opts}=await sample(t);
  assert.equal(opts.scene.fps,30);
  const ranges=(patch,context=opts)=>groupNotes([{...n,...patch}],context).map(({scope})=>[scope.from,scope.to-1]);
  assert.deepEqual(ranges({from:89,to:90}),[[89,89]]);
  assert.deepEqual(ranges({from:0,to:1,limit:false}),[[0,89]]);
  assert.deepEqual(ranges({from:43,to:47},{...opts,scene:{...opts.scene,shots:[{from:0,to:45},{from:45,to:90}]}}),[[43,44],[45,46]]);
});
