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
import {withPage} from '../scripts/render/browser.mjs';
import {seekAndCapture} from '../scripts/render/surface.mjs';
import {rate,wave} from '../scripts/render/pcm.mjs';
import {prepare} from './host.mjs';
import {inCopy,readLocal} from './trial.mjs';
import {mixChunks,sessionDecoder} from './audio.mjs';
import {listMedia,mediaType} from './media-library.mjs';
import {readDrawings} from './generated-art.mjs';
import {readWorkspace} from '../src/project-workspace.mjs';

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
  const picks=[];
  for(let i=offset;i<Math.min(total,offset+12);i++){
    const frame=q.seconds?(starts?atTime(starts,q.seconds[i]):Math.floor(q.seconds[i]*fps+1e-8)):frames?.[i]??from+i*step;
    const seconds=q.seconds?.[i]??starts?.[frame]??frame/fps;
    if(frame<0||frame>=count||seconds>=duration)throw Error('超出时长 '+duration+' 秒，帧号从 0 开始，有效范围 [0,'+count+')');
    picks.push({frame,seconds:asset?seconds:frame/fps});
  }
  return {total,offset,picks};
}
function crop(q,width,height){
  const box=q.crop??{x:0,y:0,width,height};
  if(box.x+box.width>width||box.y+box.height>height)throw Error('裁剪区域超出 '+width+'×'+height);
  const scale=Math.min(1,(q.maxEdge??Infinity)/Math.max(box.width,box.height));
  const w=Math.max(1,Math.round(box.width*scale)),h=Math.max(1,Math.round(box.height*scale));
  if(w*h>16_777_216)throw Error('单帧过大，请指定 crop 或 maxEdge');
  return {box,w,h};
}
async function pictures(q,meta,signal,capture){
  const {total,offset,picks}=select(q,meta),size=crop(q,meta.width,meta.height);
  const blocks=[];let bytes=0;
  for(const pick of picks){
    signal?.throwIfAborted();
    const data=await capture(pick,size);
    if(bytes+data.length>16_000_000){
      if(!blocks.length)throw Error('图片超出单次传输预算，请指定 crop 或 maxEdge');
      break;
    }
    bytes+=data.length;
    blocks.push({type:'image',mimeType:'image/png',data});
  }
  const next=offset+blocks.length;
  const {events,starts,...info}=meta;
  return reply({...info,...size,total,offset,next:next<total?next:undefined,frames:picks.slice(0,blocks.length)},blocks);
}
async function mediaFrames(data,type,q,meta,signal){
  let result;
  const video=type.startsWith('video/');
  if(!video&&!type.startsWith('image/'))throw Error('声音请用 video_audio');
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
    result=await pictures(q,{...meta,...props,...timing},signal,({seconds},size)=>
      page.evaluate(async({seconds,box,w,h})=>{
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
        return canvas.toDataURL('image/png').split(',')[1];
      },{seconds:seek(seconds),...size}));
  });
  return result;
}
async function audio(q,meta,signal,read,allowAudio){
  const {fps,duration}=meta,from=q.from??0,end=Math.ceil(duration*fps-1e-8);
  // A source SFX may end mid-request. Return its real samples and disclose
  // the shorter range. A composition range remains an exact contract.
  const requested=q.to??end,until=meta.asset?Math.min(requested,end):requested;
  if(from>=until||until>end)throw Error('音频区间越界，有效范围 [0,'+end+')');
  const to=Math.min(until,from+Math.max(1,Math.min(300,Math.floor(fps*6))));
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
  return reply({...meta,from,to,...(requested>until?{requestedTo:requested,availableTo:end,truncated:true}:{}),next:to<until?to:undefined,columns:['frame','peak16','rms16','clippedSamples'],levels,clip:!!blocks.length},blocks);
}
export async function observeSnapshot(snapshot,name,q,signal,options={}){
  const {job}=snapshot,{width,height,duration,fps,id}=job.scene;
  const scene=job.manifest.compositions.find(s=>s.id===id);
  if(q.composition&&q.composition!==id)throw Error('合成不在当前范围');
  if(q.layer&&!layerGraph(scene,job.values).nodes.has(q.layer))throw Error('找不到图层 '+q.layer);
  const revision=outputRevision(snapshot);
  const meta={composition:id,width,height,duration:duration/fps,fps,layer:q.layer,revision};
  if(q.fps&&q.fps!==fps)throw Error('工程帧率为 '+fps+'，自选时间基准仅用于读取素材');
  if(name==='video_audio')return audio(q,meta,signal,async(from,to)=>{
    const source=mixChunks(snapshot,{signal,solo:q.layer?[q.layer]:[],from,to,blockFrames:to-from});
    for await(const block of source)return block;
  },options.allowAudio);
  let result;
  const events=scene.timing?.events.map(e=>({...e,base:eventFrame(job.values,e,job.values.timing?.[e.legacyKey])}));
  await withPage({...snapshot,job:{...job,isolated:true,mode:q.layer?'check':'export',only:q.layer}},async({page})=>{
    result=await pictures(q,{...meta,events},signal,async({frame},{box,w,h})=>{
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
    });
  });
  return result;
}
export async function observeProject(root,name,q,signal,options={}){
  signal?.throwIfAborted();
  const {studio,doc}=options;
  const config=studio?readLocal(path.join(root,'.studio.json')):undefined;
  const manifest=doc?.manifest??readProjectManifest(root);
  if(q.asset){
    if(q.layer)throw Error('素材查询不能指定图层');
    const files=config?.files??listMedia(root,manifest);
    if(!files.some(f=>f.path===q.asset))throw Error('素材不在当前授权清单中');
    const file=assetFile(root,(manifest.publicDir??'public')+'/'+q.asset);
    const type=mediaType(q.asset),data=await fs.promises.readFile(file,{signal});
    const fps=q.fps??config?.settings?.fps??manifest.compositions.find(s=>s.id===q.composition)?.fps??manifest.compositions[0].fps;
    const meta={asset:q.asset,fps,revision:hash(data)};
    if(name==='video_frames')return mediaFrames(data,type,q,meta,signal);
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
      const {prepareDraft}=await import('./creation-draft.mjs');
      const input=JSON.parse(raw);
      const {program}=prepareDraft(name==='video_frames'&&Array.isArray(input.objects)?visualProgram(input):input,config);
      // Evidence only. Never write a successful inspection receipt.
      const draft={files:readDrawings(root)};
      const settings={id:config.id,settings:config.settings,files:config.files.map(f=>({...f,required:false,reference:false})),
        brief:'',intent:{user:{previewOnly:true}}};
      delete program.references;
      const last=program.shots?.at(-1)?.to,end=Math.round(settings.settings.seconds*settings.settings.fps);
      if(last>0&&last<end)program.shots.push({name:'未完成',from:last,to:end});
      return review(root,settings,program,signal,undefined,{draft,observe:run});
    }
  }
  if(config?.local)throw Error('请通过宿主读取本次局改的合成画面');
  const native=async directory=>run(await prepare({directory,id:q.composition??config?.id}));
  return doc?inCopy(root,doc,native):options.workspace?withCandidate(root,options.workspace,native):native(root);
}

// Use the exact staged sources and refinement, never apply proposals to inspect them.
export async function withCandidate(root,workspace,run){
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
  },[],sources);
}
