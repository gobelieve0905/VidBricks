import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,settings} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {review} from '../agent-review.mjs';
import {motionTools} from '../src/motion-tools.mjs';

const relay={name:'光标接力',objects:[
  {id:'runner',kind:'text',text:'◆',pivot:[70,150],motion:{x:'lerp(0,480,t)',steps:89}},
  {id:'gate-{i}',kind:'text',text:'◎',repeat:6,size:[64,64],pivot:['gridX(i,6,120,80)','gridY(i,6,150,30)'],
    motion:{steps:89,scale:'100+80*touches(objectX("runner",round(t*89)),150,12,gridX(i,6,120,80),150,18)'}}
]};
const ad={name:'香氛新品',objects:[
  {id:'bottle',kind:'rectangle',pivot:[220,176],size:[100,170],props:{tint:'#71ccab',radius:22},motion:{y:'lerp(36,0,t)'}},
  {id:'name',kind:'text',text:'MIST',pivot:['objectX("bottle",89)+180',135],motion:{opacity:'lerp(0,100,t)'}},
  {id:'drop-{i}',kind:'text',text:'•',repeat:8,size:[22,22],pivot:['gridX(i,4,360,48)','gridY(i,4,210,60)'],
    motion:{y:'-t*seeded(173,i)*35',scale:'distance(0,0,60,80)'}}
]};
for(const program of [relay,ad])test(program.name+' 通过通用公式独立编译和离线渲染',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-formula-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const data=fixture(directory,false),config={id:data.id,files:[],settings,brief:'动画'};
  const {scene}=compileScene(program,config);
  assert.deepEqual(compileScene(program,config).scene,scene);
  if(program===relay)for(const gate of scene.objects.slice(1))assert.deepEqual(new Set(gate.keys.map(k=>k.scale)),new Set([100,180]));
  else assert.equal(scene.objects[1].pivot[0],400);
  assert((await review(directory,config,program)).report.changed);
});
test('拒绝无效数学参数、前向和越界查询',()=>{
  for(const x of ['gridX(0,0,0,0)','objectX("other",0)','objectX("runner",90)','touches(1,1,-1,2,2,1)','seeded(1,0.5)','distance(0,0)']){
    const p=structuredClone(relay);
    p.objects[1].motion={x};
    assert.throws(()=>compileScene(p,{id:'A',files:[],settings,brief:''}),/布局|查询|碰撞|种子|有限/);
  }
  assert.notEqual(motionTools.seeded(5,3),motionTools.seeded(5,4));
});
