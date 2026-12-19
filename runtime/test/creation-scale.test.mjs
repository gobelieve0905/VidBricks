import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openProject,saveProject} from '../src/project.mjs';
import {readWorkspace} from '../../src/project-workspace.mjs';
import {fixture,settings} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {review,checkWorkspace} from '../agent-review.mjs';
import {appendTool} from '../../src/scene-append.mjs';
import {layerFrame,layerGraph,editLayers} from '../../src/layers.mjs';
import {briefSettings} from '../src/brief.mjs';
import {schema} from '../src/schema.mjs';
import {proposal} from '../src/guard.mjs';
import {replaceScene} from '../src/story.mjs';
import {supplementFrames} from '../creation-evidence.mjs';

const bg={id:'sky',kind:'rectangle',size:[640,360],props:{tint:'#102641',radius:0}};
const bar={...bg,id:'bar',size:[56,12],props:{tint:'#ffd353',radius:0}};
const config={settings,id:'LayeredScene',files:[],brief:''};
const frame=(scene,f,v={})=>layerFrame(layerGraph(scene,v),v,f).nodes;
function project(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-scale-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir,...fixture(dir,false)};
}
test('移动轴心、父组缩放和双层反向旋转逐帧合成，拖动子层按画面坐标换算',async t=>{
  const {dir,doc}=project(t);
  const program={objects:[bg,
    {id:'wheel',kind:'group',pivot:[200,160],motion:{rotate:'180*t',scale:150,x:'60*t',steps:60},to:61},
    {id:'joint',parentId:'wheel',kind:'group',pivot:[260,160],motion:{rotate:'-90*t',steps:60},to:61},
    {...bar,parentId:'joint',pivot:[300,160],to:61}]};
  const {scene}=await review(dir,config,program);
  for(let f=0;f<=60;f++){
    const a=Math.PI*f/60;
    const [x,y]=frame(scene,f).get('bar').tr.pivot;
    assert(Math.abs(x-(200+f+90*Math.cos(a)+60*Math.cos(a/2)))<.001);
    assert(Math.abs(y-(160+90*Math.sin(a)+60*Math.sin(a/2)))<.001);
  }
  const loaded=JSON.parse(JSON.stringify(replaceScene(doc,scene.id,scene)));
  const moved=proposal(schema(loaded.manifest),loaded,scene.id,60,{kind:'all'},[{id:'bar',op:'move',value:[15,0]}]);
  assert.deepEqual(moved.affected,['bar']);
  const p=frame(scene,60,moved.next.values).get('bar').tr.pivot;
  assert(Math.abs(p[0]-185)<.001&&Math.abs(p[1]-220)<.001);
  const reset=editLayers(scene,{}, {wheel:{effects:[]},joint:{effects:[]}});
  assert.deepEqual(frame(scene,60,reset).get('bar').tr.pivot,[410,160]);
});

test('大工程可保存超过两千个独立层，保留每条原始运动轨道',t=>{
  const large={...bar,id:'dot-{i}',repeat:2100,pivot:['i%60*10','floor(i/60)*10'],size:[6,6],motion:{x:'3*t',steps:47}};
  const {scene}=compileScene({objects:[bg,large]},config);
  const {dir,doc}=project(t),registry=schema(doc.manifest);
  const before=openProject(dir,registry);
  const next=replaceScene(doc,scene.id,scene);
  saveProject(dir,registry,{...next,expected:before.manifest,revision:before.revision});
  const reopened=openProject(dir,registry);
  const saved=reopened.manifest.compositions.find(s=>s.id===scene.id);
  assert(Buffer.byteLength(readWorkspace(dir,'vidbricks-project.json'))>4_000_000);
  const edited=editLayers(saved,reopened.values,{'dot-2099':{hidden:true}});
  saveProject(dir,registry,{values:edited,revision:reopened.revision});
  const latest=openProject(dir,registry);
  assert(latest.scenes.get(scene.id).graph.nodes.get('dot-2099').invisible);
  assert(!latest.scenes.get(scene.id).graph.nodes.get('dot-2098').invisible);
  assert.equal(saved.objects.length,2101);
  assert.equal(saved.objects.reduce((s,n)=>s+(n.keys?.length??0),0),100800);
  const rows=frame(saved,89);
  assert.equal(rows.get('dot-2099').tr.pivot[0],593);
  assert.throws(()=>compileScene({objects:[{...large,repeat:1000000}]},config),/repeat/);
});

test('长片设定和高帧率采样覆盖十分钟以后，保持资源保护',()=>{
  const spec=briefSettings('时长 12 分钟，60fps，72个镜头',settings);
  assert.equal(spec.seconds,720);
  const {scene}=compileScene({objects:[bg,{...bar,motion:{rotate:'time*60',steps:43199}}]}, {...config,settings:spec});
  assert.equal(scene.objects[1].effects[0].keys.at(-1).rotate,43199);
  assert.throws(()=>briefSettings('时长 9000 分钟',settings));
});

test('分镜原子追加保留跨镜图层、局部帧和既有成果，拒绝重叠与越界',async t=>{
  const {dir}=project(t),file=path.join(dir,'scene.json');
  const tool=()=>appendTool(dir,{execute(_,args){fs.writeFileSync(file,args.content);}});
  const add=(from,to,id)=>tool().execute('offline',{shot:{from,to,name:id},objects:[{...bar,id,keys:[{f:0},{f:29,x:20}]}]});
  await tool().execute('offline',{objects:[bg]});
  await add(0,30,'one');
  const saved=fs.readFileSync(file,'utf8');
  await assert.rejects(add(20,50,'overlap'));
  await assert.rejects(add(30,49,'short'));
  assert.equal(fs.readFileSync(file,'utf8'),saved);
  await add(30,60,'two');
  fs.writeFileSync(path.join(dir,'.studio.json'),JSON.stringify(config));
  const partial=fs.readFileSync(file,'utf8');
  await assert.rejects(add(60,91,'past-end'));
  const preview=await checkWorkspace(dir,new AbortController().signal,2);
  assert.deepEqual(preview.details.frames,[29,30,44,59]);
  assert.equal(preview.details.final,false);
  assert.equal(fs.readFileSync(file,'utf8'),partial);
  assert(!fs.existsSync(path.join(dir,'.inspected.json')));
  await assert.rejects(checkWorkspace(dir,new AbortController().signal),/shots/);
  await add(60,90,'three');
  const final=await checkWorkspace(dir,new AbortController().signal);
  assert.equal(final.details.validation.shotCoverage.sampled,3);
  assert(fs.existsSync(path.join(dir,'.inspected.json')));
  const {scene}=compileScene(JSON.parse(fs.readFileSync(file)),config);
  assert.equal(scene.shots.length,3);
  assert.deepEqual(scene.objects[3].keys.map(k=>k.f),[60,89]);
  for(const f of [0,29,30,59,60,89]){
    const rows=frame(scene,f);
    assert.deepEqual([...rows.values()].filter(n=>n.visible).map(n=>n.id),['sky',['one','two','three'][Math.floor(f/30)]]);
  }
});

test('整片抽检覆盖六十个分镜，超长片按时间分布，并捕捉孤立旋转峰值',async t=>{
  const {dir}=project(t);
  const shots=Array.from({length:60},(_,i)=>({name:'s'+i,from:i*60,to:(i+1)*60}));
  const {report}=await review(dir,{...config,settings:{...settings,seconds:120,count:60},brief:'旋转动画'},
    {shots,objects:[bg,{...bar,motion:{rotate:'f===427?90:0',steps:3599}}]});
  assert.equal(report.validation.shotCoverage.sampled,60);
  assert(report.frames.includes(427));
  const many=Array.from({length:1000},(_,i)=>({from:i*30,to:(i+1)*30}));
  const probes=new Set([0,29999]);
  supplementFrames({objects:[],shots:many,timing:{duration:30000}},probes);
  assert(probes.size<=110);
  for(let i=0;i<50;i++)assert([...probes].some(f=>Math.floor(f/600)===i));
});

test('长片仅核算实际关联的轨道，轴心不动的旋转仍检查子层保护',async()=>{
  const {trackImpact}=await import('../src/track-impact.mjs');
  const objects=[{id:'root',kind:'group',pivot:[320,180]},
    {...bar,parentId:'root',pivot:[320,180]},
    {...bar,id:'other{i}',repeat:180,from:2980,to:3000}];
  const spec={...config,settings:{...settings,seconds:100}};
  const a=compileScene({objects},spec).scene;
  const b=compileScene({objects:[{...objects[0],motion:{rotate:'90*t'}},...objects.slice(1)]},spec).scene;
  const result=trackImpact(a,b,{},{},['root']);
  assert.deepEqual(result.affected,['root','bar']);
  assert.deepEqual(result.entries[0].fields,['animation']);
  const locked=editLayers(a,{}, {bar:{locked:true}});
  assert.throws(()=>trackImpact(a,b,locked,locked,['root']),/bar.*锁定/);
});
