// Deterministic application fixtures. No Pi or model connection.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,settings} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {review} from '../agent-review.mjs';
import {sampleEffects} from '../src/effects.mjs';
import {briefSettings} from '../src/brief.mjs';
import {layerGraph,layerFrame,sampleLayer,editLayers} from '../../src/layers.mjs';
import {relatedIssues} from '../creation-diagnostics.mjs';
import {planRepair,repairProgram} from '../../test/legacy/runtime/creation-repair.mjs';
import {checkedSteps} from '../../test/legacy/runtime/repair-sampling.mjs';
import {supplementFrames} from '../creation-evidence.mjs';
import {formula} from '../creation-formula.mjs';

const bg={id:'sky',kind:'rectangle',size:[640,360],props:{tint:'#122548',radius:0}};
const dot={kind:'ellipse',id:'orb',pivot:[320,180],size:[52,52],props:{tint:'#ffa830'}};
const config={settings,id:'LayeredScene',files:[],brief:''};
const compile=(program,s=settings)=>compileScene(program,{...config,settings:s}).scene;
function project(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-advanced-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fixture(dir,false);
  return dir;
}

test('局部秒数、全局帧与三次曲线在非零入点和变速段保持准确',()=>{
  const motion={steps:60,x:'bezier(-80,160,-120,80,t)',y:'f<45 ? 30*time : 30+20*smoothstep(45,75,f)',
    opacity:'clamp(100*(f-15)/fps,0,100)'};
  const layer=compile({objects:[bg,{...dot,from:15,to:76,motion}]}).objects[1];
  for(let f=15;f<76;f++){
    const t=(f-15)/60,r=1-t,k=sampleLayer(layer,{},f,f);
    const u=Math.max(0,(f-45)/30);
    assert(Math.abs(k.x-(-80*r**3+480*r*r*t-360*r*t*t+80*t**3))<.001);
    assert(Math.abs(k.y-(f<45?f-15:30+20*u*u*(3-2*u)))<.001);
    assert(Math.abs(k.opacity-Math.min(100,100*(f-15)/30))<.001);
  }
  for(const bad of ['t<1?2:globalThis.fetch(0)','this.x','t?1:foo()','Math["cos"](0)'])
    assert.throws(()=>formula(bad));
});

test('旋转可与原有位移和效果叠加，支持独立渲染和重新编辑',async t=>{
  const item={...bg,id:'sail',size:[96,20],props:{tint:'#ffad30',radius:0},motion:{rotate:'180*t',steps:89}};
  const {scene,report}=await review(project(t),{...config,brief:'旋转动画'},{objects:[bg,item]});
  assert(report.changed);
  const row=scene.objects[1];
  const angle=Number(sampleEffects(row.effects,44/30,96,20).transform.match(/rotate\(([^d]+)deg/)[1]);
  assert(Math.abs(angle-180*44/89)<.001);
  const values=editLayers(scene,{}, {sail:{effects:[]}});
  assert.equal(layerGraph(scene,values).nodes.get('sail').effects.length,0);
  assert.equal(row.effects.length,1);
  const both={...item,keys:[{f:0},{f:89,x:60}],effects:[{id:'pulse'}]};
  const combined=compileScene({objects:[bg,both],effectDefinitions:[{id:'pulse',name:'脉冲',program:{scaleX:1.2}}]},config).scene.objects[1];
  assert.equal(combined.effects.length,2);
  assert.equal(combined.keys.at(-1).x,60);
  assert.deepEqual(relatedIssues({objects:[bg,both]},settings),[]);
  const bad={objects:[{...bg,to:91},{...item,keys:[{f:0},{f:90,x:60}]}]};
  const plan=planRepair(bad,{object:'sail',reason:'sail 关键帧应在图层时间范围内'},settings);
  const fixed=repairProgram(plan,{deltas:[{id:'sky',changes:{to:90}},{id:'sail',changes:{keys:both.keys}}]});
  assert.deepEqual(compile(fixed).objects[1].effects,row.effects);
  assert.deepEqual(fixed.objects[1].keys,both.keys);
});

test('嵌套组件与局部重复按父实例展开，可独立移动，拒绝循环或逃逸到外层',async t=>{
  const program={parts:{
    Light:[{...dot,id:'bulb-{i}',repeat:3,offset:['12*i-12',0],size:[8,8]}],
    Boat:[{id:'mast',kind:'group',offset:[0,-20]},{id:'lamp',part:'Light',parentId:'mast',offset:[12,-8]}]
  },objects:[bg,{id:'ship-{i}',part:'Boat',repeat:2,pivot:['120+360*i',180],motion:{x:'60*t'}}]};
  const original=structuredClone(program);
  const {scene}=await review(project(t),config,program);
  assert.deepEqual(program,original);
  const key='ship-0:lamp:bulb-0',other='ship-1:lamp:bulb-0';
  function frame(values){return layerFrame(layerGraph(scene,values),values,89).nodes;}
  const nodes=frame({});
  assert.deepEqual(nodes.get(key).tr.pivot,[180,152]);
  assert.equal(nodes.get('ship-1:lamp').parentId,'ship-1:mast');
  const changes={positions:{[key]:[11,-5]}};
  assert.deepEqual(frame(changes).get(key).tr.pivot,[191,147]);
  assert.deepEqual(frame(changes).get(other).tr.pivot,nodes.get(other).tr.pivot);
  for(const row of [{id:'back',part:'Boat'},{...dot,parentId:'sky'}]){
    const invalid=structuredClone(program);
    invalid.parts.Light.push(row);
    assert.throws(()=>compile(invalid),/循环|父组/);
  }
});

test('长片支持多于 48 个镜头，长周期和逐帧采样不触发局部降采样',()=>{
  const spec={...settings,seconds:120,count:60};
  const shots=Array.from({length:60},(_,i)=>({name:'shot-'+i,from:i*60,to:i*60+60}));
  const objects=[bg,{...dot,motion:{x:[25,60],steps:3599}}];
  const scene=compile({objects,shots},spec);
  assert.equal(scene.shots.length,60);
  const probes=new Set([0,3599]);
  supplementFrames(scene,probes);
  assert([...probes].some(f=>f>60&&f<900));
  assert([...probes].some(f=>f>2700&&f<3540));
  const repaired=checkedSteps({motion:{rotate:'45*sin(120*pi*t)'}},64,spec);
  assert(repaired>360&&repaired<3600);
  assert.equal(briefSettings('120秒，60个镜头',settings).count,60);
  assert.deepEqual(relatedIssues({objects},spec),[]);
  const keys=scene.objects[1].keys;
  assert.equal(keys.length,3600);
  for(const {f,x} of keys)assert(Math.abs(x-25*Math.sin(120*Math.PI*f/3599))<=.00051);
  assert.throws(()=>compile({objects,shots:shots.slice(1)},spec),/shots/);
  assert.throws(()=>compile({objects:[{...dot,id:'n{i}',repeat:34,motion:{x:'2*t',steps:3599}}]},spec),/120000/);
  const repeated={...dot,id:'n{i}',repeat:2,from:'i*fps',motion:{y:[10,60]}};
  assert.equal(compile({objects:[repeated]},spec).objects[1].keys[0].f,30);
  const fast=compile({objects:[{...repeated,to:'500'}]},spec).objects[1];
  assert.equal(fast.keys.length,470);
  for(const {f,y} of fast.keys)assert(Math.abs(y-10*Math.sin(120*Math.PI*(f-30)/469))<=.00051);
  const max={...settings,seconds:600,fps:60,count:600};
  const full=compile({objects:[{...dot,motion:{rotate:'time*60',steps:35999}}]},max);
  assert.equal(full.objects[0].effects[0].keys.at(-1).rotate,35999);
});

test('共享 Canvas 在合成中逐项验证移动和隐藏，能发现仅单独绘制时正确的组件',async t=>{
  const dir=project(t);
  fs.mkdirSync(path.join(dir,'drawings'));
  const run=async(broken,cover)=>{
    fs.writeFileSync(path.join(dir,'drawings/art.tsx'),`export default {Batch:({layers}:{layers:{row:{id:string,tr:{pivot:number[]}}}[]})=>({
      draw(canvas:HTMLCanvasElement){
        const c=canvas.getContext('2d')!;
        for(const {row} of layers){
          const [x,y]=row.tr.pivot;
          ${broken==='probe'?"if(layers.length===2&&x!==160&&x!==480)throw Error('test probe');":""}
          c.fillStyle='#ff9500';
          c.fillRect(${broken===true?"layers.length>1?(row.id==='a'?140:460):x-20":"x-20"},y-20,40,40);
        }
      }
    })}`);
    const objects=[bg,...['a','b'].map((id,i)=>({component:'Batch',id,size:[40,40],pivot:[160+i*320,180]}))];
    if(cover)objects.push({...bg,id:'screen',size:[100,100],pivot:[160,180]});
    return (await review(dir,config,{objects,components:[{name:'Batch',renderer:'canvas'}],editableSets:[{count:2,ids:['a','b']}]})).report.validation;
  };
  const good=await run(false,false);
  assert.deepEqual(good.canvasEdits.map(e=>e.id),['a','b']);
  assert(good.canvasEdits.every(e=>e.moved&&e.hidden));
  const covered=await run(false,true);
  assert.deepEqual(covered.occlusion.map(o=>o.id),['a']);
  assert(!covered.canvasEdits.some(e=>e.id==='a'&&e.hidden));
  const bad=await run(true,false);
  assert(bad.canvasEdits.every(e=>!e.moved&&e.hidden));
  assert.match(bad.warnings.join(' '),/合批.*位移/);
  const partial=await run('probe',false);
  assert.match(partial.warnings.join(' '),/抽检未完成/);
  assert.equal(partial.canvasEdits,undefined);
});

test('默认采样不吞掉单帧闪现、错相高频与旋转，手动步数优先',()=>{
  const build=extra=>compile({objects:[{...dot,...extra}]}).objects[0];
  const track=build({motion:{x:'70*sin(64*pi*t)',opacity:'f===13?100:0',rotate:'f===13?36:0'}});
  for(let f=0;f<90;f++){
    const pose=sampleLayer(track,{},f,f);
    assert(Math.abs(pose.x-70*Math.sin(64*Math.PI*f/89))<.01,'frame '+f);
    assert.equal(pose.opacity,f===13?100:0);
    assert(Math.abs((sampleEffects(track.effects,f/30,30,30).keyAngle??0)-(f===13?36:0))<.001);
  }
  assert.equal(build({steps:7,motion:{x:'80*t'}}).keys.length,8);
  assert.equal(build({motion:{steps:7,x:'80*t'}}).keys.length,8);
  assert.throws(()=>build({steps:7,motion:{steps:5,x:'80*t'}}),/冲突/);
  const reverse=build({motion:{y:[10,-15,.2]}});
  assert(Math.abs(reverse.keys[1].y-10*Math.sin(-30*Math.PI/89))<.001);
});

test('3800 个独立粒子保留线性运动和手动调整粒度，不为自动插值耗尽轨道容量',()=>{
  const row={id:'p{i}',repeat:3800,kind:'ellipse',size:[2,2],pivot:['i%76*7+5','floor(i/76)*7+3'],motion:{x:'f'}};
  const scene=compile({objects:[row]});
  assert.equal(scene.objects.length,3800);
  assert.equal(new Set(scene.objects.map(o=>o.id)).size,3800);
  for(const o of scene.objects){
    assert.equal(o.keys.length,2);
    assert(Math.abs(sampleLayer(o,{},23,23).x-23)<1e-9);
  }
  const edits=editLayers(scene,{}, {p8:{keys:scene.objects[8].keys.map(k=>({...k,x:k.x+7}))}});
  const graph=layerGraph(scene,edits);
  assert(Math.abs(sampleLayer(graph.nodes.get('p8'),edits,23,23).x-30)<1e-9);
  assert(Math.abs(sampleLayer(graph.nodes.get('p9'),edits,23,23).x-23)<1e-9);
});

test('实际手势轨道的 192 个位置键可混入旋转，角度稀疏、延迟入场和单帧均可还原',()=>{
  const keys=Array.from({length:192},(_,i)=>({f:i===191?1614:Math.floor(i*1596/190),
    x:i===0?20:i*1.2,y:497-i,scale:i===0?108:95,...(i===191?{opacity:0}:{rotate:i===0?-10:-4})}));
  const scene=compile({objects:[{...dot,id:'finger',to:1615,keys}]},{...settings,seconds:59});
  const row=scene.objects[0];
  assert.equal(keys[0].rotate,-10);
  assert.equal(row.keys.length,192);
  assert(!row.keys.some(k=>'rotate' in k));
  const angle=(o,f)=>Number(sampleEffects(o.effects,f/30,96,20).transform.match(/rotate\(([^d]+)deg/)[1]);
  assert.equal(angle(row,0),-10);
  assert.equal(angle(row,1614),-4);
  assert(Math.abs(angle(row,4)+7)<.001);
  const delayed={...dot,from:10,to:40,keys:[{f:12,rotate:20,ease:'linear'},{f:17,x:80},{f:22,rotation:80}]};
  const later=compile({objects:[delayed]}).objects[0];
  assert.equal(angle(later,0),20);
  assert(Math.abs(angle(later,7)-50)<.001);
  assert.equal(angle(later,29),80);
  const single=compile({objects:[{...dot,from:4,to:5,keys:[{f:4,rotate:45}]}]}).objects[0];
  assert.equal(angle(single,0),45);
  assert.throws(()=>compile({objects:[{...delayed,rotate:10}]}),/旋转通道/);
  assert.throws(()=>compile({objects:[{...dot,keys:[{f:45,rotate:1,rotation:2}]}]}),/第 45 帧/);
});
