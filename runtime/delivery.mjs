import {exportTiming} from './src/export-rate.mjs';
import {checkDeliveryJob} from './src/delivery-check.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {audit} from './rights.mjs';
import {isBuiltinSnapshot,renderPlan,renderResources} from './render-cache.mjs';
import {mixChunks} from './audio.mjs';
import {captureStill} from '../scripts/render/surface.mjs';

// A queue owns its session. Single exports and injected renderers need no
// resident browser, and all exits (including cancel/error) release the pool.
export async function withDeliverySession(run,resources=renderResources()){
  audit('scripts/render');
  const {renderSession}=await import('../scripts/render/browser.mjs');
  const session=renderSession();
  session.resources=resources;
  try{return await run(session);}finally{await session.close();}
}

// Start only on the first built-in image. Comparing unavailable versions
// must still work when the offline renderer has not been prepared.
export async function withStillBatch(run,signal){
  let session;
  const acquire=create=>session??=create();
  const capture=(snapshot,frame)=>renderStill(snapshot,frame,signal,acquire);
  signal?.throwIfAborted();
  try{return await run(capture);}finally{await session?.close();}
}

export function still(snapshot,frame,{signal,session}={}){
  return renderStill(snapshot,frame,signal,()=>session);
}

async function renderStill(snapshot,frame,signal,acquire){
  signal?.throwIfAborted();
  audit('scripts/render');
  const {withPage,renderSession}=await import('../scripts/render/browser.mjs');
  signal?.throwIfAborted();
  let image;
  const pool=isBuiltinSnapshot(snapshot)?acquire(renderSession):undefined;
  await withPage({...snapshot,session:pool},async({page})=>{
    const omitBackground=snapshot.job.mode==='check'||!!snapshot.job.componentExport?.transparent;
    image=Buffer.from(await captureStill(page,frame,{signal,omitBackground,optimizeForSpeed:false}));
  });
  signal?.throwIfAborted();
  return image;
}

// Limit DOM equality to the built-in components and immutable still images.
// Custom components can paint outside the DOM, and GIF/APNG/SVG can animate
// without a markup change.
function staticImage([type,data]){
  if(type==='image/jpeg')return data[0]===255&&data[1]===216;
  if(type==='image/png')return data.toString('hex',0,8)==='89504e470d0a1a0a'&&!data.includes('acTL');
  if(type!=='image/svg+xml'||data.length>1024*1024)return false;
  const svg=data.toString('utf8');
  return /^\s*<svg\s/.test(svg)&&!/<(?!(?:\/)?(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon)(?:\s|\/?>))|style|url\(|&|\x00/i.test(svg);
}

export async function renderSnapshot(snapshot,{raw,signal,onProgress,makeAudio,decoder,channels=2,fps,session,forceScreen=false,profile=false,resources=session?.resources,accelerate=true,parallelVideo=true}) {
  audit('scripts/render');
  const {job,assets}=snapshot;
  if (job.mode!=='export' || job.only) throw Error('需要已保存的导出快照');
  checkDeliveryJob(job);
  if (!makeAudio && channels!==2) throw Error('工程混音需要双声道');
  const {renderStream}=await import('../scripts/render/frame-pipeline.mjs');
  const canvas=!job.componentExport&&job.manifest.compositions.find(s=>s.id===job.scene.id)?.capture==='opaque-canvas';
  const reuseScreen=!canvas&&!job.manifest.art&&[...assets.values()].every(asset=>
    !asset[0].startsWith('image/')||staticImage(asset));
  const timing=exportTiming(job.scene,fps);
  const plan=accelerate&&!forceScreen&&reuseScreen?renderPlan(snapshot,resources,timing.count,parallelVideo&&timing.fps<=job.scene.fps):undefined;
  return renderStream({...snapshot,plan,session,accelerate,forceScreen,profile,reuseScreen,raw,signal,onProgress,channels,timing,count:timing.count,mode:canvas?'opaque-canvas':'screen',
    makeAudio:()=>makeAudio?makeAudio(job,assets):mixChunks(snapshot,{signal,decoder:decoder??resources?.decoder})});
}

// A crash can leave a staging directory, never a partially published target.
// Only reclaim known files in our own marked, orphaned workspaces.
export function recoverJobs(parent) {
  for (const entry of fs.readdirSync(parent,{withFileTypes:true})) {
    const match=/^\.vidbricks-(\d+)-[a-zA-Z0-9]{6}$/.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    const dir=path.join(parent,entry.name);
    const flag=path.join(dir,'.owner');
    try {
      if (!fs.lstatSync(flag).isFile() || fs.readFileSync(flag,'utf8')!==entry.name) continue;
      try { process.kill(Number(match[1]),0); continue; }
      catch (err) { if (err.code!=='ESRCH') continue; }
      const raw=path.join(dir,'raw');
      if (fs.lstatSync(raw,{throwIfNoEntry:false})?.isDirectory()) {
        const known=['audio.wav','partial.mp4','output.mp4','frame.png','rgba-hashes.json','decoded.json','render.json'];
        const files=fs.readdirSync(raw);
        if (!files.every(f=>known.includes(f)&&fs.lstatSync(path.join(raw,f)).isFile())) continue;
        for (const file of files) fs.unlinkSync(path.join(raw,file));
        fs.rmdirSync(raw);
      }
      fs.unlinkSync(flag);
      fs.rmdirSync(dir);
    } catch { /* Leave inaccessible or concurrently recovered jobs alone. */ }
  }
}

export async function deliver(snapshot,destination,{frame,signal,onProgress,decoder,fps,session,resources=session?.resources}={}) {
  const {job}=snapshot;
  if (job.mode!=='export' || job.only) throw Error('只能导出已保存版本');
  checkDeliveryJob(job);
  const png=frame!==undefined;
  if (png&&(!Number.isSafeInteger(frame)||frame<0||frame>=job.scene.duration)) throw Error('导出帧越界');
  if (path.extname(destination).toLowerCase()!==(png?'.png':'.mp4')) throw Error('导出扩展名无效');
  signal?.throwIfAborted();
  const parent=path.dirname(destination);
  if (fs.existsSync(destination)) throw Error('文件已存在，请换一个文件名');
  fs.mkdirSync(parent,{recursive:true});
  if (!fs.lstatSync(parent).isDirectory()) throw Error('输出目录不能是符号链接');
  recoverJobs(parent);
  const dir=fs.mkdtempSync(path.join(parent,'.vidbricks-'+process.pid+'-'));
  const raw=path.join(dir,'raw');
  try {
    fs.writeFileSync(path.join(dir,'.owner'),path.basename(dir));
    const file=path.join(raw,png?'frame.png':'output.mp4');
    let record;
    if (png) {
      fs.mkdirSync(raw);
      onProgress?.('frames',0,1);
      fs.writeFileSync(file,await still(snapshot,frame,{signal,session}));
    } else record=await renderSnapshot(snapshot,{raw,signal,onProgress,decoder,fps,session,resources});
    signal?.throwIfAborted();
    // Atomic creation on the same volume. Even a competing writer wins safely.
    fs.linkSync(file,destination);
    return record;
  } finally { fs.rmSync(dir,{force:true,recursive:true}); }
}
