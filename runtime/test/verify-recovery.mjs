import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync,execFileSync,ChildProcess} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {prepare} from '../host.mjs';
import {deliver} from '../delivery.mjs';
import {project} from './media-demo.mjs';

const directory=path.resolve(process.argv[2]);
const crash=process.argv.includes('--crash');
const out=crash?directory:fs.mkdtempSync(path.join(directory,'recovery-'));
const folder=path.join(out,'测试 工程');
const dest=path.join(out,'retry.mp4');
if (!crash) project(folder,{id:'Retry',width:320,height:180,duration:15,fps:30,layerVersion:1,objects:[
  {id:'bg',name:'Background',component:'Backdrop',pivot:[160,90]}]});
const snapshot=await prepare({directory:folder,mode:'export'});
if (crash) {
  // Hard exit of this disposable CLI before launching a browser or encoder.
  await deliver(snapshot,dest,{onProgress(stage){if(stage==='mix')process.exit(71);}});
  throw Error('Missing crash');
}
// Track the actual spawned executables through close, including platforms
// without POSIX ps. Keep the independent process-table check where available.
const active=new Map(),observed=new Set(),spawn=ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn=function(options) {
  const result=spawn.call(this,options);
  if(/^(chrome-headless-shell|encode-stream.*|ffmpeg|ffprobe)(\.exe)?$/.test(path.basename(options.file))) {
    observed.add(path.basename(options.file));
    active.set(this,options.file);
    this.once('close',()=>active.delete(this));
  }
  return result;
};
const leftovers=()=>fs.readdirSync(out).filter(file=>file.startsWith('.vidbricks-'));
const original=fs.readFileSync(path.join(folder,'remotion-agent-refine.json'));
const checkClean=()=>{
  assert.deepEqual(leftovers(),[]);
  assert(!fs.existsSync(dest));
  assert(original.equals(fs.readFileSync(path.join(folder,'remotion-agent-refine.json'))));
};
const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),out,'--crash']);
assert.equal(child.status,71);
assert.equal(leftovers().length,1);
const write=fs.writeFileSync;
try {
  fs.writeFileSync=(name,...args)=>{
    if (path.basename(name)==='audio.wav') throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});
    return write(name,...args);
  };
  await assert.rejects(deliver(snapshot,dest),{code:'ENOSPC'});
} finally {fs.writeFileSync=write;}
checkClean();
const bad={...snapshot,script:"window.seekFrame=async f=>{throw Error('interrupted frame '+f)}"};
await assert.rejects(deliver(bad,dest),/interrupted frame/);
checkClean();
const controller=new AbortController();
await assert.rejects(deliver(snapshot,dest,{signal:controller.signal,onProgress(stage,n){
  if(stage==='frames'&&n===4)controller.abort();
}}),{name:'AbortError'});
checkClean();
await assert.rejects(deliver(snapshot,dest,{onProgress(stage){
  if(stage==='encode')fs.writeFileSync(dest,'existing',{flag:'wx'});
}}),{code:'EEXIST'});
assert.equal(fs.readFileSync(dest,'utf8'),'existing');
assert.deepEqual(leftovers(),[]);
await assert.rejects(deliver(snapshot,dest),/已存在/);
const record=await deliver(snapshot,path.join(out,'new.mp4'));
assert.equal(record.excerptFrames,15);
assert.equal(fs.readFileSync(dest,'utf8'),'existing');
assert.deepEqual(leftovers(),[]);
await new Promise(resolve=>setTimeout(resolve,300));
ChildProcess.prototype.spawn=spawn;
assert([...observed].some(name=>name.startsWith('chrome-headless-shell')));
assert([...observed].some(name=>name==='ffmpeg.exe'||name.startsWith('encode-stream')));
const children=[...active.values()];
if(process.platform!=='win32')children.push(...execFileSync('ps',['-axo','ppid=,comm='],{encoding:'utf8'}).split('\n')
  .filter(row=>Number(row.trim().split(/\s+/)[0])===process.pid && /chrome-headless-shell|encode-stream|ffmpeg|ffprobe/.test(row)));
assert.deepEqual(children,[]);
const report={exit:child.status,orphanRecovered:true,simulatedDiskFull:true,failedFrame:true,cancel:true,
  concurrentTarget:'preserved',retryFrames:record.excerptFrames,observed:[...observed],remainingChildren:children,scratch:leftovers()};
fs.writeFileSync(path.join(out,'recovery.json'),JSON.stringify(report,null,2));
console.log(out,report);
