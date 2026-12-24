import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {prepare} from '../../runtime/host.mjs';
import {createHash} from 'node:crypto';
import {renderSession} from './browser.mjs';
import {accelerationBenchmark} from './acceleration-benchmark.mjs';
import {incrementalBenchmark} from './incremental-benchmark.mjs';
import {measureEditor} from './editor-benchmark.mjs';
import {renderSnapshot} from '../../runtime/delivery.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const output=path.resolve(process.argv.slice(2).find(arg=>!arg.startsWith('--'))??path.join(os.tmpdir(),'vidbricks-render-baseline.json'));
const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-render-baseline-'));
const median=items=>[...items].sort((a,b)=>a-b)[Math.floor(items.length/2)];
try{
  const source=path.join(root,'starter');
  const dom=path.join(home,'dom'),canvas=path.join(home,'canvas');
  for(const directory of [dom,canvas])fs.cpSync(source,directory,{recursive:true,filter:file=>path.basename(file)!=='.vidbricks'});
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
    BenchmarkPlane({frame,width,height}) { return {scalable:true,draw(canvas) {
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
  const reports=[],editor={};
  for(const [name,directory,id] of [['dom',dom,undefined],['canvas',canvas,scene.id]]){
    editor[name]=await measureEditor(directory);
    if(process.argv.includes('--editor-only'))continue;
    const snapshot=await prepare({directory,...(id?{id}:{}),mode:'export'});
    // Rotate same-snapshot controls to avoid always measuring one path last.
    const session=renderSession({idleMs:60000});
    const cases=[name,name+'-batch',...(name==='canvas'?['canvas-screen']:[])];
    const results=new Map(cases.map(key=>[key,[]]));
    let reference;
    try{
      for(let i=0;i<4;i++)for(let j=0;j<cases.length;j++){
        const key=cases[(i+j)%cases.length],batch=key.endsWith('-batch'),forceScreen=key.endsWith('-screen');
        const raw=path.join(home,key+'-'+i),started=performance.now();
        const record=await renderSnapshot(snapshot,{raw,profile:true,forceScreen,session:batch?session:undefined});
        const wallMs=performance.now()-started;
        const hashes=JSON.parse(fs.readFileSync(path.join(raw,'rgba-hashes.json'),'utf8'));
        const rgbaSha256=createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
        const fingerprint={rgbaSha256,audioSha256:record.audioSha256};
        reference??=fingerprint;
        assert.deepEqual(fingerprint,reference,key+' changed pixels or PCM');
        assert.equal(hashes.length,snapshot.job.scene.duration);
        assert.equal(record.routes.canvas,name==='canvas'&&!forceScreen?hashes.length:0,key+' canvas path');
        assert.equal(record.routes.screen,name==='dom'||forceScreen?hashes.length:0,key+' screenshot path');
        if(i===0)continue;
        assert.equal(record.browser.reused,batch,key+' browser reuse');
        const {timings:t}=record;
        const spans={};
        for(const row of t.frames)for(const [field,value] of Object.entries(row))(spans[field]??=[]).push(value);
        const frameSpansMs=Object.fromEntries(Object.entries(spans).map(([field,values])=>{
          const sorted=values.toSorted((a,b)=>a-b);
          return [field,{samples:values.length,p50:median(values),p95:sorted[Math.ceil(.95*values.length)-1]}];
        }));
        results.get(key).push({...fingerprint,wallMs,loopMs:t.loopMs,frameMs:median(t.duration),frameSpansMs,
          mixMs:record.mixMs,startupMs:t.startupMs,writeMs:t.writeMs,drainMs:t.drainMs,verifyMs:t.verifyMs,
          pngBytes:t.pngBytes,canvasUploadBytes:t.canvasUploadBytes??0,packedFrames:record.packedFrames??0,
          routes:record.routes,frames:record.excerptFrames,reusedBrowser:record.browser.reused,
          reusedFrames:record.reusedFrames??0,outputBytes:record.outputBytes,renderer:record.renderer});
      }
    }finally{await session.close();}
    for(const [key,runs] of results)reports.push({case:key,resolution:[snapshot.job.scene.width,snapshot.job.scene.height],
      fps:snapshot.job.scene.fps,frames:snapshot.job.scene.duration,
      wallMedianMs:Math.round(median(runs.map(run=>run.wallMs))),
      renderLoopMedianMs:Math.round(median(runs.map(run=>run.loopMs))),
      frameMedianMs:+median(runs.map(run=>run.frameMs)).toFixed(2),runs});
  }
  if(!process.argv.includes('--editor-only')){
    // Feed the locally rendered silent clip back into the real media pipeline.
    // No fixture downloads, extra codecs, or platform-specific test binaries.
    const video=path.join(home,'video');
    fs.mkdirSync(path.join(video,'public'),{recursive:true});
    fs.copyFileSync(path.join(home,'canvas-0','output.mp4'),path.join(video,'public','motion.mp4'));
    const clip={...scene,objects:[{id:'motion',name:'Motion',component:'Video',pivot:[640,360],from:0,to:90,
      props:{volume:0,trimBefore:0},content:{asset:{kind:'video',default:'motion.mp4',options:[{name:'Clip',path:'motion.mp4'}]}}}]};
    fs.writeFileSync(path.join(video,'vidbricks-project.json'),JSON.stringify({runtimeVersion:1,contentVersion:1,
      entry:'src/index.tsx',componentVersions:{Video:1},compositions:[clip]}));
    fs.copyFileSync(valuesFile,path.join(video,'vidbricks-refine.json'));
    editor.video=await measureEditor(video,{video:true});
  }
  const result={schema:2,editor,date:new Date().toISOString(),platform:{os:process.platform,arch:process.arch,
    node:process.version,cpu:os.cpus()[0]?.model??null,logicalCpus:os.availableParallelism(),
    totalMemoryMiB:Math.round(os.totalmem()/1024/1024)},cases:reports};
  if(!process.argv.includes('--editor-only')){
    if(process.env.VIDBRICKS_RENDER_PACING!=='display')result.incremental=await incrementalBenchmark(home);
    result.acceleration=await accelerationBenchmark(home);
  }
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}finally{fs.rmSync(home,{recursive:true,force:true,maxRetries:3});}
