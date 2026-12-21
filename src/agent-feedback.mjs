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
  const pictures=new Set(),sources=new Map(),drafts=new Map(),audio=new Map(),failed=new Set();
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
    const name=e.toolName==='video_workspace'&&info.captured?'video_frames':e.toolName;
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
    if(writeTool(name)&&info.written?.length){counts.writes++;failed.clear();}
    if(checkTool(name)&&images.length)counts.sheets++;
    if(name==='video_image'||name==='video_task')counts.thumbnails+=images.length;
    if(name==='video_compute'&&info.inspect||name==='video_run'&&info.code===0)counts.calculations++;
    if(name==='video_audio'&&info.levels?.length){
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
      box:info.box,clock:info.clock,fps:info.fps,frames:new Map()};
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
  async function capture(toolName,run,args){
    try{
      const result=await run();
      observe({type:'tool_execution_end',toolName,result,args});
      return result;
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
    for(const collection of [pictures,sources,drafts,audio,failed,plans,requests])collection.clear();
    for(const key of Object.keys(counts))counts[key]=0;
  }
  const diagnostics=()=>frameFailures.length?{frameFailures:frameFailures.slice()}:{};
  return {observe,counts,capture,recordPlan,subjects,reset,plan:id=>plans.get(id),plans,diagnostics,
    summary:()=>({counts:{...counts},sources:records(sources),drafts:records(drafts),audio:[...audio.values()],...diagnostics()})};
}
export function failureCause(name,r){
  const reason=r?.content?.find?.(x=>x.type==='text')?.text??'';
  if(pictureTool(name)&&/FRAME_SELECTOR_CONFLICT|请仅指定 frames|offsets 配合/.test(reason))return 'frame-selector';
  if(pictureTool(name)&&/invalid_type|类型错误|Invalid input|validation failed|too_small/.test(reason))return 'frame-schema#'+hash(JSON.stringify([name,Object.keys(r.details??{}),reason.slice(0,600)]));
  return name+'#'+hash(reason.replace(/\s+/g,' ').slice(0,512));
}
// Different assets are not a remedy for a selector error. Different actual
// decode failures, however, must not suppress useful exploration.
export function toolGuard({author=false}={}){
  let consecutive;
  const failures=new Map(),started=new Map();
  const handle=e=>{
    const {toolName:name,toolCallId:id,result:r={}}=e;
    if(e.type==='tool_execution_start'){if(id)started.set(id,e.args);return;}
    if(e.type!=='tool_execution_end')return;
    const args=started.get(id)??e.args;
    started.delete(id);
    // A changed argument or an intervening successful result is a new
    // attempt by the author. Never pool distinct frame choices or crops.
    if(author&&!e.isError&&!r.isError){consecutive=undefined;failures.clear();}
    if(!author&&checkTool(name))return; // Legacy stages have a separate revision guard.
    if(!e.isError&&!r.isError){
      if(writeTool(name)&&r.details?.written?.length)failures.clear();
      else if(pictureTool(name)&&r.content?.some(b=>b.type==='image'))failures.delete('frames');
      else failures.delete(name);
      return;
    }
    const bucket=pictureTool(name)?'frames':name;
    const cause=failureCause(name,r);
    const key=!author&&cause==='frame-selector'?cause:cause+'#'+hash(JSON.stringify([name,args??{}]));
    if(author&&key!==consecutive){failures.clear();consecutive=key;}
    const group=failures.get(bucket)??new Map();
    failures.set(bucket,group);
    const n=(group.get(key)??0)+1;
    group.set(key,n);
    const reason=String(r.content?.find?.(x=>x.type==='text')?.text??'').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,190);
    return {n,reason,stop:n>=4,message:name+' 同类错误已重复 '+n+' 次。'+reason};
  };
  handle.reset=()=>{failures.clear();started.clear();consecutive=undefined;};
  return handle;
}
