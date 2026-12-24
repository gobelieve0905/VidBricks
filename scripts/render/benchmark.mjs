import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {prepare} from '../../runtime/host.mjs';
import {renderSnapshot} from '../../runtime/delivery.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const output=path.resolve(process.argv[2]??path.join(os.tmpdir(),'vidbricks-render-baseline.json'));
const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-render-baseline-'));
const median=items=>[...items].sort((a,b)=>a-b)[Math.floor(items.length/2)];
try{
  const source=path.join(root,'starter');
  const dom=path.join(home,'dom'),canvas=path.join(home,'canvas');
  for(const directory of [dom,canvas])fs.cpSync(source,directory,{recursive:true});
  const domManifestFile=path.join(dom,'vidbricks-project.json');
  const domManifest=JSON.parse(fs.readFileSync(domManifestFile,'utf8'));
  Object.assign(domManifest.compositions[0],{width:1280,height:720,duration:90});
  fs.writeFileSync(domManifestFile,JSON.stringify(domManifest));
  const manifestFile=path.join(canvas,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  const scene=manifest.compositions[0];
  scene.width=1280;scene.height=720;scene.fps=30;scene.duration=90;
  scene.objects=[{id:'benchmark',name:'Benchmark',component:'BenchmarkPlane',pivot:[640,360]}];
  manifest.components.push({name:'BenchmarkPlane',version:1,renderer:'canvas',props:{},content:{}});
  manifest.componentVersions.BenchmarkPlane=1;
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const valuesFile=path.join(canvas,'vidbricks-refine.json');
  fs.writeFileSync(valuesFile,JSON.stringify({positions:{},landings:{},scales:{},timing:{}}));
  fs.writeFileSync(path.join(canvas,'src/benchmark.tsx'),`import {Ribbon} from './components/Ribbon';
  export default {
    Ribbon,
    BenchmarkPlane({frame,width,height}) { return {draw(canvas) {
      const c=canvas.getContext('2d');
      c.fillStyle='#172b4d';c.fillRect(0,0,width,height);
      for(let i=0;i<100;i++) {
        c.fillStyle=['#48c78e','#ffc857','#ed6a5a'][i%3];
        const x=(i*137)%width,y=(i*83+frame*(i%5+1)*3)%height;
        c.fillRect(x,y,24+(i%4)*8,18+(i%3)*9);
      }
      c.fillStyle='white';c.font='bold 54px sans-serif';c.fillText('Frame '+frame,64,96);
    }}; }
  };`);
  manifest.art='src/benchmark.tsx';
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const reports=[];
  for(const [name,directory,id] of [['dom',dom,undefined],['canvas',canvas,scene.id]]){
    const snapshot=await prepare({directory,...(id?{id}:{}),mode:'export'});
    // Warm once, then report the median of three exports. Each render starts
    // with an isolated output folder and measures the normal delivery path.
    const runs=[];
    for(let i=0;i<4;i++){
      const raw=path.join(home,name+'-'+i),started=performance.now();
      const record=await renderSnapshot(snapshot,{raw});
      const wallMs=performance.now()-started;
      if(i===0)continue;
      runs.push({wallMs,loopMs:record.timings.loopMs,frameMs:median(record.timings.duration),
        mixMs:record.mixMs,startupMs:record.timings.startupMs,drainMs:record.timings.drainMs,
        pngBytes:record.timings.pngBytes,routes:record.routes,frames:record.excerptFrames,
        reusedFrames:record.reusedFrames??0,outputBytes:record.outputBytes,
        audioSha256:record.audioSha256,renderer:record.renderer});
      const hashes=JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json'),'utf8'));
      assert.equal(hashes.length,record.excerptFrames);
      if(i===3){
        assert.equal(record.routes.screen,name==='dom'?record.excerptFrames:0,name+' renderer path');
        assert.equal(record.routes.canvas,name==='canvas'?record.excerptFrames:0,name+' canvas path');
      }
      const {createHash}=await import('node:crypto');
      const rgbaSha256=createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
      if(runs.length===1)runs[0].rgbaSha256=rgbaSha256;
      else assert.equal(runs[0].rgbaSha256,rgbaSha256,'warm render pixels changed');
      runs.at(-1).rgbaSha256=rgbaSha256;
    }
    reports.push({case:name,resolution:[snapshot.job.scene.width,snapshot.job.scene.height],
      fps:snapshot.job.scene.fps,frames:snapshot.job.scene.duration,
      wallMedianMs:Math.round(median(runs.map(run=>run.wallMs))),
      renderLoopMedianMs:Math.round(median(runs.map(run=>run.loopMs))),
      frameMedianMs:+median(runs.map(run=>run.frameMs)).toFixed(2),runs});
  }
  const result={schema:1,date:new Date().toISOString(),platform:{os:process.platform,arch:process.arch,
    node:process.version,cpu:os.cpus()[0]?.model??null,logicalCpus:os.availableParallelism(),
    totalMemoryMiB:Math.round(os.totalmem()/1024/1024)},cases:reports};
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}finally{fs.rmSync(home,{recursive:true,force:true,maxRetries:3});}
