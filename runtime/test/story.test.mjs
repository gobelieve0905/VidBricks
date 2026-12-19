import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,cpSync,rmSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {prepare} from '../host.mjs';
import {assistant} from '../assistant.mjs';
import {format,storyboard,createDocument} from '../src/story.mjs';
import {chime} from '../creation.mjs';
import {layerGraph,editLayers,duplicateLayers} from '../../src/layers.mjs';

const settings={width:360,height:640,fps:30,seconds:15,count:3};
const plan=[3,7,5].map((seconds,n)=>({seconds,title:'山间早市'+n,background:'#f2f2f2',accent:'#dc3946',ink:'#212128',
  button:n===2?'去看看':'',sound:'bell',media:0}));
const files=[{kind:'image',path:'artwork/night.svg',name:'夜色'}];

test('生成参数及分镜时间校验，镜头长度合计严格等于合成',()=>{
  assert.throws(()=>format({...settings,width:359}));
  assert.throws(()=>storyboard(plan.slice(1),settings,files));
  assert.throws(()=>storyboard([{...plan[0],title:null},...plan.slice(1)],settings,files));
  assert.deepEqual(storyboard(plan,settings,files).map(s=>s.to),[90,300,450]);
  assert.equal(chime('bell').subarray(0,4).toString(),'RIFF');
});

test('生成新合成保留旁支工程、图层独立且音效和商品入场对齐',async()=>{
  const state=await prepare({directory:path.resolve(import.meta.dirname,'../../starter')});
  const {manifest,values,scene:{id}}=state.job;
  const shots=storyboard(plan,settings,files);
  const next=createDocument({manifest,values},id,{settings,shots,parts:shots.map(()=>({sound:{name:'入场',path:'tone.wav',kind:'audio'}})),files,prefix:'test'});
  const scene=next.manifest.compositions[0];
  assert.equal(scene.width,360);
  const graph=layerGraph(scene,next.values);
  for(let k=1;k<=3;k++) {
    const focus=graph.nodes.get('test:s'+k+':product'),cue=graph.nodes.get('test:s'+k+':sound');
    assert.equal(cue.anchorId,focus.id);
    assert.equal(cue.cutIn,focus.cutIn);
    assert.equal(focus.keys[0].f,focus.from);
  }
  assert.equal(manifest.compositions[0].width,640);
});

test('制作记录跨请求续做，修改工程后拒绝套用过期方案',async t=>{
  const directory=mkdtempSync(path.join(tmpdir(),'VidBricks AI '));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
  const state=await prepare({directory});
  const {manifest,values,scene:{id}}=state.job,doc={manifest,values};
  const context={directory,state,signal:new AbortController().signal,invoke:async()=>JSON.stringify({shots:plan})};
  const {progress}=await assistant(context,{action:'plan',id,doc,settings,prompt:'竖屏',files:[files[0].path]});
  assert.equal(progress.done,0);
  const read=await assistant(context,{action:'resumeCreation',id,doc});
  assert.deepEqual(read.progress,progress);
  const edited={...doc,values:{...values,positions:{'scene:title':[2,4]}}};
  await assert.rejects(assistant(context,{action:'createShot',id,doc:edited,run:progress.run,done:0}),/已变化/);
});

test('分镜可混用按类型和按对象分组，音效仍绑定主体，未指定的镜头默认按对象分组',async()=>{
  const state=await prepare({directory:path.resolve(import.meta.dirname,'../../starter')});
  const {manifest,values,scene:{id}}=state.job;
  const shots=storyboard(plan.map((s,i)=>({...s,groupBy:['type','object',undefined][i]})),settings,files);
  const next=createDocument({manifest,values},id,{settings,shots,parts:shots.map(()=>({sound:{name:'入场',path:'tone.wav',kind:'audio'}})),files,prefix:'test'});
  const graph=layerGraph(next.manifest.compositions[0],next.values);
  const get=key=>graph.nodes.get('test:'+key);
  assert.equal(get('s1:index').parentId,get('s1:title').parentId);
  assert.notEqual(get('s1:index').parentId,get('s1:field').parentId);
  for(const key of ['product','field','sound'])assert.equal(get('s2:'+key).parentId,'test:s2:group:product');
  assert.equal(get('s2:sound').anchorId,'test:s2:product');
  assert.equal(get('s2:sound').cutIn,get('s2:product').cutIn);
  assert.equal(shots[2].groupBy,'object');
  assert.equal(get('s3:button').parentId,'test:s3:group:button');
  assert.equal(get('s3:product').parentId,get('s3:sound').parentId);
  assert.equal(get('s3:title').parentId,'test:s3');
});

test('默认按主体绑定 BGM 和音效，移时只计算一次，裁剪、隐藏、删除和复制都跟随所属对象',async()=>{
  const {manifest,values,scene:{id}}=(await prepare({directory:path.resolve(import.meta.dirname,'../../starter')})).job;
  const media=[...files,{kind:'audio',name:'主题曲',path:'bed.wav'}];
  const shots=storyboard(plan,settings,media);
  const run={settings,shots,parts:shots.map(()=>({sound:{name:'入场',path:'tone.wav',kind:'audio'}})),files:media,prefix:'ad'};
  const doc=createDocument({manifest,values},id,run);
  const scene=doc.manifest.compositions[0];
  const owner='ad:s1:product',group='ad:s1:group:product',music='ad:s1:music',cue='ad:s1:sound';
  const graph=layerGraph(scene,doc.values);
  assert.equal(graph.all.filter(n=>n.component==='Music').length,3);
  for(const key of [music,cue]){
    const row=graph.nodes.get(key);
    assert.equal(row.anchorId,owner);
    assert.equal(row.parentId,group);
    assert.equal(row.link,graph.nodes.get(owner).link);
  }
  const edit=patch=>layerGraph(scene,editLayers(scene,doc.values,patch));
  const moved=edit({[group]:{shift:4},[owner]:{shift:6}});
  for(const key of [owner,music,cue])assert.equal(moved.nodes.get(key).cutIn,10);
  assert.equal(moved.nodes.get('ad:s2:music').cutIn,90);
  const trimmed=edit({[owner]:{in:5,out:15}});
  assert.deepEqual([trimmed.nodes.get(music).cutIn,trimmed.nodes.get(music).cutOut],[5,15]);
  assert.equal(trimmed.nodes.get(cue).cutIn,5);
  const hidden=edit({[owner]:{hidden:true}}),deleted=edit({[owner]:{deleted:true}});
  for(const key of [music,cue]){
    assert(hidden.nodes.get(key).invisible);
    assert(deleted.nodes.get(key).removed);
  }
  const extended=edit({'ad:s1':{out:100}});
  assert.equal(extended.nodes.get(music).cutOut,100);
  assert.equal(edit({'ad:s1':{out:100},[music]:{out:45}}).nodes.get(music).cutOut,45);
  const copy=duplicateLayers(scene,doc.values,[group],{full:true});
  const rows=layerGraph(scene,copy.values).children.get(copy.ids[0]);
  const copiedOwner=rows.find(n=>n.source===owner);
  assert.equal(rows.filter(n=>n.audio&&n.anchorId===copiedOwner.id).length,2);
  const silent=duplicateLayers(scene,doc.values,[group]);
  assert(!layerGraph(scene,silent.values).children.get(silent.ids[0]).some(n=>n.audio));
  for(const override of [{groupBy:'type'},{music:'independent'}]){
    const independent=createDocument({manifest,values},id,{...run,shots:storyboard(plan.map(s=>({...s,...override})),settings,media)});
    const beds=independent.manifest.compositions[0].objects.filter(n=>n.component==='Music');
    assert.equal(beds.length,1);
    assert.equal(beds[0].anchor,undefined);
  }
});

test('自动选材在规划时读取最新项目素材，配乐、分镜音效和画面可续做',async t=>{
  const directory=mkdtempSync(path.join(tmpdir(),'VidBricks Auto '));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
  const state=await prepare({directory});
  const {manifest,values,scene:{id}}=state.job,doc={manifest,values};
  const {importMedia}=await import('../media-library.mjs');
  const {Readable}=await import('node:stream');
  const put=(name,data)=>importMedia(directory,manifest,name,Readable.from(data));
  const game=await put('游戏.svg','<svg/>');
  const bgm=await put('背景.wav',chime('rise'));
  const fx=await put('点击.wav',chime('pop'));
  const context={directory,state,signal:new AbortController().signal,invoke:async({prompt,images})=>{
    assert.doesNotMatch(prompt,/video_edit_layers|video_guide|references\/workflow/);
    assert.match(prompt,/独立图层/);
    assert.match(prompt,/匹配原件/);
    const {visuals,audio}=JSON.parse(prompt.split('\n').at(-1));
    assert.equal(images,undefined);
    assert(!visuals.some(row=>row.path));
    assert.equal(audio.length,2);
    assert.equal(audio.find(row=>row.name===bgm.name).seconds,30);
    const media=visuals.findIndex(row=>row.name===game.name);
    assert(media>=0);
    return JSON.stringify({track:audio.findIndex(row=>row.name===bgm.name),
      shots:plan.map(s=>({...s,media,cue:audio.findIndex(row=>row.name===fx.name)}))});
  }};
  const {progress}=await assistant(context,{action:'plan',autoMedia:true,library:[{path:bgm.path,duration:30}],
    id,doc,settings,prompt:'从项目里选画面和音乐'});
  assert.deepEqual(progress.files.filter(f=>f.kind==='audio'),[bgm]);
  assert.equal(progress.files[progress.shots[0].media].path,game.path);
  assert.equal(progress.effects[progress.shots[0].cue].path,fx.path);
  assert.deepEqual((await assistant(context,{action:'resumeCreation',id,doc})).progress,progress);
});
