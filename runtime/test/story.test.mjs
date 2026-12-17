import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,cpSync,rmSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {prepare} from '../host.mjs';
import {assistant} from '../assistant.mjs';
import {format,storyboard,createDocument} from '../src/story.mjs';
import {chime} from '../creation.mjs';
import {layerGraph} from '../../src/layers.mjs';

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
