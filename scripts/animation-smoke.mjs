// Drive the installed application in a disposable copy of its template.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {desktop} from './desktop/session.mjs';
import {createRequire} from 'node:module';

await desktop(process.argv[2],async({open,loaded,directory,out})=>{
  const {verifyFrames}=await loaded('src/animation-render.mjs');
  const {prepare,still,renderExport}=await loaded('runtime/host.mjs');
  const {browserAudio}=await loaded('scripts/render/read-audio.mjs');
  const {PNG}=createRequire(path.resolve(process.argv[2],'../agent/package.json'))('pngjs');
  const file=name=>path.join(directory,name);
  const group={id:'challenge',name:'Challenge',component:'Group',pivot:[160,90],scalable:true,group:true,
    from:0,to:62,animation:{exit:{type:'scaleOut',duration:11}},link:'exit'};
  const child={id:'text',name:'Text',component:'Red',parentId:'challenge',scalable:true,pivot:[160,90],size:[100,50],from:0,to:62};
  const sound={id:'fx',name:'Click',component:'AgentSfx',audio:true,parentId:'challenge',pivot:[0,0],related:true,
    anchor:'challenge',link:'exit',from:51,to:57,sync:'exit',content:{asset:{kind:'audio',default:'tap.wav',options:[{path:'tap.wav',name:'tap'}]}}};
  const scene={id:'Example',layerVersion:1,animationVersion:1,layerEntry:'src/Stage.tsx',width:320,height:180,
    fps:30,duration:230,objects:[group,child,sound]};
  const manifest={positionVersion:2,contentVersion:1,timingVersion:1,runtimeVersion:1,
    entry:'src/index.tsx',componentVersions:{Group:1,Red:1,AgentSfx:1},art:'src/Red.jsx',
    components:[{name:'Red',version:1,props:{},content:{}}],background:'#000',compositions:[scene]};
  const draw=bad=>fs.writeFileSync(file('src/Red.jsx'),`import React from 'react';
  export default {Red:({motion})=>${bad?'motion.localFrame>=62?null:':''}<div style={{width:100,height:50,background:'red'}}/>};`);
  function tone(){
    const wav=Buffer.alloc(44+9600*2);
    wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
    wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);
    wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
    for(let i=0;i<9600;i++)wav.writeInt16LE(Math.round(12000*Math.sin(2*Math.PI*i*880/48000)),44+i*2);
    fs.writeFileSync(file('public/tap.wav'),wav);
  }
  const {checkTitles}=await loaded('src/title-check.mjs');
  const plan=file('remotion-agent-project.json');
  const tiny={name:'Label',component:'Title',pivot:[160,90],size:[200,22],
    content:{text:'Mountain',color:'#ffffff'},scalable:true};
  const captions={...manifest,art:undefined,components:undefined,componentVersions:{Title:1},compositions:[{...scene,objects:[
    {...tiny,id:'auto'},
    {...tiny,id:'manual',typography:{basis:'Mountain',style:{fontSize:36},runs:[]}},
    {...tiny,id:'locked',locked:true},
    {...tiny,id:'protected',protect:['style']},
    {...tiny,id:'fits',size:[300,70]}
  ]}]};
  const previous=JSON.stringify(captions);
  fs.writeFileSync(plan,previous);
  const flagged=await checkTitles(directory);
  assert.deepEqual(flagged.failures.map(f=>f.layer),['auto','manual','locked','protected']);
  assert.equal(fs.readFileSync(plan,'utf8'),previous);
  const fixed=await checkTitles(directory,{generated:true});
  assert.deepEqual(fixed.fitted.map(f=>f.layer),['auto']);
  assert.deepEqual(fixed.failures.map(f=>f.layer),['manual','locked','protected']);
  assert.deepEqual(fixed.failures.filter(f=>f.protected).map(f=>f.layer),['locked','protected']);
  const [resized,...unchanged]=JSON.parse(fs.readFileSync(plan)).compositions[0].objects;
  assert(resized.typography.style.fontSize>=12&&resized.typography.style.fontSize<28);
  assert.deepEqual(unchanged,captions.compositions[0].objects.slice(1));
  fs.writeFileSync(path.join(out,'captions.json'),JSON.stringify({flagged,fixed},null,2));
  fs.writeFileSync(plan,JSON.stringify(manifest));
  tone();draw(true);
  const bad=await verifyFrames(directory,{layer:'challenge'});
  assert.deepEqual(bad.failures.map(x=>[x.layer,x.action,x.frame]),[['challenge','延长',87]]);
  draw(false);
  assert.deepEqual(await verifyFrames(directory,{layer:'challenge',required:bad.failures}),{frames:4,failures:[]});

  await open(async({page,show,ready,tree,panel,shot,drag})=>{
    await show();
    const owner=selector=>tree('.row[data-id=challenge] '+selector);
    const bar=async(id,from,to)=>{
      const title=await (await tree('.row[data-id='+id+'] .bar')).evaluate(n=>n.title);
      assert(title.startsWith(from+' – '+to+' '),title);
    };
    const toggle=await owner('.toggle');
    if(await toggle.evaluate(n=>n.getAttribute('aria-expanded')==='false'))await toggle.click();
    const track=await (await owner('.track')).boundingBox();
    const pull=async(selector,frames)=>drag(await owner(selector),frames*track.width/230);
    await pull('[data-edge=end]',115);
    await bar('challenge',0,177);
    await bar('fx',166,172);
    await bar('text',0,177);
    await (await panel('button[data-pane=motion]')).click();
    const select=await panel('[aria-label="时间模式"]');
    assert.equal(await select.evaluate(n=>n.value),'自适应停留');
    await shot('longer');
    await select.select('等比变速');await ready();
    await bar('fx',146,152);
    await page.click('#undo');await ready();
    await bar('fx',166,172);
    await pull('.bar',10);
    await bar('challenge',10,187);
    await bar('fx',176,182);
    const ruler=await (await tree('.ruler .track')).boundingBox();
    await page.mouse.click(ruler.x+106*ruler.width/230,ruler.y+8);
    await page.waitForFunction(()=>document.body.dataset.frame==='106');
    await shot('shifted');
    await page.click('#save');await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
    await show();
    await bar('challenge',10,187);
  });
  const saved=await prepare({directory,mode:'export'});
  const red=async frame=>{
    const {data}=PNG.sync.read(await still(saved,frame));
    let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>100)count++;
    return count;
  };
  assert.equal(await red(106),5000);
  const exiting=await red(181);assert.ok(exiting>0&&exiting<5000);
  assert.equal(await red(187),0);

  const raw=file('media');
  await renderExport({directory,raw});
  const movie=fs.readFileSync(file('media/output.mp4'));
  const decoded=await browserAudio(movie,undefined,'video/mp4');
  const wav=fs.readFileSync(file('media/audio.wav'));
  const source=new Int16Array(wav.buffer,wav.byteOffset+wav.indexOf('data')+8,230*3200);
  function audible(samples,threshold){
    const frames=[];
    for(let i=0;i<samples.length;i++)if(Math.abs(samples[i])>threshold){
      const f=Math.floor(i/3200);
      if(frames.at(-1)!==f)frames.push(f);
    }
    return frames;
  }
  const events={pcm:audible(source,500),aac:audible(decoded,0.06)};
  const expected=[176,177,178,179,180,181];
  assert.deepEqual(events.pcm,expected);assert.deepEqual(events.aac,expected);
  fs.writeFileSync(path.join(out,'timing.json'),JSON.stringify({events,exiting,detected:bad.failures},null,2));
  fs.writeFileSync(path.join(out,'challenge.mp4'),movie);
  console.log('PASS 62 → 177, shift +10, preview/undo/reopen, PNG, WAV/AAC and transparent frame detection');
});
