import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {prepare,still,renderExport} from '../host.mjs';
import {root} from '../build.mjs';
import {audit} from '../rights.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {wave} from '../../scripts/render/pcm.mjs';

const {PNG} = createRequire(new URL('../../scripts/render/package.json',import.meta.url))('pngjs');
const output = process.argv[2];
const save = (file,data)=>fs.writeFileSync(path.join(output,file),data);
const json = (file,data)=>save(file,JSON.stringify(data,null,2)+'\n');
const sha = data=>createHash('sha256').update(data).digest('hex');
const report = {date:new Date().toISOString(),platform:[process.platform,process.arch,process.version],
  failures:{},passes:[]};
const snapshot = ()=>json('report.json',report);
const notices = [];
for (const scope of ['runtime','scripts/render']) {
  const result = audit(scope);
  json(path.basename(scope)+'-licenses.json',result.records);
  notices.push(...result.notices.values());
}
save('THIRD_PARTY_NOTICES.txt',notices.join('\n\n'));
const edit = {positions:{},landings:{},scales:{},timing:{},content:{
  'scene:title':{text:'夏日特惠'},'scene:artwork':{asset:'artwork/night.svg'}},
  layers:{LayeredScene:{edits:{'cards:b:tile':{props:{tint:'#ff5533'}}},components:{Tile:{tint:'#224466'}}}}};
const directory = fs.mkdtempSync(path.join(root,'test-project-'));
const plan = path.join(directory,'remotion-agent-project.json');
fs.cpSync(path.join(root,'public'),path.join(directory,'public'),{recursive:true});
fs.copyFileSync(path.join(root,'remotion-agent-project.json'),plan);
fs.writeFileSync(path.join(directory,'remotion-agent-refine.json'),JSON.stringify(edit));
const preview = await prepare({directory});
json('inputs.json',preview.inputs);
const frames = Array.from({length:90},(_,i)=>i);
const random = [...frames];
let seed=1729;
for (let i=89;i>0;i--) {
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const j=seed%(i+1);
  [random[i],random[j]]=[random[j],random[i]];
}
const hashes=[];
const grab = async (page,f)=>{
  const state=await page.evaluate(at=>window.seekFrame(at),f);
  assert.equal(state.frame,f);
  assert.equal(await page.evaluate(()=>document.body.dataset.frame),String(f));
  const bytes=Buffer.from(await page.screenshot());
  const image=PNG.sync.read(bytes);
  return {bytes,image,state,digest:sha(image.data)};
};
const rejected = async (name,fn,pattern)=>{
  await assert.rejects(fn,err=>{
    report.failures[name]=err.message.split('\n')[0];
    snapshot();
    return pattern.test(err.message);
  });
};
await withPage(preview,async({page,info})=>{
  report.browser=info.browser;
  for (const [i,order] of [frames,[...frames].reverse(),random].entries()) {
    for (const f of order) {
      const {image,state,digest,bytes}=await grab(page,f);
      assert.equal(state.layers.length,10);
      const color=x=>image.data.subarray((160*640+x)*4,(160*640+x)*4+3).toString('hex');
      assert.equal(color(194),f<24?'224466':'fff2cc');
      assert.equal(color(504),'ff5533');
      if (i===0) {
        hashes[f]=digest;
        if ([0,18,23,24,89].includes(f)) save('frame-'+f+'.png',bytes);
      } else assert.equal(digest,hashes[f],'像素不一致 '+i+' / '+f);
    }
    report.passes.push({order:['forward','reverse','random'][i],matched:order.length});
    snapshot();
  }
  json('preview-hashes.json',hashes);
  for (const f of [-1,1.5,90]) await rejected('frame'+f,()=>grab(page,f),/帧越界/);
  const race=await page.evaluate(async()=>{
    const results=await Promise.allSettled([window.seekFrame(37),window.seekFrame(1),window.seekFrame(80)]);
    return [results.map(r=>r.status),document.body.dataset.frame];
  });
  assert.deepEqual(race,[['rejected','rejected','fulfilled'],'80']);
  report.latestOnly=race;
});
const alpha = await still(await prepare({directory,mode:'check',only:'scene:title'}),18);
save('title-only.png',alpha);
const data = PNG.sync.read(alpha).data;
let pixels=0;
for (let i=3;i<data.length;i+=4) if (data[i]) {
  pixels++;
  assert(Math.floor(i/4/640)<75);
}
assert(pixels>500 && pixels<640*50);
report.titlePixels=pixels;
snapshot();

const raw = path.join(output,'export');
console.log('逐帧预览检查通过，开始导出');
await renderExport({directory,raw});
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json'))),hashes);
report.exportMatches=90;
snapshot();

async function fail(name,job,pattern,setup=async()=>{}) {
  await withPage(job,async({page})=>{
    await setup(page);
    await rejected(name,()=>grab(page,18),pattern);
    assert.equal(await page.evaluate(()=>document.body.dataset.frame),undefined);
  });
}
const badImage = await prepare({directory});
badImage.assets.set('/assets/artwork/night.svg',['image/svg+xml',Buffer.from('invalid')]);
await fail('image',badImage,/LayeredScene.*18.*scene:artwork.*night.svg/);
await fail('timeout',await prepare({directory,timeoutMs:150}),/scene:artwork.*night.svg.*超时/,
  page=>page.evaluate(()=>{HTMLImageElement.prototype.decode=()=>new Promise(()=>{});}));
const glyph = await prepare({directory,draft:{positions:{},landings:{},content:{'scene:title':{text:'\u{10ffff}'}}}});
await fail('glyph',glyph,/scene:title.*U\+10FFFF/);
const manifest=structuredClone(preview.job.manifest);
const title=manifest.compositions[0].objects.find(obj=>obj.id==='scene:title');
title.font='测试 字体.ttf';
fs.writeFileSync(plan,JSON.stringify(manifest));
fs.writeFileSync(path.join(directory,'public',title.font),'invalid');
await fail('font',await prepare({directory}),/scene:title.*测试 字体.ttf/);
const custom = await prepare({directory});
custom.assets.set('/assets/'+encodeURIComponent(title.font),['font/ttf',fs.readFileSync('/System/Library/Fonts/Supplemental/Arial.ttf')]);
await withPage(custom,async({page})=>{
  await grab(page,18);
  assert.equal(await page.evaluate(()=>[...document.fonts][0]?.status),'loaded');
  report.fontLoaded=true;
});
delete title.font;
const fixture = path.join(directory,'public','clip.webm');
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=1',
  '-c:v','libvpx-vp9','-lossless','1','-threads','2',fixture]);
fs.writeFileSync(path.join(directory,'public','tone.wav'),wave(Array.from({length:48000},(_,i)=>8000*Math.sin(i/10))));
const asset=(kind,file)=>({asset:{kind,default:file,options:[{name:file,path:file}]}});
manifest.componentVersions.Video=1;
manifest.compositions.push({id:'Media',width:320,height:180,fps:30,duration:30,layerEntry:'src/Stage.tsx',
  layerVersion:1,animationVersion:1,objects:[
    {id:'clip',name:'短片',component:'Video',link:'beat',pivot:[160,90],content:asset('video','clip.webm')},
    {id:'sound',name:'提示',component:'AgentSfx',audio:true,related:true,anchor:'clip',link:'beat',
      pivot:[0,0],from:4,to:10,content:asset('audio','tone.wav')}
  ]});
fs.writeFileSync(plan,JSON.stringify(manifest));
const media = await prepare({directory,id:'Media'});
const reference=execFileSync('ffmpeg',['-v','error','-i',fixture,'-pix_fmt','rgba','-f','rawvideo','-'],
  {maxBuffer:8_000_000});
const seen = new Map();
report.videoErrors={};
await withPage(media,async({page})=>{
  for (const f of [0,29,4,7,9,10,18,0,4,18,29]) {
    const {state,digest,image}=await grab(page,f);
    const errors=Array.from({length:30},(_,i)=>{
      let delta=0;
      for (let j=0;j<image.data.length;j++) if (j%4!==3)
        delta+=Math.abs(image.data[j]-reference[i*image.data.length+j]);
      return delta/(320*180*3);
    });
    assert.equal(errors.indexOf(Math.min(...errors)),f,'实际视频帧不匹配 '+f);
    assert(errors[f]<=6,'视频帧平均颜色偏差超标 '+errors[f]);
    report.videoErrors[f]=errors[f];
    assert.equal(state.cues.length,Number(f>=4 && f<10));
    const time=await page.$eval('video',el=>el.currentTime);
    assert(Math.abs(time-(f+0.25)/30)<0.001);
    if (seen.has(f)) assert.equal(seen.get(f),digest);
    seen.set(f,digest);
  }
  assert.equal(new Set(seen.values()).size,seen.size);
});
report.videoFrames=[...seen.keys()];
// Split a painter around a DOM layer and verify both preview pixels and
// the direct capture path against full composition, including transparent frames.
manifest.art='src/planes.jsx';
manifest.components=[{name:'Plane',renderer:'canvas',version:1,props:{},content:{}}];
manifest.componentVersions.Plane=1;
manifest.compositions.push({id:'Planes',width:320,height:180,fps:30,duration:5,layerEntry:'src/Stage.tsx',
  layerVersion:1,animationVersion:1,capture:'opaque-canvas',objects:[
    {id:'fill',name:'背景',component:'Plane',pivot:[160,90]},
    {id:'middle',name:'方块',component:'Platform',pivot:[160,90],size:[140,100],from:1,to:3,props:{tint:'#11ee22'}},
    {id:'front',name:'前景',component:'Plane',pivot:[160,90],from:2,to:4}
  ]});
fs.mkdirSync(path.join(directory,'src'));
fs.writeFileSync(path.join(directory,'src/planes.jsx'),`export default {
  async Plane({frame,layers,signal}) {
    await Promise.resolve();signal.throwIfAborted();
    return {draw(canvas) {
      const c=canvas.getContext('2d');
      for(const {row} of layers) {
        const bg=row.id==='fill';
        c.fillStyle=bg?'#010203':'#eedd33';
        if(bg)c.fillRect(0,0,320,180);
        else c.fillRect(150,80,20,20);
        if(frame===4)c.clearRect(0,0,10,10);
      }
    }};
  }
};`);
fs.writeFileSync(plan,JSON.stringify(manifest));
const mixed=await prepare({directory,id:'Planes'});
const expected=[];
await withPage(mixed,async({page})=>{
  for (let f=0;f<5;f++) {
    const {image,digest}=await grab(page,f);
    const middle=(320*90+160)*4;
    assert.equal(image.data.subarray(middle,middle+3).toString('hex'),
      ['010203','11ee22','eedd33','eedd33','010203'][f]);
    assert.equal(await page.$$eval('#stage canvas',els=>els.length),f===2?2:1);
    expected.push(digest);
  }
});
const planeOutput=path.join(output,'planes');
const result=await renderExport({directory,id:'Planes',raw:planeOutput});
assert.deepEqual(result.routesByFrame,['canvas','screen','screen','canvas','screen']);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(planeOutput,'rgba-hashes.json'))),expected);
report.planes=result.routesByFrame;
const badSound = {...media,assets:new Map(media.assets)};
badSound.assets.set('/assets/tone.wav',['audio/wav',Buffer.from('invalid')]);
await withPage(badSound,async({page})=>{
  await rejected('audio',()=>grab(page,5),/Media.*5.*sound.*tone.wav/);
});
media.assets.set('/assets/clip.webm',['video/webm',Buffer.from('invalid')]);
await fail('video',media,/Media.*18.*clip.*clip.webm/);
snapshot();
console.log('独立运行时验证完成',output);
