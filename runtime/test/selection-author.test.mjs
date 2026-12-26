import {copyStarter} from '../../test/starter-fixture.mjs';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {prepare} from '../host.mjs';
import {saveJson,readJson} from '../../src/files.mjs';
import {stagedArt,retainArt} from '../generated-art.mjs';
import {describeScope} from '../src/guard.mjs';

const a='cards:a:tile',b='cards:b:tile';
async function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-author-edit-'));
  const release=retainArt(directory);
  t.after(()=>{release();fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});});
  copyStarter(directory);
  const state=await prepare({directory}),{manifest,values}=state.job;
  const doc={manifest,values:{...values,positions:{'scene:title':[3,-12]}}};
  const input={action:'refine',id:'LayeredScene',model:'local/fixture',session:randomUUID(),frame:26,
    prompt:'只给选中的卡片做独立的装饰',doc,scope:{kind:'range',targets:[a],from:20,to:42}};
  const run=(invoke,params={})=>assistant({directory,state,invoke,signal:AbortSignal.timeout(60000)},{...input,...params});
  return {directory,run,doc};
}

test('Pi 重构同一实例用私有 TSX 试画，跨轮保留源码、范围与原有未保存编辑',async t=>{
  const {directory,run,doc}=await setup(t);
  const first=await run(async({author,studio,observe,cwd,signal})=>{
    assert(author&&studio);
    const read=f=>readJson(path.join(cwd,f));
    assert.deepEqual(read('previous.json').objects.map(n=>n.id),[a]);
    assert.deepEqual(read('vidbricks-project.json').compositions,[]);
    await assert.rejects(observe('video_frames',{frames:[24],layer:b},signal),/独显/);
    const draft={layers:[{anchor:a,name:'微光',kind:'drawing',component:'LocalGlow',x:32,y:47,width:16,height:15}],
      components:[{name:'LocalGlow'}]};
    saveJson(path.join(cwd,'scene.json'),draft);
    fs.mkdirSync(path.join(cwd,'drawings'),{recursive:true});
    const write=color=>fs.writeFileSync(path.join(cwd,'drawings/art.tsx'),
      'export default {LocalGlow:()=> <div style={{width:30,height:10,background:"'+color+'"}}/>}');
    write('orange');
    const first=await observe.check({frames:[26]},signal);
    write('gold');
    const second=await observe.check({frames:[26]},signal);
    const [created]=second.details.affected;
    const solo=await observe('video_frames',{frames:[26],layer:created},signal);
    assert.equal(solo.details.layer,created);
    assert.notEqual(first.details.revision,second.details.revision);
    assert.notEqual(first.content.find(b=>b.type==='image').data,second.content.find(b=>b.type==='image').data);
    return '添加了可独立修改的光条';
  },{action:'rebuild'});
  assert(first.snapshot);
  assert.equal(first.next.manifest.compositions[0].objects.at(-1).component,'LocalGlow');
  const art=stagedArt(directory,first.next.manifest);
  assert([...art.values()].some(text=>text.includes('gold')));
  assert(!fs.readdirSync(path.join(directory,'src')).some(name=>name.startsWith('ai-')));
  const added=first.next.manifest.compositions[0].objects.at(-1).id;
  assert.deepEqual(first.nextScope,{kind:'range',targets:[a,added],from:20,to:42});
  const second=await run(async({cwd})=>{
    assert.deepEqual(readJson(path.join(cwd,'scene.json')).objects.map(n=>n.id).sort(),[added,a].sort());
    return JSON.stringify({operations:[{op:'scale',id:a,value:82},{op:'layer',id:added,value:{opacity:90}}]});
  },{doc:first.next,scope:first.nextScope,prompt:'卡片再小一点，光条淡一些'});
  const row=(d,key,f)=>describeScope(d.manifest.compositions[0],d.values,{ids:[key]},f)[0];
  assert.deepEqual(stagedArt(directory,second.next.manifest),art);
  assert.equal(row(second.next,added,30).opacity,90);
  for(let f=0;f<90;f++){
    assert.deepEqual(row(second.next,b,f),row(doc,b,f));
    if(f>=20&&f<42)assert.equal(row(second.next,a,f).scale,82);
    else assert.deepEqual(row(second.next,a,f),row(doc,a,f));
  }
  assert.deepEqual(second.next.values.positions,doc.values.positions);
});

test('选区中断可恢复当前授权的草稿，切换目标后不读取旧稿',async t=>{
  const {run}=await setup(t);
  const stop=async({cwd})=>{
    const file=path.join(cwd,'scene.json'),state=readJson(file);
    state.objects[0].opacity=60;
    saveJson(file,state);
    throw Error('本地中断');
  };
  await assert.rejects(run(stop),/本地中断/);
  const other=await run(async({cwd})=>{
    const [row]=readJson(path.join(cwd,'scene.json')).objects;
    assert.equal(row.id,b);
    assert.equal(row.opacity,100);
    return JSON.stringify({reason:'保持原样'});
  },{scope:{kind:'selection',ids:[b]}});
  assert(!other.next);
  const resumed=await run(async({cwd})=>{
    assert.equal(readJson(path.join(cwd,'scene.json')).objects[0].opacity,60);
    return '已从检查点恢复';
  });
  assert(resumed.next);
});
