// Count actual replies, not the number of tool definitions or mentions in text.
// This ledger lives in the host. The model cannot produce evidence by writing JSON.
import {hash} from './files.mjs';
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
export function evidenceLedger(){
  const sheets=new Map();
  const pictures=new Set(),sources=new Map(),drafts=new Map(),audio=new Map(),failed=new Set();
  const recent=new Map();
  // Compare only the same composite viewport and representation. A zoom,
  // an isolated layer or two encodings of the same frame cannot prove motion.
  function differentFrames(composition,revision,frames,accept=()=>true){
    const groups=new Map(),wanted=new Set(frames);
    for(const row of recent.values()){
      if(!row.full||row.composition!==composition||row.revision!==revision||!wanted.has(row.frame))continue;
      if(!groups.has(row.format))groups.set(row.format,new Map());
      groups.get(row.format).set(row.frame,row.digest);
    }
    for(const group of groups.values()){
      const ordered=[...group.keys()].sort((a,b)=>a-b);
      const differences=ordered.map((f,i)=>i>0&&group.get(f)!==group.get(ordered[i-1]));
      if(differences.some(Boolean)&&accept(ordered,differences))return true;
    }
    return false;
  }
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
    if(info.watch?.revision&&!isError)observe({type:'tool_execution_end',toolName:'video_frames',result:{content:r.content,details:info.watch}});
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
      if(info.clip&&r.content?.some(b=>b.type==='audio'))counts.clips++;
      counts.measurements++;
      const key=JSON.stringify([info.revision,info.asset,info.layer,info.from,info.to]);
      audio.set(key,{asset:info.asset,layer:info.layer,revision:info.revision,from:info.from,to:info.to,clip:!!info.clip});
    }
    if(!pictureTool(name))return;
    if(!images.length||!info.revision||!info.frames?.length){counts.frameErrors++;record(name,args,'',e.stage);return;}
    const records=info.asset?sources:drafts;
    const key=JSON.stringify([info.asset,info.composition,info.revision,info.layer,info.box,info.fps]);
    const row=records.get(key)??{asset:info.asset,composition:info.composition,revision:info.revision,layer:info.layer,
      box:info.box,...(info.box&&(info.box.x||info.box.y||info.box.width!==info.width||info.box.height!==info.height)?{cropped:true}:{}),clock:info.clock,fps:info.fps,frames:new Map()};
    for(const [i,f] of (info.frames??[]).entries()){
      if(!images[i]||!Number.isSafeInteger(f.frame))continue;
      const fingerprint=key+'#'+f.frame+'@'+f.seconds;
      counts.frameImages++;
      if(pictures.has(fingerprint))counts.repeatFrames++;
      else {pictures.add(fingerprint);counts.uniqueFrames++;}
      row.frames.set(f.seconds,f.frame);
    }
    if(row.frames.size)records.set(key,row);
  }
  const records=map=>[...map.values()].map(({frames,...row})=>({...row,frames:[...frames.values()]}));
  // Compare only actual returned pictures with the same viewport, clock and
  // layer. A byte match is a hint to inspect visibility, not a semantic verdict.
  function compare(result){
    const d=result.details;
    if(!d?.revision||d.asset||!d.composition||!d.frames?.length||!d.w||!d.h)return result;
    const images=result.content.filter(b=>b.type==='image'),matches=[];
    for(const [i,{frame}] of d.frames.entries()){
      if(!images[i]?.data||!Number.isSafeInteger(frame))continue;
      const key=JSON.stringify([d.composition,d.fps,frame,d.layer,d.box,d.w,d.h,images[i].mimeType]);
      const prior=recent.get(key),digest=hash(images[i].data);
      recent.delete(key);
      const full=!d.layer&&(!d.box||!d.box.x&&!d.box.y&&d.box.width===d.width&&d.box.height===d.height);
      recent.set(key,{digest,revision:d.revision,frame,composition:d.composition,full,format:[d.w,d.h,images[i].mimeType].join('/')});
      if(recent.size>512)recent.delete(recent.keys().next().value);
      if(prior&&prior.revision!==d.revision)
        matches.push({frame,previousRevision:prior.revision,identical:prior.digest===digest});
    }
    if(!matches.length)return result;
    const details={...d,comparison:matches,comparisonNote:'同帧、同区域与上次返回的图像字节对照。未见差异时可检查时段、遮挡和独显。'};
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
    for(const collection of [pictures,sources,drafts,sheets,audio,failed,plans,requests])collection.clear();
    for(const key of Object.keys(counts))counts[key]=0;
  }
  const diagnostics=()=>frameFailures.length?{frameFailures:frameFailures.slice()}:{};
  return {observe,counts,capture,sheetFrames:revision=>[...sheets.get(revision)??[]],differentFrames,recordPlan,subjects,reset,plan:id=>plans.get(id),plans,diagnostics,
    summary:()=>({counts:{...counts},sources:records(sources),drafts:records(drafts),audio:[...audio.values()],...diagnostics()})};
}
export function failureCause(name,r){
  const reason=r?.content?.find?.(x=>x.type==='text')?.text??'';
  if(pictureTool(name)&&/FRAME_SELECTOR_CONFLICT|请仅指定 frames|offsets 配合/.test(reason))return 'frame-selector';
  if(pictureTool(name)&&/invalid_type|类型错误|Invalid input|validation failed|too_small/.test(reason))return 'frame-schema#'+hash(JSON.stringify([name,Object.keys(r.details??{}),reason.slice(0,600)]));
  return name+'#'+hash(reason.replace(/\s+/g,' ').slice(0,512));
}
