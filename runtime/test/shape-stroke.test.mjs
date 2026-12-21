import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PNG} from 'pngjs';
import {saveJson} from '../../src/files.mjs';
import {liveProduction} from '../../src/live-production.mjs';
import {checkWorkspace} from '../agent-review.mjs';
import {observeProject} from '../observations.mjs';
import {schema} from '../src/schema.mjs';
import {validateProject} from '../src/contract.mjs';
import {editProject} from '../src/edit.mjs';
import {fixture} from './creation-case.mjs';
import {loadArt} from './build.mjs';

const fill='#165389',stroke='#FFFFFF';
const rectangle={id:'box',kind:'rectangle',size:[100,80],pivot:[140,160],
  props:{radius:0,tint:fill,stroke,strokeWidth:4}};
const ellipse={id:'oval',kind:'ellipse',size:[140,80],pivot:[420,160],
  props:{tint:fill,stroke,strokeWidth:4}};
const program={objects:[
  {id:'back',kind:'rectangle',size:[640,360],props:{radius:0,tint:'#222233'}},
  rectangle,ellipse,
  {id:'tiny',kind:'rectangle',size:[8,8],pivot:[240,160],props:{radius:0,tint:fill,stroke,strokeWidth:20}}
],checks:[{id:'box',op:'props',frame:0,value:{stroke:'#EF3377',strokeWidth:10}}]};

function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-shape-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const {doc,id,settings,media}=fixture(root,false);
  const scene=doc.manifest.compositions[0];
  scene.timing.events=[];scene.objects=[];
  saveJson(path.join(root,'vidbricks-project.json'),doc.manifest);
  saveJson(path.join(root,'.studio.json'),{id,settings,files:media,brief:'两种图形',author:true});
  saveJson(path.join(root,'scene.json'),program);
  return {root,doc,id,settings,scene,signal:AbortSignal.timeout(90000)};
}

test('Shape v1 的渲染注册与宿主契约一致，旧工程无描边，新描边可独立精修并校验类型',async t=>{
  const {doc,id,scene}=setup(t);
  doc.manifest.componentVersions.Shape=1;
  const box={id:'box',name:'矩形',component:'Shape',size:rectangle.size,pivot:rectangle.pivot,props:rectangle.props};
  scene.objects=[box,{...box,id:'old',name:'旧图形',props:{tint:fill,radius:0}}];
  const registry=schema(doc.manifest);
  const {default:renderers}=await loadArt();
  assert.deepEqual(renderers.get('Shape').props,registry.get('Shape').props);
  const bind=values=>validateProject(registry,doc.manifest,values).get(id);
  const old=bind(doc.values);
  assert.deepEqual(old.describe('old').controls.map(c=>c.key),['tint','radius']);
  assert.equal(old.frame(0).visuals.find(v=>v.row.id==='old').input.props.strokeWidth,0);
  const controls=old.describe('box').controls;
  assert.equal(controls.find(c=>c.key==='stroke').control,'color');
  assert.equal(controls.find(c=>c.key==='strokeWidth').control,'number');
  const edit=props=>editProject(registry,doc.manifest,doc.values,id,0,[{id:'box',op:'layer',value:{props}}]).values;
  const changed=bind(edit({stroke:'#ef3377',strokeWidth:2.5})).graph.nodes;
  assert.equal(changed.get('box').props.stroke,'#ef3377');
  assert.equal(changed.get('box').props.strokeWidth,2.5);
  assert.deepEqual(changed.get('old').props,{tint:fill,radius:0});
  for(const invalid of [{stroke:'red'},{strokeWidth:-1},{strokeWidth:4097},{strokeWidth:'4px'}])
    assert.throws(()=>edit(invalid),/属性类型|属性超出范围/);
  scene.objects[0].props={...box.props,strokeTypo:'bad'};
  assert.throws(()=>bind(doc.values),/strokeTypo.*未声明属性/);
});

test('Studio 与外置窗口按实帧验证矩形和椭圆内描边，超宽不外溢，宽度为零与旧图形像素一致',async t=>{
  const {root,doc,id,signal,settings}=setup(t);
  const state={},snap={...doc,composition:id,production:true,base:1,generation:1};
  const call=(method,args)=>liveProduction(root,state,snap,{method,...args},()=>assert.fail('不应用'),signal);
  await call('video_begin',{prompt:'两种图形',settings});
  await call('video_write',{path:'scene.json',content:JSON.stringify(program)});
  const pixels=reply=>PNG.sync.read(Buffer.from(reply.content.find(c=>c.type==='image').data,'base64'));
  const studio=async()=>pixels(await observeProject(root,'video_frames',{frames:[0]},signal,{studio:true}));
  const rendered=await studio(),external=pixels(await call('video_frames',{frames:[0]}));
  assert.equal(rendered.width,640);
  assert.deepEqual(rendered.data,external.data);
  const color=(x,y)=>{
    const offset=(y*rendered.width+x)*4;
    return '#'+rendered.data.subarray(offset,offset+3).toString('hex').toUpperCase();
  };
  assert.equal(color(89,160),'#222233');
  assert.equal(color(90,160),stroke);
  assert.equal(color(93,160),stroke);
  assert.equal(color(94,160),fill);
  assert.equal(color(351,121),'#222233');
  assert.equal(color(420,122),stroke);
  assert.equal(color(420,125),fill);
  assert.equal(color(352,160),stroke);
  assert.equal(color(355,160),fill);
  assert.equal(color(240,160),stroke);
  assert.equal(color(245,160),'#222233');
  const report=(await checkWorkspace(root,signal)).details;
  assert.deepEqual(report.verified.filter(r=>r.id==='box'&&r.status==='verified').map(r=>r.key).sort(),
    ['stroke','strokeWidth']);
  const compare=async props=>{
    saveJson(path.join(root,'scene.json'),{objects:[program.objects[0],{...rectangle,props}]});
    return (await studio()).data;
  };
  assert.deepEqual(await compare({tint:fill,radius:0,stroke,strokeWidth:0}),await compare({tint:fill,radius:0}));
});
