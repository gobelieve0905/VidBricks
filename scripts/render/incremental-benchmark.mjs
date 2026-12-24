import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepare} from '../../runtime/host.mjs';
import {renderSnapshot} from '../../runtime/delivery.mjs';
import {renderResources} from '../../runtime/render-cache.mjs';

// Keep a serial reference for BOTH revisions. Change only a late title.
export async function incrementalBenchmark(home,rounds=4){
  const directory=path.join(home,'graphics'),duration=72,width=1280,height=720;
  const scene={id:'Festival',width,height,duration,fps:30,layerVersion:1,animationVersion:1,objects:[
    {id:'bg',name:'背景',component:'Backdrop',pivot:[640,360]},
    {id:'title',name:'标题',component:'Title',pivot:[640,120],size:[820,80],from:48,to:72,
      content:{text:'Weekend Festival',color:'#FFFFFF'}},
    ...Array.from({length:18},(_,i)=>({id:'dot'+i,name:'圆点 '+i,component:'Disc',
      pivot:[170+(i%6)*184,230+Math.floor(i/6)*160],size:[130,130],
      props:{tint:['#FFD757','#A0EDF5','#DE7087'][i%3]},from:i,to:duration,
      animation:{enter:{type:'scaleIn',duration:32},exit:{type:'scaleOut',duration:21}}}))]};
  fs.mkdirSync(path.join(directory,'public'),{recursive:true});
  fs.writeFileSync(path.join(directory,'vidbricks-refine.json'),JSON.stringify({positions:{},landings:{},scales:{},timing:{}}));
  async function save(){
    fs.writeFileSync(path.join(directory,'vidbricks-project.json'),JSON.stringify({runtimeVersion:1,contentVersion:1,
      entry:'src/index.tsx',componentVersions:{Title:1,Backdrop:1,Disc:1},compositions:[{layerEntry:'src/Stage.tsx',...scene}]}));
    return prepare({directory,mode:'export'});
  }
  const original=await save();
  scene.objects[1].content.text='Spring';
  const revised=await save();
  const reference=[],runs={};
  for(let j=0;j<rounds;j++){
    const resources=renderResources();
    const paths=j%2?['parallel','partial','serial','revised']:['serial','revised','parallel','partial'];
    for(const name of paths){
      const version=Number(name==='partial'||name==='revised');
      const raw=path.join(home,name+j);
      const t=performance.now();
      const r=await renderSnapshot(version?revised:original,{raw,resources,profile:true,
        accelerate:name==='parallel'||name==='partial'});
      const wallMs=Math.round(performance.now()-t);
      const hashes=JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json')));
      assert.equal(hashes.length,duration);
      const ref=reference[version]??=[hashes,r.audioSha256];
      assert.deepEqual([hashes,r.audioSha256],ref);
      if(name==='partial')assert.equal(r.cachedFrames,48);
      if(j||rounds===1)(runs[name]??=[]).push({wallMs,workers:r.workers,captured:r.capturedFrames,
        cached:r.cachedFrames,loopMs:Math.round(r.timings.loopMs),cacheBytes:resources.bytes,
        rgbaSha256:createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),audioSha256:r.audioSha256});
    }
  }
  assert.deepEqual(reference[0][0].slice(0,48),reference[1][0].slice(0,48));
  assert.notEqual(reference[0][0].at(-1),reference[1][0].at(-1));
  return runs;
}
