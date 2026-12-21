// Host-only regression tests. No external project, Pi binary or provider needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {localWorkspace} from '../../test/legacy/runtime/creation-workspace.mjs';
import {creationPrompt} from '../creation-context.mjs';
import {knowledge} from '../creation-knowledge.mjs';
import {queryContext,queryLimits} from '../../src/creation-query.mjs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import {fixture} from './creation-case.mjs';
import {compileScene} from '../agent-scene.mjs';
import {review} from '../agent-review.mjs';
import {layerGraph,layerFrame} from '../../src/layers.mjs';
import {proposal} from '../src/guard.mjs';
import {replaceScene} from '../src/story.mjs';
import {schema} from '../src/schema.mjs';

function project(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-capabilities-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc,id,settings}=fixture(directory,false);
  return {directory,doc,config:{settings,id,brief:'',files:[]}};
}
const bg={id:'night',kind:'rectangle',pivot:[320,180],size:[640,360],props:{tint:'#193649',radius:0}};
const star={id:'star',kind:'ellipse',size:[48,48],pivot:[320,180],props:{tint:'#f9b232'}};

test('嵌套组、重复组件和运动组的布局尺寸不产生遮挡，保留整组和子层独立编辑',async t=>{
  const {directory,doc,config}=project(t);
  const program={parts:{Beacon:[{...star,offset:[0,0]}]},objects:[bg,
    {id:'track',kind:'group',size:['w','h'],pivot:[320,180],motion:{x:'60*t',scale:'100-25*t'}},
    {id:'unit-{i}',part:'Beacon',repeat:2,size:[110,110],parentId:'track',pivot:['220+i*200',180]},
    {id:'halo',kind:'group',size:[400,260],pivot:[320,180],parentId:'track'},
    {...star,id:'dot',parentId:'halo',size:[16,16]}]};
  const original=structuredClone(program),reference=structuredClone(program);
  for(const row of reference.objects)if(row.kind==='group'||row.part)delete row.size;
  const {scene,image}=await review(directory,config,program);
  const clean=await review(directory,config,reference);
  assert.deepEqual(program,original);
  assert.deepEqual(scene.objects,clean.scene.objects);
  assert.equal(image,clean.image);
  const next=replaceScene(doc,config.id,scene);
  const frame=layerFrame(layerGraph(scene,next.values),next.values,89);
  assert.deepEqual(frame.nodes.get('dot').tr.pivot,[380,180]);
  for(const id of ['track','halo','dot','unit-0','unit-0:star']){
    const r=proposal(schema(next.manifest),next,config.id,0,{kind:'all'},[{id,op:'move',value:[4,0]}]);
    assert(r.next);
    assert(r.affected.includes(id));
  }
});

test('旧工程显式 Group 和指定底色的组仍可绘制，尺寸仍需校验',async t=>{
  const {directory,config}=project(t);
  const group={id:'panel',pivot:[320,180],size:[260,135]};
  const run=row=>review(directory,config,{objects:[bg,row,{...star,parentId:'panel'}]});
  const legacy=await run({...group,component:'Group',group:true});
  const painted=await run({...group,kind:'group',props:{tint:'#713e46'}});
  const pure=await run({...group,kind:'group'});
  assert.equal(legacy.image,painted.image);
  assert.notEqual(legacy.image,pure.image);
  assert.deepEqual(legacy.scene.objects[1].size,group.size);
  assert.throws(()=>compileScene({objects:[bg,{...group,kind:'group',size:[-10,100]}]},config),/size/);
});

test('主体可在开场后退场、结尾入场或只出现一帧，空挂和始终离屏仍拒绝',async t=>{
  const {directory,config}=project(t);
  const testScene={objects:[bg,
    {id:'exit',kind:'group',keys:[{f:0},{f:12,x:-600}]},
    {...star,parentId:'exit'},
    {...star,id:'arrival',keys:[{f:0,x:600,ease:'hold'},{f:89}]},
    {...star,id:'flash',keys:[{f:0,opacity:0,ease:'hold'},{f:7},{f:8,opacity:0}]},
    {id:'childOnly',kind:'group'},
    {...star,id:'pin',parentId:'childOnly',from:13,to:14}
  ],editableSets:[{count:4,ids:['exit','arrival','flash','childOnly']}]};
  const checked=await review(directory,config,testScene);
  assert.equal(checked.report.subjects,4);
  const broken=structuredClone(testScene);
  broken.objects[2].pivot=[-400,180];
  await assert.rejects(review(directory,config,broken),/exit.*无可见像素/);
  broken.objects.pop();
  assert.throws(()=>compileScene(broken,config),/不可见/);
});

test('主体可暂时或始终铺满画面，均以实际位移验收',async t=>{
  const {directory,config}=project(t);
  const panel={...bg,id:'card',size:[240,150],keys:[{f:0},{f:45,scale:350},{f:89}]};
  const program={objects:[bg,panel,star],editableSets:[{count:2,ids:['card','star']}]};
  const result=await review(directory,config,program);
  assert.equal(result.report.subjects,2);
  program.objects[1]={...bg,id:'card'};
  assert.equal((await review(directory,config,program)).report.subjects,2);
});

test('创作与纠错都可取得绘制协议，单目标修改不扩展到整片',()=>{
  const options={brief:'用 SVG 和 Canvas 表现星轨',intent:{user:{prohibited:[]}},files:[]};
  for(const correction of [undefined,'修复轨道']){
    const prompt=creationPrompt(options,{},[],[],null,null,correction);
    assert(prompt.includes(knowledge.drawing.text));
    assert.match(prompt,/组的 size 仅作布局/);
    const local=creationPrompt({...options,local:{}},{},[],[],{objects:[star]},star,correction);
    assert(!local.includes(knowledge.drawing.text));
    assert(!local.includes('完整文件'));
  }
});

test('多对象和联动纠错仅推迟可查询的原轨道，完整保留不可推迟的内容',()=>{
  const states=Array.from({length:3600},(_,f)=>({f,position:[f,175]}));
  const row={...star,states},trackIndex=new Map([[row.id,row]]);
  const options={id:'Scene',brief:'只改本次事件',files:[],local:{},trackIndex,intent:{user:{prohibited:[]}}};
  const build=(prior,extra={})=>creationPrompt({...options,...extra},prior,[],[],null,null,'修正位置');
  const objects=[row,bg];
  for(const prior of [{objects},{operation:{objects}}]){
    const prompt=build(prior);
    assert.match(prompt,/"field":"states","count":3600/);
    assert.match(prompt,/night/);
    assert.doesNotMatch(prompt,/完整文件|单标题和单图/);
  }
  assert.match(build({objects:structuredClone(objects)}),/3599/);
  assert(build({objects},{brief:'长'.repeat(queryLimits.prompt)}).includes('长'.repeat(queryLimits.prompt)));
});

test('超长轨道按授权索引补读，原指令、原始键和范围保留，中文源码可无损翻页',async t=>{
  const {directory,doc,config}=project(t);
  config.settings={...config.settings,seconds:100};
  const target={...star,keys:Array.from({length:3000},(_,f)=>({f,x:f%50,y:0,opacity:100,scale:100,ease:'linear'}))};
  const program={objects:[bg,target]};
  const {scene}=compileScene(program,config);
  const {manifest,values}=replaceScene(doc,config.id,scene);
  const local=localWorkspace({...config,target,prior:{},previous:{program},scope:{portable:[]},
    manifest,values,request:{},change:{fields:['keys'],window:{from:2850,to:2860}}});
  const options={...config,brief:'只改星星末尾轨迹',local:local.facts,intent:{user:{prohibited:['禁止换色']}}};
  assert.match(creationPrompt(options,{},[],[],program,target),/2999/);
  const prompt=creationPrompt({...options,trackIndex:local.trackIndex},{},[],[],program,target);
  assert.match(prompt,/只改星星末尾轨迹.*禁止换色.*2850.*2860/);
  assert.match(prompt,/"deferred":\[{"id":"star","field":"keys","count":3000,"first":0,"last":2999}/);
  assert.doesNotMatch(prompt,/night/);
  assert(Buffer.byteLength(prompt)<queryLimits.prompt);
  assert.equal(target.keys.length,3000);
  await local.run(async({cwd})=>{
    const query=id=>queryContext(cwd,{id,fields:['keys'],from:2850,to:2860});
    assert.deepEqual(query('star').keys,target.keys.slice(2850,2860));
    assert.throws(()=>query('night'),/范围/);
    const source=' '.repeat(Math.floor((queryLimits.single-128)/3)-1)+'🌙'+'// "月色"🌙\n'.repeat(2200);
    fs.mkdirSync(path.join(cwd,'drawings'),{recursive:true});
    fs.writeFileSync(path.join(cwd,'drawings/star.tsx'),source);
    const module=new URL('../../test/legacy/studio-generation-tools.mjs',import.meta.url).href;
    const text=execFileSync(process.execPath,['--input-type=module','-e',`
      import register from ${JSON.stringify(module)};
      const tools=new Map();
      register({registerTool:t=>tools.set(t.name,t)});
      for(let page=1;page<25;page++){
        const tool=tools.get(page%2?'read':'video_read');
        const {content}=await tool.execute('offline',{path:'drawings/star.tsx',page});
        const [header,...lines]=content[0].text.split('\\n');
        process.stdout.write(lines.join('\\n'));
        if(header==='Page '+page+' / '+page)break;
      }
    `],{cwd,encoding:'utf8'});
    assert.equal(text,source);
  },{cwd:directory,signal:new AbortController().signal});
});
