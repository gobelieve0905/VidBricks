import test from 'node:test';
import assert from 'node:assert/strict';
import {editScope} from '../src/editor/edit-scope.mjs';

test('T4.1 图层、组件、成片与装饰的范围提示不修改合层或锁定选择',()=>{
  for(const [row,count,pattern] of [
    [{component:'Title'},1,/当前图层/],[{component:'Tile'},3,/同组件 3/],
    [{component:'Video'},1,/没有独立/],[{group:true},1,/整组/],
    [{effects:[{type:'burst'}],keepMerged:true},1,/保持合层/]
  ]){
    const original=structuredClone(row);
    assert.match(editScope(row,count,1),pattern);
    assert.deepEqual(row,original);
    assert.match(editScope(row,count,2),/多选/);
  }
});

import {templates,checkEffect,sampleEffects} from '../src/effects.mjs';
import {parameter,setDetail,detailValue} from '../src/effect-detail.mjs';
for(const type of ['glow','steam'])test('T4.2 '+type+' 保留原曲线与其他实例，精修仅在指定区间生效，可重置',()=>{
  const f=templates.find(n=>n.type===type);
  const original=structuredClone(f);
  const sample=(fx,t)=>sampleEffects([fx],t,160,90);
  assert.equal(parameter(f).unit,'%');
  const same=checkEffect(setDetail(f,100));
  for(const t of [0,.1,.5,.8,1,1.2])assert.deepEqual(sample(same,t),sample(f,t));
  const keyed=checkEffect(setDetail(setDetail(f,50,.2),150,.8));
  assert.equal(detailValue(keyed,.5),100);
  for(const t of [0,.199,.801,1])assert.deepEqual(sample(keyed,t),sample(f,t));
  for(const t of [.2,.4,.8])assert.notDeepEqual(sample(keyed,t),sample(f,t));
  assert.throws(()=>setDetail(f,301),/范围/);
  assert.throws(()=>setDetail(keyed,5),/关键帧/);
  assert.deepEqual(setDetail(keyed,null),original);
  assert.deepEqual(f,original);
});

import {stars,separate} from '../src/decoration.mjs';
import {fixture,example} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {replaceScene} from '../src/story.mjs';
import {scopeFor} from '../src/guard.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const burst={...templates[3],count:500};
test('T4.3 五百个确定性成员中拆出一个，维持次序和原效果，身份不确定只预览',()=>{
  const ids=stars(burst).map(s=>s.key);
  assert.equal(new Set(ids).size,500);
  const key=ids[213];
  const {next,member}=separate(burst,key,{});
  assert.equal(member.source,key);
  checkEffect(next);
  const sample=f=>sampleEffects([templates[1],f],.35,180,100);
  assert.deepEqual(sample(next),sample(burst));
  member.x=40;
  const result=sample(next),original=sample(burst);
  assert.equal(result.overlays.length,500);
  assert.deepEqual(result.overlays.flatMap((v,i)=>v.transform===original.overlays[i].transform?[]:[i]),[213]);
  assert.equal(result.filter,original.filter);
  assert.ok(separate({...burst,order:'depth'},key,{}).previewOnly);
  assert.ok(separate(burst,'unknown',{}).previewOnly);
  assert.throws(()=>checkEffect({...next,seed:48}),/身份/);
  assert.throws(()=>separate(burst,key,{keepMerged:true}),/合层/);
});
test('T4.3 一百个可操作主体从初稿即可逐个选择',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-detail-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root,false);
  const scene=compileScene(example(false,100),{...body,files:body.media,brief:''}).scene;
  const doc=replaceScene(body.doc,body.id,scene);
  for(let i=1;i<=100;i++){
    const ids=['gel-'+i];
    assert.deepEqual(scopeFor(scene,doc.values,{kind:'selection',ids}).ids,ids);
  }
});

import {refineStar} from '../src/decoration.mjs';
import {prepare,still} from '../host.mjs';
import {patchStack} from '../src/effects.mjs';
import {inCopy} from '../trial.mjs';

test('T4.4 原画面、边界相邻帧、单成员偏移、父级效果和烘焙轨道、事件与音效',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-detail-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const body=fixture(root,false);
  const scene=compileScene(example(false),{...body,files:body.media,brief:''}).scene;
  const row=scene.objects.find(n=>n.id==='gel-23');
  const parent=scene.objects.find(n=>n.id===row.parentId);
  parent.effects=[templates[1]];
  scene.trackState={version:1,masks:{[row.id]:[{fields:['x'],lo:5,hi:20}]}};
  const doc=replaceScene(body.doc,body.id,scene);
  const fx={...burst,duration:2,shared:{strength:crypto.randomUUID()}};
  const key=stars(fx)[230].key;
  const offset={from:10/30,to:13/30,x:75,y:-20};
  const unchanged=refineStar(fx,key,row,null,[parent]);
  const changed=refineStar(unchanged,key,row,offset,[parent]);
  assert.deepEqual(changed.shared,fx.shared);
  assert.throws(()=>refineStar(fx,key,row,offset,[{locked:true}]),/保护/);
  assert.throws(()=>refineStar(fx,key,row,offset,[{protect:['structure']}]),/保护/);
  assert.throws(()=>refineStar({...fx,shared:{seed:'abc'}},key,row,offset),/不稳定/);
  const frames=[0,9,10,12,13,59,60,89];
  const render=effect=>{
    const draft=patchStack(doc,scene.id,[row.id],()=>[effect]);
    assert.deepEqual(draft.manifest,doc.manifest);
    return inCopy(root,draft,async directory=>{
      const snapshot=await prepare({directory});
      const images=[];
      for(const f of frames)images.push(await still(snapshot,f));
      return images;
    });
  };
  const original=await render(fx),equal=await render(unchanged),after=await render(changed);
  assert.deepEqual(frames.filter((_,i)=>!original[i].equals(equal[i])),[]);
  assert.deepEqual(frames.filter((_,i)=>!original[i].equals(after[i])),[10,12]);
});
