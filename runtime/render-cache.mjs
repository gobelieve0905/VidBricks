import {createHash} from 'node:crypto';
import os from 'node:os';
import {sessionDecoder} from './audio.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const builtins=new WeakMap();
const plans=new WeakMap(),stores=new WeakMap();
const supported=new Set(['Backdrop','Platform','Group','Disc','Shape','Tile','Title','Artwork','Music','AgentSfx']);

// Only the host compiler can attest to a built-in entry. An arbitrary script
// passed to renderStream must not gain first-export parallelism from job JSON.
export function registerBuiltin(snapshot){
  const {registry,script,job}=snapshot;
  if(!job.manifest.art&&!job.manifest.components?.length)builtins.set(registry,script);
  return snapshot;
}

export function pageCount({pixels,frames,moving},cpu=os.availableParallelism(),
    memory=process.availableMemory(),load=os.loadavg()[0]){
  if(!moving||frames<48||pixels<320*180||cpu<4||load>cpu*1.5||
      memory<768*1024*1024+pixels*64)return 1;
  return 2;
}

// Windows reports a zero load average. Sample scheduler counters across
// setup/mixing instead of delaying the render to take a second reading.
function processorTime(){
  let idle=0,total=0;
  for(const {times} of os.cpus()){
    idle+=times.idle;
    total+=times.idle+times.user+times.sys+times.nice+times.irq;
  }
  return {idle,total};
}

// Private to one editor or batch. Keep compressed, validated screenshots.
// Hits never serve as preview images, and previews never populate this store.
export function renderResources(budget=96*1024*1024){
  if(!Number.isSafeInteger(budget)||budget<0)throw Error('无效的渲染缓存容量');
  const entries=new Map();
  let bytes=0;
  function put(key,png){
    if(png.byteLength>budget)return;
    bytes-=entries.get(key)?.byteLength??0;
    entries.delete(key);
    entries.set(key,png);
    bytes+=png.byteLength;
    while(bytes>budget||entries.size>2048){
      const oldest=entries.keys().next().value;
      bytes-=entries.get(oldest).byteLength;
      entries.delete(oldest);
    }
  }
  const owner=Object.freeze({decoder:sessionDecoder(),get bytes(){return bytes;},get size(){return entries.size;}});
  stores.set(owner,Object.freeze({
    read(key){
      const hit=entries.get(key);
      if(hit)put(key,hit);
      return hit;
    },put}));
  return owner;
}

export function independentPlan(plan,job,assets,script){
  const entry=plans.get(plan);
  return !!entry&&entry.job===job&&entry.assets===assets&&entry.script===script;
}

export function renderPlan(snapshot,resources,count){
  const {job,registry,script,assets}=snapshot;
  const {width,height,fps,id}=job.scene;
  if(!builtins.has(registry)||builtins.get(registry)!==script||!job.pipeline?.renderer?.identity?.shell||
     job.manifest.art||job.manifest.components?.length||
     job.manifest.background!==undefined&&!/^#[a-f0-9]{6}$/i.test(job.manifest.background)||
     job.componentExport||job.isolated||job.controlAudit||job.only||job.mode!=='export'||
     process.env.VIDBRICKS_RENDER_PACING==='display')return;
  const scene=job.manifest.compositions.find(s=>s.id===id);
  if(!scene||scene.objects.some(n=>!supported.has(n.component))||
    [...assets.values()].some(([type])=>type.startsWith('video/')))return;
  const moving=[...scene.objects,...Object.values(job.values.layers?.[id]?.edits??{})]
    .some(n=>n.animation||n.keys?.length||n.effects?.length);
  const workers=pageCount({pixels:width*height,frames:count,moving});
  if(!resources&&workers===1)return;
  const before=workers>1&&process.platform==='win32'?processorTime():undefined;
  const images=new Map(),fonts=[];
  for(const [url,[type,data]] of assets){
    if(type.startsWith('image/'))images.set(url,[type,hash(data)]);
    else if(!type.startsWith('audio/'))fonts.push([url,type,hash(data)]);
  }
  const scope=JSON.stringify([width,height,fps,hash(script),job.pipeline.runtimeInputs?.digest,
    job.pipeline.fingerprint,job.pipeline.renderer.identity.shell,fonts]);
  const cache=stores.get(resources??renderResources(16*1024*1024));
  if(!cache)return;
  const plan={cache,get workers(){
    if(!before)return workers;
    const after=processorTime(),total=after.total-before.total;
    return total>=50*os.availableParallelism()&&after.idle-before.idle<total*.15?1:workers;
  },key({markup,images:urls,families},renderer){
    if(!markup||urls.some(url=>!images.has(url)))return;
    return hash(JSON.stringify([scope,renderer,markup,families,urls.map(url=>images.get(url))]));
  }};
  plans.set(Object.freeze(plan),{job,assets,script});
  return plan;
}
