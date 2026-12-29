import {createHash} from 'node:crypto';
import os from 'node:os';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {validateProject} from './src/contract.mjs';
import {sessionDecoder} from './audio.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const builtins=new WeakMap();
const plans=new WeakMap(),stores=new WeakMap();
const maxEntries=2048;
const supported=new Set(['Backdrop','Platform','Group','Disc','Shape','Tile','Title','Artwork','Music','AgentSfx','Video']);

// Only the host compiler can attest to a built-in entry. An arbitrary script
// passed to renderStream must not gain first-export parallelism from job JSON.
export function registerBuiltin(snapshot){
  const {registry,script,job}=snapshot;
  if(!job.manifest.art&&!job.manifest.components?.length)builtins.set(registry,script);
  return snapshot;
}

export function isBuiltinSnapshot({registry,script,job}){
  return builtins.has(registry)&&builtins.get(registry)===script&&!job.manifest.art&&!job.manifest.components?.length;
}

export function pageCount({pixels,frames,moving,video=false},cpu=os.availableParallelism(),
    memory=process.availableMemory(),load=os.loadavg()[0]){
  // Video pages spend part of each frame waiting for the decoder, but
  // each one needs space for its own set of source surfaces.
  if(!moving||frames<48||pixels<320*180||cpu<(video?3:4)||load>cpu*1.5||
      memory<(video?1280:768)*1024*1024+pixels*64)return 1;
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
  let bytes=0,browserVersion;
  function put(key,png,renderer){
    if(png.byteLength>budget)return;
    if(renderer)browserVersion=renderer.browserVersion;
    bytes-=entries.get(key)?.byteLength??0;
    entries.delete(key);
    entries.set(key,png);
    bytes+=png.byteLength;
    while(bytes>budget||entries.size>maxEntries){
      const oldest=entries.keys().next().value;
      bytes-=entries.get(oldest).byteLength;
      entries.delete(oldest);
    }
  }
  const owner=Object.freeze({decoder:sessionDecoder(),get bytes(){return bytes;},get size(){return entries.size;}});
  stores.set(owner,Object.freeze({budget,
    get browserVersion(){return browserVersion;},
    peek:key=>entries.get(key),
    hasPrefix(prefix){
      for(const key of entries.keys())if(key.startsWith(prefix))return true;
      return false;
    },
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

export function renderPlan(snapshot,resources,count,parallelVideo=true){
  const {job,registry,script,assets}=snapshot;
  const {width,height,fps,id}=job.scene;
  if(!isBuiltinSnapshot(snapshot)||!job.pipeline?.renderer?.identity?.shell||
     job.manifest.background!==undefined&&!/^#[a-f0-9]{6}$/i.test(job.manifest.background)||
     job.componentExport||job.isolated||job.controlAudit||job.only||job.mode!=='export'||
     process.env.VIDBRICKS_RENDER_PACING==='display')return;
  const scene=job.manifest.compositions.find(s=>s.id===id);
  if(!scene||scene.objects.some(n=>!supported.has(n.component)))return;
  const clips=scene.objects.filter(n=>n.component==='Video');
  const video=clips.length>0||[...assets.values()].some(([type])=>type.startsWith('video/'));
  const dynamicArt=scene.objects.some(n=>
    n.component==='Artwork'&&n.content?.asset?.options?.some(option=>option.kind==='video'));
  if(video&&!clips.length&&!dynamicArt)return;
  const moving=[...scene.objects,...Object.values(job.values.layers?.[id]?.edits??{})]
    .some(n=>n.animation||n.keys?.length||n.effects?.length);
  // Each additional page owns its own video decoders. Only split a
  // cold single-clip export. Keep warm exports on the ordered cache path.
  const pixels=width*height;
  const split=parallelVideo&&clips.length===1&&!dynamicArt&&pixels<=1920*1080&&
    (clips[0].to??scene.duration)-(clips[0].from??0)>=48;
  const workers=pageCount({pixels,frames:count,moving:video?split:moving,video});
  if(!resources&&workers===1)return;
  const before=workers>1&&process.platform==='win32'?processorTime():undefined;
  function budget(){
    if(!before)return workers;
    const after=processorTime(),total=after.total-before.total;
    return total>=50*os.availableParallelism()&&after.idle-before.idle<total*.15?1:workers;
  }
  if(video&&!resources){
    const plan=Object.freeze({video:true,get workers(){return budget();}});
    plans.set(plan,{job,assets,script});
    return plan;
  }
  const images=new Map(),media=[];
  for(const [url,[type,data]] of assets){
    if(type.startsWith('image/'))images.set(url,[type,hash(data)]);
    else if(!type.startsWith('audio/'))media.push([url,type,hash(data)]);
  }
  const scope=JSON.stringify([width,height,fps,hash(script),job.pipeline.runtimeInputs?.digest,
    job.pipeline.fingerprint,job.pipeline.renderer.identity.shell,media]);
  const cache=stores.get(resources??renderResources(16*1024*1024));
  if(!cache)return;
  if(video){
    // Only the pinned built-in registry can be evaluated on the host.
    // Include every resolved visible row and every visual asset. The host
    // still mixes all audio cues for the current revision on every export.
    const bound=validateProject(registry,job.manifest,job.values).get(id);
    const revision=hash(JSON.stringify([scope,job.manifest.background,[...images]]))+':';
    // The built-in Video is always muted on the page. Its source volume is
    // used only by the host mixer, never by its pixels or source clock.
    const withoutVolume=value=>({...value,props:{...value.props,volume:undefined}});
    const visualKey=({row,input})=>row.component==='Video'
      ?[withoutVolume(row),withoutVolume(input)]:[row,input];
    // Keep the beginning of a long movie instead of cycling the entire LRU
    // before reaching its cached tail on the next sequential export.
    let remaining=cache.budget,slots=maxEntries;
    const prefix={
      read(key){
        const png=cache.read(key);
        if(png){remaining-=png.byteLength;slots--;}
        return png;
      },
      put(key,png,renderer){
        remaining-=png.byteLength;
        if(remaining>=0&&slots>0){cache.put(key,png,renderer);slots--;}
      }
    };
    const plan={video:true,cache:prefix,get workers(){return cache.hasPrefix(revision)?1:budget();},videoKey(frame,renderer){
      if(remaining<=0||slots<=0)return;
      const {visuals}=bound.frame(frame);
      if(visuals.some(v=>v.canvas||v.row.mediaOverride||!supported.has(v.row.component)))return;
      return revision+hash(JSON.stringify([renderer,frame,visuals.map(visualKey)]));
    }};
    // A complete replay still pins the currently installed renderer and
    // re-evaluates each source position. Probe without consuming the prefix
    // budget: even the last frame can invalidate the browser-free path.
    if(cache.browserVersion&&count<=maxEntries&&resources.size>=Math.min(count,scene.duration)&&cache.hasPrefix(revision)){
      plan.replay=async(shell,timing,signal)=>{
        const renderer={...shell,browserVersion:cache.browserVersion},frames=[];
        let last;
        for(let i=0;i<count;i++){
          if(i&&i%32===0)await yieldTurn(undefined,{signal});
          const frame=timing.frame(i);
          if(frame===last)frames[i]=frames[i-1];
          else{
            const key=plan.videoKey(frame,renderer),png=key&&cache.peek(key);
            if(!png)return;
            frames[i]=png;
            last=frame;
          }
        }
        return {renderer,frames};
      };
    }
    plans.set(Object.freeze(plan),{job,assets,script});
    return plan;
  }
  const plan={cache,get workers(){return budget();},key({markup,images:urls,families},renderer){
    if(!markup||urls.some(url=>!images.has(url)))return;
    return hash(JSON.stringify([scope,renderer,markup,families,urls.map(url=>images.get(url))]));
  }};
  plans.set(Object.freeze(plan),{job,assets,script});
  return plan;
}
