// Standalone, offline macOS/Windows A/B. Build the source movie with the
// normal platform encoder and only locally generated frames and PCM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {renderStream} from './frame-pipeline.mjs';
import {prepare} from '../../runtime/host.mjs';
import {renderSnapshot} from '../../runtime/delivery.mjs';
import {renderResources} from '../../runtime/render-cache.mjs';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vb-motion-'));
const scene={id:'Motion',layerEntry:'src/Stage.tsx',layerVersion:1,animationVersion:1,
  width:1280,height:720,fps:30,duration:48};
const median=values=>values.toSorted((a,b)=>a-b)[1];
const plot=`let base;
export default {Plot({frame,width,height}){
  if(!base){
    base=document.createElement('canvas');base.width=width;base.height=height;
    const c=base.getContext('2d'),gradient=c.createLinearGradient(0,0,width,height);
    gradient.addColorStop(0,'#1368d2');gradient.addColorStop(1,'#75d60d');c.fillStyle=gradient;
    c.fillRect(0,0,width,height);
    for(let i=0;i<5000;i++){c.fillStyle='hsl('+i%360+',50%,40%)';c.fillRect(i*431%width,i*173%height,7,13);}
  }
  return {draw(canvas){
    const c=canvas.getContext('2d');c.drawImage(base,0,0);
    c.fillStyle='#f2c78d';c.fillRect(frame*16,100,95,227);
    c.fillStyle='white';c.font='bold 42px system-ui';c.fillText('Frame '+frame,90,400);
  }};
}}`;
const card=`export default {Card:({assetUrl})=><div style={{borderRadius:28,overflow:'hidden'}}>
  <img width="960" height="540" src={assetUrl}/></div>}`;
const drawing=`export default {async Card({frame,layers,assetUrl}){
  const image=new Image();image.src=assetUrl(layers[0].asset);await image.decode();
  return {draw(canvas){
    const c=canvas.getContext('2d');
    c.fillStyle='#123446';c.fillRect(0,0,1280,720);c.drawImage(image,160,90);
    c.fillStyle='#ffc876';c.fillRect(frame*19,540,130,20);
  }};
}}`;

async function fixture(kind){
  const directory=path.join(home,kind);
  fs.mkdirSync(path.join(directory,'public'),{recursive:true});
  const native=kind==='video',chart=kind==='plot';
  const component=native?'Video':chart?'Plot':'Card';
  const layer={id:'motion',name:'Motion',component,pivot:[640,360]};
  const values={positions:{},scales:{},timing:{},landings:{}};
  const manifest={runtimeVersion:1,contentVersion:1,entry:'src/index.tsx',componentVersions:{[component]:1},
    compositions:[{...scene,objects:[layer]}]};
  if(!chart){
    fs.copyFileSync(path.join(home,'source','output.mp4'),path.join(directory,'public','source.mp4'));
    const movie={name:'Film',path:'source.mp4',kind:'video'};
    if(native)layer.content={asset:{kind:'video',default:movie.path,options:[movie]}};
    else{
      const cover={name:'Cover',path:'cover.svg'};
      fs.writeFileSync(path.join(directory,'public',cover.path),'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"><rect width="32" height="18"/></svg>');
      layer.size=[960,540];
      layer.content={asset:{kind:'image',default:cover.path,options:[cover,movie]}};
      values.content={motion:{asset:movie.path}};
    }
  }
  if(!native){
    manifest.components=[{name:component,version:1,...(kind==='jsx'?{}:{renderer:'canvas'}),
      props:{},content:chart?{}:{asset:{type:'image',label:'Image',editable:true}}}];
    manifest.art='src/motion.tsx';
    fs.mkdirSync(path.join(directory,'src'));
    fs.writeFileSync(path.join(directory,manifest.art),chart?plot:kind==='jsx'?card:drawing);
  }
  for(const [name,object] of [['project',manifest],['refine',values]])
    fs.writeFileSync(path.join(directory,'vidbricks-'+name+'.json'),JSON.stringify(object));
  return prepare({directory,mode:'export'});
}

async function measure(kind){
  const snapshot=await fixture(kind),runs={};
  let expected;
  for(let round=0;round<4;round++){
    const resources=renderResources();
    // Keep all previous accelerations in the serial baseline. Only replay
    // shares decoded audio or rendered frames with another measurement.
    const order=kind==='video'?['control','serial','cold']:['control','cold'];
    if(round%2)order.reverse();
    if(kind==='video')order.push('replay');
    for(const name of order){
      const raw=path.join(home,kind+'-'+name+round);
      const session=name==='cold'||name==='replay'?resources:renderResources();
      const start=performance.now();
      const result=await renderSnapshot(snapshot,{raw,resources:session,
        profile:true,accelerate:name!=='control',parallelVideo:name!=='serial'});
      const wallMs=Math.round(performance.now()-start);
      const hashes=JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json')));
      expected??={hashes,audio:result.audioSha256};
      assert.equal(hashes.length,scene.duration);
      assert.equal(new Set(hashes).size,scene.duration,kind+' repeated a moving frame');
      assert.deepEqual({hashes,audio:result.audioSha256},expected,kind+' '+name+' frame or audio mismatch');
      if(name==='replay')assert(result.cachedFrames>0,'video replay never used cached frames');
      if(round)(runs[name]??=[]).push({wallMs,workers:result.workers,primed:result.primedFrames,
        startupMs:Math.round(result.timings.startupMs),loopMs:Math.round(result.timings.loopMs),cachedFrames:result.cachedFrames,
        browserFree:result.browser.cached,blocks:result.blockFrames,
        uploadBytes:result.timings.canvasUploadBytes,mediaInputMs:Math.round(result.timings.frames.reduce((sum,f)=>sum+(f.mediaInputMs??0),0))});
    }
  }
  const medians=Object.fromEntries(Object.entries(runs).map(([key,rows])=>[key,median(rows.map(r=>r.wallMs))]));
  return {kind,medians,runs,rgba:createHash('sha256').update(JSON.stringify(expected.hashes)).digest('hex'),audio:expected.audio};
}

try{
  await renderStream({raw:path.join(home,'source'),job:{scene,mode:'export'},count:scene.duration,
    makeAudio:()=>Int16Array.from({length:scene.duration*3200},(_,i)=>Math.sin(Math.floor(i/2)*.054)*5000),
    script:`const canvas=document.createElement('canvas');
      canvas.width=1280;canvas.height=720;canvas.dataset.frameSurface='';canvas.style.display='block';
      document.getElementById('stage').append(canvas);
      const c=canvas.getContext('2d');
      window.seekFrame=async f=>{
        c.fillStyle='#142740';c.fillRect(0,0,1280,720);
        for(let i=0;i<180;i++){
          c.fillStyle='hsl('+i*11%360+',68%,54%)';
          c.fillRect((i*189+f*(i%4+2))%1280,(i*89+f*7)%720,60,40);
        }
        document.body.dataset.frame=String(f);
      };`});
  const cases=[];
  for(const kind of ['video','plot','canvas','jsx']){
    const result=await measure(kind);
    cases.push(result);console.error(kind,result.medians);
  }
  console.log(JSON.stringify({platform:process.platform,arch:process.arch,scene,cases},null,2));
}finally{fs.rmSync(home,{recursive:true,force:true,maxRetries:3});}
