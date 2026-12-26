// Fixed scenes. Exercise the App's real review and drawing path without a provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {PNG} from 'pngjs';
import {fixture} from './creation-case.mjs';
import {review} from '../agent-review.mjs';

function project(t,source){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'vb-composite-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const {id,settings,media}=fixture(folder,false);
  if(source){
    fs.mkdirSync(path.join(folder,'drawings'));
    fs.writeFileSync(path.join(folder,'drawings/art.tsx'),source);
  }
  return (program,brief='')=>review(folder,{id,settings,brief,files:media},program);
}
const base={id:'base',kind:'rectangle',pivot:[320,180],size:[640,360],props:{tint:'#204060',radius:0}};
const dot={id:'gem',kind:'ellipse',pivot:[160,180],size:[80,80],props:{tint:'#ffca41'}};
const second={...dot,id:'other',pivot:[480,180]};
const editableSets=[{count:2,ids:['gem','other']}];
function pixel(image,x,y){
  const {data,width}=PNG.sync.read(Buffer.from(image,'base64'));
  const i=4*(Math.round(y*280/640)*width+Math.round(x*280/640));
  return [...data.subarray(i,i+3)];
}

test('独立可移动的主体被持续遮挡时提示复核，临时遮挡和半透明遮挡保留',async t=>{
  const run=project(t);
  const cover={...base,id:'curtain',size:[140,160],pivot:dot.pivot,props:{tint:'#653d72',radius:0}};
  const scene=layer=>({objects:[base,{id:'gem',kind:'group'},{...dot,id:'light',parentId:'gem'},second,layer],editableSets});
  const result=await run(scene(cover));
  assert.equal(result.report.subjects,2);
  assert.deepEqual(result.report.validation.occlusion.map(o=>o.id),['gem']);
  assert(result.report.validation.occlusion[0].frames.length>=2);
  assert.match(result.report.validation.warnings.join(' '),/gem.*遮挡/);
  for(const layer of [{...cover,to:70},{...cover,keys:[{f:0,opacity:60}]}]){
    const checked=await run(scene(layer));
    assert(!checked.report.validation.occlusion?.length);
  }
});

test('跨图层混合在真实画面中生效，普通模式不变，无效值拒绝',async t=>{
  const run=project(t);
  const red={...base,id:'front',size:[180,90],props:{tint:'#ff0000',radius:0}};
  const check=blendMode=>run({objects:[base,{...red,blendMode}]});
  const {image,scene}=await check('screen');
  assert.deepEqual(pixel(image,320,180),[255,64,96]);
  assert.equal(scene.objects[1].blendMode,'screen');
  assert.deepEqual(pixel((await check('multiply')).image,320,180),[32,0,0]);
  assert.equal((await check('normal')).image,(await check(undefined)).image);
  await assert.rejects(check('blur(10px)'),/混合/);
});

test('自绘 SVG 的渐变、裁切与素材遮罩按实例隔离，未引用的定义不能冒充素材',async t=>{
  const make=use=>project(t,`export default {Lens:({layerId,assetUrl}:{layerId:string,assetUrl:string})=>
    <svg width="120" height="120"><defs>
      <clipPath id={layerId+'-cut'}><circle cx="60" cy="60" r="50"/></clipPath>
      <linearGradient id={layerId+'-glow'}><stop stopColor="white"/><stop offset="1" stopColor="gold"/></linearGradient>
      <mask id={layerId+'-mask'} style={{maskType:'alpha'}}><image href={assetUrl} width="120" height="120"/></mask>
    </defs><g clipPath={'url(#'+layerId+'-cut)'} ${use?"mask={'url(#'+layerId+'-mask)'}":''}>
      <rect width="120" height="120" fill={'url(#'+layerId+'-glow)'}/>
    </g></svg>}`);
  const program={components:[{name:'Lens',content:{asset:{type:'image',label:'素材',editable:true}}}],
    objects:[base,...[dot,second].map(({id,pivot},i)=>{
      const path='gel-'+i+'.svg';
      return {id,pivot,component:'Lens',size:[120,120],content:{asset:{kind:'image',default:path,options:[{name:id,path}]}}};
    })],editableSets};
  const result=await make(true)(program);
  assert.equal(result.report.subjects,2);
  for(const x of [160,480]){
    assert.equal(pixel(result.image,x,180)[0],255);
    assert.deepEqual(pixel(result.image,x+55,180),[32,64,96]);
  }
  await assert.rejects(make(false)(program),/未绘制对应原件/);
});

test('首帧附近的单帧跳变与两个离屏键之间的快速横穿可通过，真静止仍拒绝',async t=>{
  const run=project(t);
  const check=keys=>run({objects:[base,{...dot,keys},second],editableSets},'让星星移动起来');
  const flash=await check([{f:0},{f:1,y:-75},{f:2},{f:42},{f:89}]);
  assert(flash.report.frames.includes(1));
  assert(flash.report.changed);
  const pass=await check([{f:0,x:-600},{f:2,x:-600},{f:12,x:920},{f:89,x:920}]);
  assert(pass.report.frames.some(f=>f>2&&f<12));
  assert.equal(pass.report.subjects,2);
  await assert.rejects(check([{f:0},{f:89}]),/没有画面变化/);
});

test('离散分层逐帧动画按实际画面验收',async t=>{
  const run=project(t);
  const objects=Array.from({length:9},(_,i)=>({...dot,id:'phase-'+i,from:i*10,to:(i+1)*10,pivot:[120+40*i,180]}));
  assert((await run({objects:[base,...objects]},'逐帧动画')).report.changed);
});

test('Canvas 相邻实例独立混合与移动，内部挖空区域不覆盖背景',async t=>{
  const run=project(t,`export default {Ring:({layers}:{layers:{row:{tr:{pivot:number[]}}}[]})=>({
    draw(canvas:HTMLCanvasElement){
      const c=canvas.getContext('2d')!;
      for(const {row} of layers){
        const [x,y]=row.tr.pivot;
        c.save();c.fillStyle='#ff0000';c.fillRect(x-50,y-50,100,100);
        c.globalCompositeOperation='destination-out';c.fillRect(x-16,y-16,32,32);c.restore();
      }
    }
  })}`);
  const {image,report}=await run({objects:[base,
    {id:'gem',component:'Ring',pivot:dot.pivot,size:[100,100]},
    {id:'other',component:'Ring',pivot:second.pivot,size:[100,100],blendMode:'screen'}],
    components:[{name:'Ring',renderer:'canvas'}],editableSets});
  assert.equal(report.subjects,2);
  assert.deepEqual(pixel(image,160,180),[32,64,96]);
  assert.deepEqual(pixel(image,480,180),[32,64,96]);
  assert.deepEqual(pixel(image,190,180),[255,0,0]);
  assert.deepEqual(pixel(image,510,180),[255,64,96]);
});

test('运动细线落在缩略图采样点之间仍可见',async t=>{
  const run=project(t,`export default {Line:({frame}:{frame:number})=>
    <svg width="640" height="360"><rect x={frame<40?1:3} width="1" height="180" fill="white"/></svg>}`);
  const result=await run({objects:[base,{id:'line',component:'Line',size:[640,360]}],components:[{name:'Line'}]},'线条动画');
  assert.equal(result.report.changed,true);
});
