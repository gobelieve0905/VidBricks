import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {prepare} from '../host.mjs';
import {deliver} from '../delivery.mjs';
import {eventFixture,project,demo} from './media-demo.mjs';

const out=path.resolve(process.argv[2]);
const report={};
const save=(name,value)=>{
  report[name]=value;
  fs.writeFileSync(path.join(out,'media.json'),JSON.stringify(report,null,2)+'\n');
  console.log(name,value);
};
const decode=file=>{
  const bytes=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-f','s16le','pipe:1'],{maxBuffer:16e6});
  return new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2);
};
const levels=(pcm,count)=>Array.from({length:count},(_,i)=>Math.round(Math.sqrt(
  pcm.subarray(i*1600,(i+1)*1600).reduce((sum,v)=>sum+v*v,0)/1600)));
const run=async(name,directory)=>{
  const file=path.join(out,name+'.mp4');
  const snapshot=await prepare({directory,mode:'export'});
  const progress=[];
  const data=await deliver(snapshot,file,{onProgress:(stage,n)=>{if(stage==='frames')progress.push(n);}});
  const count=snapshot.job.scene.duration;
  assert.deepEqual(progress,Array.from({length:count},(_,i)=>i+1));
  const stats={frames:count,seconds:count/30,elapsedMs:Math.round(data.elapsedMs),
    peakMiB:data.timings.peakSampledTreeMiB,scratchBytes:data.peakScratchBytes,browser:data.browser.browser};
  return {rms:levels(decode(file),count),stats};
};

if (process.argv.includes('--long')) {
  const folder=path.join(out,'长片');
  project(folder,{id:'Long',width:640,height:360,fps:30,layerVersion:1,animationVersion:1,duration:1800,objects:[
    {id:'bg',name:'背景',component:'Backdrop',pivot:[320,180]},
    {id:'long',name:'动画',component:'Disc',pivot:[320,180],size:[96,96],from:0,to:60,out:1800,timeMode:'loop',
      props:{tint:'#ff914e'},animation:{enter:{type:'scaleIn',duration:24},exit:{type:'scaleOut',duration:24}}},
    {id:'music',name:'音乐',component:'Music',audio:true,pivot:[0,0],from:0,to:1800,props:{loop:true},
      content:{asset:{kind:'audio',default:'bed.wav',options:[{name:'音乐',path:'bed.wav'}]}}}
  ]});
  fs.copyFileSync(path.join(out,'潮汐/public/bed.wav'),path.join(folder,'public/bed.wav'));
  const {rms,stats}=await run('long',folder);
  assert(rms.every(v=>v>100));
  fs.writeFileSync(path.join(out,'long.json'),JSON.stringify({...stats,minRms:Math.min(...rms)},null,2));
  console.log(stats);
} else {
  for(const [name,change,start] of [['extend',{},166],['stretch',{timeMode:'stretch'},146],['shift',{shift:10},176]]) {
    const folder=path.join(out,name);
    eventFixture(folder,change);
    const {rms,stats}=await run(name,folder);
    const events=rms.flatMap((value,f)=>value>=1500?[f]:[]);
    assert.deepEqual(events,Array.from({length:6},(_,i)=>start+i));
    const quiet=Math.max(...rms.filter((_,i)=>!events.includes(i)));
    assert(quiet<500);
    save(name,{...stats,events,quiet});
  }
  const directory=path.join(out,'潮汐');
  if(!fs.existsSync(directory))demo(directory);
  const {rms,stats}=await run('tide',directory);
  assert(rms.every(v=>v>80));
  save('tide',{...stats,minRms:Math.min(...rms)});
}
