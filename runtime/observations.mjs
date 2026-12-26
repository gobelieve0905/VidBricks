import {reviewColumns} from './src/creation-limits.mjs';
import {PNG} from 'pngjs';
import {areaPreview} from './creation-evidence.mjs';
import {eventFrame} from '../src/timing.mjs';
import {layerGraph} from '../src/layers.mjs';
import {visualProgram} from './draft-preview.mjs';
import {mediaClock,atTime} from './media-clock.mjs';
import {outputRevision} from './control-audit.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {hash} from '../src/files.mjs';
import {readProjectManifest,assetFile} from '../src/content-project.mjs';
import {shellPath} from '../scripts/render/prepare.mjs';
import {withPage} from '../scripts/render/browser.mjs';
import {seekAndCapture} from '../scripts/render/surface.mjs';
import {rate,wave} from '../scripts/render/pcm.mjs';
import {prepare} from './host.mjs';
import {inCopy,readLocal} from './trial.mjs';
import {mixChunks,sessionDecoder} from './audio.mjs';
import {listMedia,mediaType} from './media-library.mjs';
import {readDrawings} from './generated-art.mjs';
import {readWorkspace} from '../src/project-workspace.mjs';

// Store only completed immutable responses. Authorization, file hashing and
// revision checks run before lookup. Never share in-flight abort signals.
const cache=new Map(),inFlight=new Map();
let footprint=0;
const capacity=32*1024*1024;
export async function cachedObservation(key,signal,read){
  signal?.throwIfAborted();
  const prior=cache.get(key);
  if(prior){
    cache.delete(key);cache.set(key,prior);
    return structuredClone(prior.result);
  }
  let job=inFlight.get(key);
  if(!job){
    const controller=new AbortController();
    job={controller,consumers:0};
    job.promise=Promise.resolve().then(()=>read(controller.signal)).finally(()=>{
      job.finished=true;
      if(inFlight.get(key)===job)inFlight.delete(key);
    });
    inFlight.set(key,job);
  }
  job.consumers++;
  let cancel;
  try{
    const stop=signal&&new Promise((_,reject)=>{
      cancel=()=>reject(signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
    });
    const result=await (stop?Promise.race([job.promise,stop]):job.promise);
    signal?.throwIfAborted();
    if(!cache.has(key))rememberObservation(key,result);
    return structuredClone(result);
  }finally{
    if(cancel)signal.removeEventListener('abort',cancel);
    if(!--job.consumers&&!job.finished){
      if(inFlight.get(key)===job)inFlight.delete(key);
      job.controller.abort();
    }
  }
}
function rememberObservation(key,result){
  const bytes=result.content.reduce((sum,b)=>sum+(b.data?.length??0)+Buffer.byteLength(b.text??''),0);
  if(bytes>0&&bytes<=capacity&&!cache.has(key)){
    while(footprint+bytes>capacity||cache.size>=96){
      const oldest=cache.keys().next().value;
      footprint-=cache.get(oldest).bytes;
      cache.delete(oldest);
    }
    cache.set(key,{bytes,result});
    footprint+=bytes;
  }
}
function reply(details,blocks=[]){
  return {details,content:[{type:'text',text:JSON.stringify(details)},...blocks]};
}
function select(q,{fps,duration,events=[],asset,starts}){
  const offset=q.offset??0;
  if([q.seconds,q.frames,q.event,q.from!==undefined||q.to!==undefined].filter(Boolean).length>1)
    throw Error('请仅指定 frames、seconds、event 或 from/to 其中一种');
  const count=starts?.length??Math.ceil(duration*fps-1e-8);
  if(q.offsets&&!q.event||q.step&&q.from===undefined&&q.to===undefined)throw Error('offsets 配合 event，step 配合 from/to');
  let frames=q.frames;
  if(q.event){
    const event=events.find(e=>e.id===q.event);
    if(!event)throw Error('找不到事件 '+q.event);
    frames=(q.offsets??[-1,0,1]).map(d=>event.base+d).filter(f=>f>=0&&f<count);
  }
  const from=q.from??0,to=q.to??count,step=q.step??1;
  if(from>=to||to>count)throw Error('帧区间越界，有效范围 [0,'+count+')');
  if(!frames&&!q.seconds&&q.from===undefined&&q.to===undefined)
    frames=[...new Set([0,Math.floor(count/2),count-1])];
  const total=q.seconds?.length??frames?.length??Math.ceil((to-from)/step);
  if(offset>=total)throw Error('没有更多帧');
  const picks=[],invalid=[],valid=[];
  for(let i=offset;i<Math.min(total,offset+(q.limit??total));i++){
    const frame=q.seconds?(starts?atTime(starts,q.seconds[i]):Math.floor(q.seconds[i]*fps+1e-8)):frames?.[i]??from+i*step;
    const seconds=q.seconds?.[i]??starts?.[frame]??frame/fps;
    const value=q.seconds?seconds:frame;
    if(frame<0||frame>=count||seconds>=duration){invalid.push(value);continue;}
    valid.push(value);
    picks.push({frame,seconds:asset?seconds:frame/fps});
  }
  if(invalid.length){
    const field=q.seconds?'seconds':'frames';
    throw Error('超出时长 '+duration+' 秒，帧号从 0 开始，有效范围 [0,'+count+')，末帧 '+(count-1)+
      '。本页 '+field+' 越界 '+JSON.stringify(invalid)+'，未取图。'+
      (valid.length?'本页有效 '+field+'='+JSON.stringify(valid)+'。':'')+'请修正后重试。');
  }
  return {total,offset,picks,count};
}
function crop(q,width,height){
  const box=q.crop??{x:0,y:0,width,height};
  if(box.x+box.width>width||box.y+box.height>height)throw Error('裁剪区域超出 '+width+'×'+height);
  const scale=Math.min(1,(q.maxEdge??Infinity)/Math.max(box.width,box.height));
  const w=Math.max(1,Math.round(box.width*scale)),h=Math.max(1,Math.round(box.height*scale));
  if(w*h>16_777_216)throw Error('单帧过大，请指定 crop 或 maxEdge');
  return {box,w,h};
}
function picturePlan(q,meta){
  if(q.ifRevision&&q.ifRevision!==meta.revision)throw Error('观察版本已变化，请重新选择帧');
  const {total,offset,picks,count}=select(q,meta),size=crop(q,meta.width,meta.height);
  const {events,starts,...info}=meta;
  return {info:{...info,...size,count,lastFrame:count-1,total,offset},picks,size};
}
function rendererStamp(){
  const file=shellPath();
  const stat=file&&fs.statSync(file,{throwIfNoEntry:false,bigint:true});
  return stat?[file,stat.dev,stat.ino,stat.size,stat.ctimeNs].join('/'):null;
}
async function pictures({info,picks,size},signal,clock,capture,namespace){
  const {total,offset}=info;
  // Share exact pixels across overlapping requests, never their receipts.
  const prefix=namespace&&hash(JSON.stringify([namespace,info.revision,info.asset,info.layer,info.composition,size]));
  let reused=0;
  const seen=new Map(),order=[],blocks=[];let bytes=0;
  for(const pick of picks){
    signal?.throwIfAborted();
    const instant=clock(pick);
    if(!seen.has(instant)){
      const key=prefix&&prefix+':'+instant;
      let data=key&&cache.get(key)?.result.content[0].data;
      if(data)reused++;
      else{
        data=await capture(instant,size);
        signal?.throwIfAborted();
        if(key)rememberObservation(key,{content:[{data}]});
      }
      seen.set(instant,{index:seen.size,data});
    }
    const {index,data}=seen.get(instant);
    if(bytes+data.length>16_000_000){
      if(!blocks.length)throw Error('图片超出单次传输预算，请指定 crop 或 maxEdge');
      break;
    }
    bytes+=data.length;
    order.push(index);
    blocks.push({type:'image',mimeType:data.startsWith('/9j/')?'image/jpeg':'image/png',data});
  }
  const next=offset+blocks.length;
  // Report only the frames actually returned at this resolution. Pauses and
  // repeated poses are valid, and the author chooses what to inspect next.
  const grouped=new Map();
  for(const [i,block] of blocks.entries()){
    if(!grouped.has(block.data))grouped.set(block.data,new Set());
    grouped.get(block.data).add(picks[i].frame);
  }
  const identical=[...grouped.values()].filter(set=>set.size>1).map(set=>[...set]);
  return {order,result:reply({...info,requested:total,generated:seen.size-reused,reused,returned:blocks.length,encodedBytes:bytes,receipt:'returned',clientReceived:null,observed:null,
    ...(next<total?{partialReason:blocks.length<picks.length?'byteBudget':'requestedLimit'}:{}),complete:next===total,next:next<total?next:undefined,frames:picks.slice(0,blocks.length),
    ...(identical.length?{identicalPictures:identical}:{})},blocks)};
}
async function mediaFrames(data,type,q,meta,signal,namespace){
  let result;
  const video=type.startsWith('video/');
  if(!video&&!type.startsWith('image/'))throw Error('声音请用 video_audio');
  if(!video)select(q,{...meta,duration:1,fps:1});
  const job={isolated:true,scene:{width:16,height:16}};
  await withPage({job,assets:new Map([['/media',[type,data]]]),script:'window.seekFrame=()=>{}'},async({page})=>{
    const props=await page.evaluate(async video=>{
      const node=window.source=document.createElement(video?'video':'img');
      node.muted=true;
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('读取素材超时')),15000);
        node[video?'onloadeddata':'onload']=()=>{clearTimeout(timeout);resolve()};
        node.onerror=()=>reject(Error('该素材无法解码'));
        node.src='/media';
      });
      return {width:node.videoWidth||node.naturalWidth,height:node.videoHeight||node.naturalHeight,duration:video?node.duration:1};
    },video);
    if(!Number.isFinite(props.duration)||props.duration<=0)throw Error('素材时长无效');
    const pts=video?mediaClock(data,props.duration):undefined;
    if(pts)props.duration=pts.duration;
    const starts=q.fps?undefined:pts;
    // A seek on a PTS boundary may round down. Pick a point inside
    // the requested sample for all three selectors, including fps overrides.
    const seek=seconds=>{
      if(!pts)return seconds;
      const i=atTime(pts,seconds);
      return pts[i]+((pts[i+1]??props.duration)-pts[i])*.25;
    };
    const timing=starts?{starts,clock:'presentation',count:starts.length,fps:starts.length/props.duration}:
      {clock:video?'fps':'still',fps:video?meta.fps:1};
    const plan=picturePlan(q,{...meta,...props,...timing});
    const batch=await pictures(plan,signal,pick=>seek(pick.seconds),(seconds,size)=>
      page.evaluate(async({seconds,box,w,h,preview})=>{
        const node=window.source;
        if(node.tagName==='VIDEO'&&node.currentTime!==seconds){
          await new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('视频定位超时')),15000);
            node.onseeked=()=>{clearTimeout(timeout);resolve()};
            node.currentTime=seconds;
          });
        }
        const canvas=document.createElement('canvas');
        canvas.width=w;canvas.height=h;
        canvas.getContext('2d').drawImage(node,box.x,box.y,box.width,box.height,0,0,w,h);
        if(preview){
          const scale=Math.min(1,280/Math.max(w,h));
          const tile=document.createElement('canvas');
          tile.width=Math.max(1,Math.floor(w*scale));tile.height=Math.max(1,Math.floor(h*scale));
          tile.getContext('2d').drawImage(canvas,0,0,tile.width,tile.height);
          (window.tiles??=[]).push(tile);
        }
        return canvas.toDataURL(preview?'image/jpeg':'image/png',.94).split(',')[1];
      },{seconds,...size,preview:video&&q.maxEdge===720&&q.preview===true}),video&&q.preview&&q.maxEdge===720?null:namespace);
    result=batch.result;
    // Keep the contact sheet out of tool content. It only drives the editor's
    // progress preview. Include only frames that fit in the returned page.
    const count=result.details.frames.length;
    if(video&&q.preview&&q.maxEdge===720&&count>1){
      result.details.previewSheet=await page.evaluate(({cols,order})=>{
        const canvas=document.createElement('canvas'),{width,height}=window.tiles[0];
        canvas.width=width*cols;canvas.height=height*Math.ceil(order.length/cols);
        const context=canvas.getContext('2d');
        for(const [i,index] of order.entries())context.drawImage(window.tiles[index],i%cols*width,Math.floor(i/cols)*height);
        return canvas.toDataURL('image/jpeg',.9).split(',')[1];
      },{cols:reviewColumns(count),order:batch.order}).catch(()=>undefined);
    }
  });
  return result;
}
async function audio(q,meta,signal,read,allowAudio){
  if(q.ifRevision&&q.ifRevision!==meta.revision)throw Error('音频版本已变化，请重新选择区间');
  const {fps,duration}=meta,from=q.from??0,end=Math.ceil(duration*fps-1e-8);
  // A source SFX may end mid-request. Return its real samples and disclose
  // the shorter range. A composition range remains an exact contract.
  const requested=q.to??end,until=meta.asset?Math.min(requested,end):requested;
  if(from>=until||until>end)throw Error('音频区间越界，有效范围 [0,'+end+')');
  const chunk=Math.max(1,Math.min(300,Math.floor(fps*6)));
  const bounds={receipt:'returned',clientReceived:null,listened:null,requestedTo:requested,...requested>until?{availableTo:end,truncated:true}:{}};
  if(q.summary){
    if(q.wav)throw Error('summary 汇总完整区间，试听请单独用 wav 和 from/to');
    let peak=0,sum=0,count=0,clippedSamples=0;
    for(let start=from;start<until;start+=chunk){
      signal?.throwIfAborted();
      const samples=await read(start,Math.min(start+chunk,until));
      for(const sample of samples){
        const v=Math.abs(sample);
        peak=Math.max(peak,v);sum+=v*v;count++;
        if(v>32767)clippedSamples++;
      }
    }
    return reply({...meta,...bounds,from,to:until,complete:until===requested,clip:false,
      summary:{peak16:Math.round(peak),rms16:Math.round(Math.sqrt(sum/Math.max(1,count))),clippedSamples}});
  }
  const to=Math.min(until,from+chunk);
  const samples=await read(from,to),levels=[];
  signal?.throwIfAborted();
  const index=f=>2*(Math.round(f*rate/fps)-Math.round(from*rate/fps));
  for(let f=from;f<to;f++){
    let peak=0,sum=0,clipped=0;
    const start=index(f),stop=Math.min(samples.length,index(f+1));
    for(let i=start;i<stop;i++){
      const v=Math.abs(samples[i]);peak=Math.max(peak,v);sum+=v*v;if(v>32767)clipped++;
    }
    levels.push([f,Math.round(peak),Math.round(Math.sqrt(sum/Math.max(1,stop-start))),clipped]);
  }
  const blocks=q.wav&&allowAudio?[{type:'audio',mimeType:'audio/wav',data:wave(samples,2).toString('base64')}]:[];
  return reply({...meta,...bounds,from,to,complete:to===requested,next:to<until?to:undefined,columns:['frame','peak16','rms16','clippedSamples'],levels,clip:!!blocks.length},blocks);
}
export async function observeSnapshot(snapshot,name,q,signal,options={}){
  const {job}=snapshot,{width,height,duration,fps,id}=job.scene;
  const scene=job.manifest.compositions.find(s=>s.id===id);
  if(q.composition&&q.composition!==id)throw Error('合成不在当前范围');
  if(q.layer&&!layerGraph(scene,job.values).nodes.has(q.layer))throw Error('找不到图层 '+q.layer);
  const revision=outputRevision(snapshot);
  // An incomplete draft can have exactly the same pixels as the eventual
  // output. Keep its receipt out of the namespace used for final evidence.
  const proof=options.previewOnly?{revision:'preview:'+revision,status:'preview',final:false}:{revision};
  const meta={composition:id,width,height,duration:duration/fps,fps,layer:q.layer,...proof};
  if(q.fps&&q.fps!==fps)throw Error('工程帧率为 '+fps+'，自选时间基准仅用于读取素材');
  if(name==='video_audio')return audio(q,meta,signal,async(from,to)=>{
    const source=mixChunks(snapshot,{signal,solo:q.layer?[q.layer]:[],from,to,blockFrames:to-from});
    for await(const block of source)return block;
  },options.allowAudio);
  let result;
  const events=scene.timing?.events.map(e=>({...e,base:eventFrame(job.values,e,job.values.timing?.[e.legacyKey])}));
  const plan=picturePlan(q,{...meta,events});
  const namespace=snapshot.directory&&['render',snapshot.directory,job.pipeline?.fingerprint,rendererStamp()];
  const key=hash(JSON.stringify([namespace,plan]));
  const render=async signal=>{
  await withPage({...snapshot,job:{...job,isolated:true,mode:q.layer?'check':'export',only:q.layer}},async({page})=>{
    const batch=await pictures(plan,signal,pick=>pick.frame,async(frame,{box,w,h})=>{
      await page.evaluate(seekAndCapture,{f:frame,width,height});
      // Fractional CDP clip scales can re-rasterize text differently on
      // consecutive calls. Reduce the actual composition pixels instead.
      // Keep the existing allocation bound for very large source regions.
      const reduce=(w!==box.width||h!==box.height)&&box.width*box.height<=16_777_216;
      const png=await page.screenshot({type:'png',clip:{...box,scale:reduce?1:w/box.width},optimizeForSpeed:true});
      if(reduce){
        const data=areaPreview(PNG.sync.read(Buffer.from(png)),w,h);
        return PNG.sync.write({width:w,height:h,data},{deflateLevel:3}).toString('base64');
      }
      return Buffer.from(png).toString('base64');
    },namespace);
    result=batch.result;
  });
  return result;
  };
  return snapshot.directory?cachedObservation(key,signal,render):render(signal);
}

// These failures occur while assembling a partial scene, before any selected
// frame is read. Never retry a renderer, permission, scope or selector failure
// using a different document.
function unfinished(error,program,settings){
  if(error.name==='AbortError'||error.code||error.scopeConflict||error.issue)return false;
  if(error.message==='shots 请按顺序提供连续覆盖全片的 name、from、to 帧区间'){
    const last=program.shots?.at(-1)?.to;
    return Number.isSafeInteger(last)&&last>0&&last<Math.round(settings.seconds*settings.fps);
  }
  return /^(?:未使用指定素材 |请先完成正式画面，原型或占位方案不能交付|需求包含动作，当前只有静止画面|用户要求 \d+ 个可编辑主体，仅绑定 )/.test(error.message)||
    /(?: 仍为临时占位，请| 需要 \d+ 个互不嵌套、可独立编辑的图层或组。)/.test(error.message);
}
export async function observeProject(root,name,q,signal,options={}){
  signal?.throwIfAborted();
  const {studio,doc}=options;
  const config=studio?readLocal(path.join(root,'.studio.json')):undefined;
  const manifest=doc?.manifest??readProjectManifest(root);
  if(q.asset){
    if(q.layer)throw Error('素材查询不能指定图层');
    const files=config?.files??listMedia(root,manifest);
    const prefix=(manifest.publicDir??'public')+'/';
    if(!files.some(f=>f.path===q.asset)&&q.asset.startsWith(prefix))q={...q,asset:q.asset.slice(prefix.length)};
    if(!files.some(f=>f.path===q.asset))throw Error('素材不在当前授权清单中，请从 video_assets 选择 path');
    const file=assetFile(root,(manifest.publicDir??'public')+'/'+q.asset);
    const type=mediaType(q.asset),data=await fs.promises.readFile(file,{signal});
    const fps=q.fps??config?.settings?.fps??manifest.compositions.find(s=>s.id===q.composition)?.fps??manifest.compositions[0].fps;
    const meta={asset:q.asset,fps,revision:hash(data)};
    if(name==='video_frames'){
      if(q.ifRevision&&q.ifRevision!==meta.revision)throw Error('观察版本已变化，请重新选择帧');
      const namespace=['media',root,type,rendererStamp()];
      const key=hash(JSON.stringify([namespace,meta,{...q,offset:q.offset??0,ifRevision:undefined}]));
      return cachedObservation(key,signal,stop=>mediaFrames(data,type,q,meta,stop,namespace));
    }
    if(!/^(audio|video)\//.test(type))throw Error('请选择声音或视频');
    const pcm=await sessionDecoder()(data,signal,type);
    if(!pcm)throw Error('未检测到音轨');
    return audio(q,{...meta,duration:pcm.length/(2*rate)},signal,(start,end)=>
      pcm.slice(2*Math.round(start*rate/fps),2*Math.round(end*rate/fps)).map(x=>x*32768),options.allowAudio);
  }
  const run=snapshot=>observeSnapshot(snapshot,name,q,signal,options);
  if(studio&&config&&!config.local){
    if(q.composition&&q.composition!==config.id)throw Error('只能查看当前合成');
    const raw=readWorkspace(root,'scene.json');
    if(raw){
      const {review}=await import('./agent-review.mjs');
      const {prepareDraft,previewInputs,renderingProgram}=await import('./creation-draft.mjs');
      const input=JSON.parse(raw);
      const draft={files:readDrawings(root)};
      // Defer only the proof of reading reference videos to video_verify.
      // Retain the real scene metadata, audio assets and complete clock so
      // an author-selected frame can be used for that exact output revision.
      let observing=false,program;
      try{
        const prepared=prepareDraft(input,config,{local:config.adEdit});
        program=renderingProgram(prepared.program,config);
        return await review(root,{...config,deferReferenceAnalysis:true},program,signal,undefined,
          {draft,observe:snapshot=>{observing=true;return run(snapshot);}});
      }catch(error){
        signal?.throwIfAborted();
        if(observing)throw error;
        if(name==='video_frames'&&error.issue?.code==='AUDIO_RECIPE'&&Array.isArray(input.objects)){
          program=prepareDraft(visualProgram(input),config).program;
        }else if(!program||!unfinished(error,program,config.settings))throw error;
      }
      const preview=previewInputs(program,config);
      return review(root,preview.config,preview.program,signal,undefined,
        {draft,observe:snapshot=>observeSnapshot(snapshot,name,q,signal,{...options,previewOnly:true})});
    }
  }
  if(config?.local)throw Error('请通过宿主读取本次局改的合成画面');
  const native=async directory=>run(await prepare({directory,id:q.composition??config?.id}));
  return doc?inCopy(root,doc,native,[],options.sources,options.sounds):options.workspace?withCandidate(root,options.workspace,native,options.sounds):native(root);
}

// Use the exact staged sources and refinement, never apply proposals to inspect them.
export async function withCandidate(root,workspace,run,sounds,extraPaths=[]){
  const changes=workspace.proposal();
  if(!changes.length)return run(root);
  const manifest=JSON.parse(workspace.read('vidbricks-project.json'));
  const values=JSON.parse(workspace.read('vidbricks-refine.json'));
  const sources=new Map();
  for(const c of changes)if(c.name.startsWith('src/'))sources.set(c.name,c.after);
  const tests=workspace.read('vidbricks-checks.json');
  return inCopy(root,{manifest,values},folder=>{
    if(tests!==null)fs.writeFileSync(path.join(folder,'vidbricks-checks.json'),tests);
    return run(folder);
  },extraPaths,sources,sounds);
}
