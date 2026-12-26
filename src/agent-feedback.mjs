// Count actual replies, not the number of tool definitions or mentions in text.
// This ledger lives in the host. The model cannot produce evidence by writing JSON.
import {hash} from './files.mjs';
import {croppedView,frameEvidenceIndex} from './frame-evidence.mjs';
export const pictureTool=name=>name==='video_frames'||name==='video_pick';
export const checkTool=name=>name==='video_check'||name==='video_verify';
export const writeTool=name=>['write','edit','video_write','video_append','video_patch','video_compute','video_stage_file'].includes(name);
// Keep useful reproduction data even for an independent, sessionless review.
// No free text, file names, code, pixels or reasoning go into this record.
function frameFailure(tool,args,reason,stage){
  const code=/FRAME_SELECTOR_CONFLICT|请仅指定 frames|offsets 配合/.test(reason)?'selector':
    /裁剪|crop.*(bounds|range)/i.test(reason)?'crop':
    /超出时长|帧区间越界|没有更多帧/.test(reason)?'range':
    /不在当前|找不到图层|找不到事件|超出任务范围/.test(reason)?'scope':
    /类型错误|invalid_type|Invalid input|validation failed|too_small/i.test(reason)?'schema':
    /超时|timed out/i.test(reason)?'timeout':
    /解码|decode/i.test(reason)?'decode':
    /传输预算|单帧过大|请求过长/.test(reason)?'size':reason?'other':'empty';
  const selection={};
  const numbers=(target,source,keys)=>{
    for(const k of keys)if(Number.isFinite(source?.[k]))target[k]=source[k];
  };
  numbers(selection,args,['from','to','step','offset','fps','maxEdge']);
  for(const key of ['frames','seconds','offsets'])if(Array.isArray(args?.[key]))
    selection[key]=args[key].slice(0,12).filter(Number.isFinite);
  if(args?.crop)numbers(selection.crop={},args.crop,['x','y','width','height']);
  const source=args?.asset||args?.source&&args.source!=='draft'?'asset':args?.layer?'layer':'draft';
  return {tool,code,source,selection,...(stage==='audit'?{stage}:{}),cause:hash(reason).slice(0,12)};
}
export function evidenceLedger({maxFingerprints,trackChanges=true}={}){
  const sheets=new Map();
  const sources=new Map(),drafts=new Map(),audio=new Map(),failed=new Set();
  const recent=new Map();
  const evidence=frameEvidenceIndex(maxFingerprints);
  const differentFrames=(...args)=>evidence.inspect(...args).status==='changed';
  const requests=new Map(),frameFailures=[];
  function record(tool,args,reason,stage){
    const item=frameFailure(tool,args,reason,stage);
    frameFailures.push(item);
    if(frameFailures.length>24)frameFailures.shift();
  }
  const counts={frameRequests:0,frameErrors:0,frameImages:0,uniqueFrames:0,repeatFrames:0,
    toolErrors:0,repeatedErrors:0,calculations:0,clips:0,thumbnails:0,sheets:0,measurements:0,writes:0};
  function observe(e){
    if(e.type==='tool_execution_start'&&e.toolCallId&&pictureTool(e.toolName))requests.set(e.toolCallId,e.args);
    if(e.type!=='tool_execution_end')return;
    const {result:r={},isError}=e,info=r.details??{};
    if(info.watch?.revision&&info.watch.frames?.length&&!isError&&!r.isError){
      // afterWrite appends the watch reply after the original tool output.
      const content=r.content?.slice(-info.watch.frames.length);
      observe({type:'tool_execution_end',toolName:'video_frames',result:{content,details:info.watch}});
    }
    const frame=e.toolName==='video_image'||e.toolName==='video_workspace'&&info.captured;
    const name=frame?'video_frames':e.toolName;
    const args=requests.get(e.toolCallId)??e.args;
    requests.delete(e.toolCallId);
    const images=r.content?.filter?.(b=>b.type==='image')??[];
    if(pictureTool(name))counts.frameRequests++;
    if(isError||r.isError){
      counts.toolErrors++;
      if(pictureTool(name)){
        counts.frameErrors++;
        record(name,args,String(r.content?.find?.(b=>b.type==='text')?.text??''),e.stage);
      }
      const key=failureCause(name,r);
      if(failed.has(key))counts.repeatedErrors++;
      failed.add(key);return;
    }
    if(writeTool(name)&&info.written?.length||name==='studio_preview'&&r.candidate){counts.writes++;failed.clear();}
    if(checkTool(name)&&images.length){
      counts.sheets++;
      if(info.revision&&Array.isArray(info.frames)){
        const frames=sheets.get(info.revision)??new Set();
        for(const f of info.frames)if(Number.isSafeInteger(f))frames.add(f);
        sheets.set(info.revision,frames);
      }
    }
    if(e.toolName==='video_image'||name==='video_task')counts.thumbnails+=images.length;
    if(name==='video_compute'&&info.inspect||name==='video_run'&&info.code===0)counts.calculations++;
    if(name==='video_audio'&&(info.levels?.length||info.summary)){
      const clip=!!info.clip&&!!r.content?.some(b=>b.type==='audio'&&b.data);
      if(clip)counts.clips++;
      counts.measurements++;
      const unusable=info.final===false||info.status==='preview';
      const key=JSON.stringify([info.composition,info.revision,info.asset,info.layer,info.from,info.to,unusable]);
      audio.set(key,{composition:info.composition,asset:info.asset,layer:info.layer,revision:info.revision,
        from:info.from,to:info.to,clip:clip||!!audio.get(key)?.clip,...(unusable?{unusable:true}:{})});
    }
    if(!pictureTool(name))return;
    if(!images.length||!info.revision||!info.frames?.length){counts.frameErrors++;record(name,args,'',e.stage);return;}
    const invalid=trackChanges?evidence.record(info,images):undefined;
    const records=info.asset?sources:drafts,box=info.box??info.crop,cropped=croppedView(info);
    const key=JSON.stringify([info.asset,info.composition,info.revision,info.layer,box,cropped,info.clock,info.fps]);
    for(const [i,f] of (info.frames??[]).entries()){
      if(!images[i]||!Number.isSafeInteger(f.frame))continue;
      const unusable=info.final===false||info.status==='preview'||invalid?.has(i);
      const group=unusable?key+'#unusable':key;
      const row=records.get(group)??{asset:info.asset,composition:info.composition,revision:info.revision,layer:info.layer,
        box,...(cropped?{cropped:true}:{}),...(unusable?{unusable:true}:{}),clock:info.clock,fps:info.fps,frames:new Map()};
      // The source clock can return distinct requested instants for one frame.
      const fingerprint=f.seconds===undefined||f.seconds===f.frame/info.fps?f.frame:f.frame+'@'+f.seconds;
      counts.frameImages++;
      if(row.frames.has(fingerprint))counts.repeatFrames++;
      else counts.uniqueFrames++;
      row.frames.set(fingerprint,f.frame);
      records.set(group,row);
    }
  }
  const records=map=>[...map.values()].map(({frames,...row})=>({...row,frames:[...frames.values()]}));
  // Compare only actual returned pictures with the same viewport, clock and
  // layer. A byte match is a hint to inspect visibility, not a semantic verdict.
  function compare(result){
    const d=result.details;
    if(!d?.revision||d.asset||!d.composition||!d.frames?.length||!d.w||!d.h)return result;
    const images=result.content.filter(b=>b.type==='image'),matches=[];
    for(const [i,{frame}] of d.frames.entries()){
      if(typeof images[i]?.data!=='string'||!images[i].data||!Number.isSafeInteger(frame))continue;
      const key=JSON.stringify([d.composition,d.fps,d.clock,frame,d.layer,d.box??d.crop,d.width,d.height,d.w,d.h,images[i].mimeType]);
      const prior=recent.get(key),digest=hash(images[i].data);
      recent.delete(key);
      recent.set(key,{digest,revision:d.revision});
      if(recent.size>512)recent.delete(recent.keys().next().value);
      if(prior&&prior.revision!==d.revision)
        matches.push({frame,previousRevision:prior.revision,identical:prior.digest===digest});
    }
    if(!matches.length)return result;
    const details={...d,comparison:matches,comparisonNote:'同帧、同区域与上次返回的图像字节对照。编码不同也会导致字节差异。未见差异时可检查时段、遮挡和独显。'};
    return {...result,details,content:[{type:'text',text:JSON.stringify(details)},...images]};
  }
  async function capture(toolName,run,args){
    try{
      const result=await run();
      observe({type:'tool_execution_end',toolName,result,args});
      return pictureTool(toolName)&&!result.isError?compare(result):result;
    }catch(error){
      observe({type:'tool_execution_end',toolName,args,isError:true,result:{content:[{type:'text',text:error.message}]}});
      throw error;
    }
  }
  const plans=new Map();
  // Bind the declared independent subjects to the task, not a pixel revision.
  // Moving a layer invalidates render receipts, never the user's requirements.
  const recordPlan=(scene,ids,details={})=>plans.set(scene.id,{...details,ids});
  const subjects=scene=>{
    const plan=plans.get(scene.id);
    return plan?.ids??[];
  };
  function reset(){
    frameFailures.length=0;
    recent.clear();
    evidence.reset();
    for(const collection of [sources,drafts,sheets,audio,failed,plans,requests])collection.clear();
    for(const key of Object.keys(counts))counts[key]=0;
  }
  const diagnostics=()=>({...evidence.diagnostics(),...(frameFailures.length?{frameFailures:frameFailures.slice()}:{})});
  return {observe,counts,capture,sheetFrames:revision=>[...sheets.get(revision)??[]],differentFrames,recordPlan,subjects,reset,plan:id=>plans.get(id),plans,diagnostics,
    frameEvidence:evidence.inspect,frameEvidenceVersion:evidence.version,
    summary:()=>({counts:{...counts},sources:records(sources),drafts:records(drafts),audio:[...audio.values()],...diagnostics()})};
}
export function failureCause(name,r){
  const reason=r?.content?.find?.(x=>x.type==='text')?.text??'';
  if(pictureTool(name)&&/FRAME_SELECTOR_CONFLICT|请仅指定 frames|offsets 配合/.test(reason))return 'frame-selector';
  if(pictureTool(name)&&/invalid_type|类型错误|Invalid input|validation failed|too_small/.test(reason))return 'frame-schema#'+hash(JSON.stringify([name,Object.keys(r.details??{}),reason.slice(0,600)]));
  return name+'#'+hash(reason.replace(/\s+/g,' ').slice(0,512));
}
