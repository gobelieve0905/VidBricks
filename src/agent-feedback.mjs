// Count actual replies, not the number of tool definitions or mentions in text.
// This ledger lives in the host. The model cannot produce evidence by writing JSON.
import {hash} from './files.mjs';
export const pictureTool=name=>name==='video_frames'||name==='video_pick';
export const checkTool=name=>name==='video_check'||name==='video_verify';
export const writeTool=name=>['write','edit','video_write','video_append','video_patch','video_compute'].includes(name);
export function evidenceLedger(){
  const pictures=new Set(),sources=new Map(),drafts=new Map(),audio=new Map(),failed=new Set();
  const counts={frameRequests:0,frameErrors:0,frameImages:0,uniqueFrames:0,repeatFrames:0,
    toolErrors:0,repeatedErrors:0,calculations:0,clips:0,thumbnails:0,sheets:0,measurements:0,writes:0};
  function observe(e){
    if(e.type!=='tool_execution_end')return;
    const {toolName:name,result:r={},isError}=e,info=r.details??{};
    const images=r.content?.filter?.(b=>b.type==='image')??[];
    if(pictureTool(name))counts.frameRequests++;
    if(isError||r.isError){
      counts.toolErrors++;
      if(pictureTool(name))counts.frameErrors++;
      const key=failureCause(name,r);
      if(failed.has(key))counts.repeatedErrors++;
      failed.add(key);return;
    }
    if(writeTool(name)&&info.written?.length){counts.writes++;failed.clear();}
    if(checkTool(name)&&images.length)counts.sheets++;
    if(name==='video_image'||name==='video_task')counts.thumbnails+=images.length;
    if(name==='video_compute'&&info.inspect)counts.calculations++;
    if(name==='video_audio'&&info.levels?.length){
      if(info.clip&&r.content?.some(b=>b.type==='audio'))counts.clips++;
      counts.measurements++;
      const key=JSON.stringify([info.revision,info.asset,info.layer,info.from,info.to]);
      audio.set(key,{asset:info.asset,layer:info.layer,revision:info.revision,from:info.from,to:info.to,clip:!!info.clip});
    }
    if(!pictureTool(name))return;
    if(!images.length||!info.revision||!info.frames?.length){counts.frameErrors++;return;}
    const records=info.asset?sources:drafts;
    const key=JSON.stringify([info.asset,info.composition,info.revision,info.layer,info.box,info.fps]);
    const row=records.get(key)??{asset:info.asset,composition:info.composition,revision:info.revision,layer:info.layer,
      box:info.box,clock:info.clock,fps:info.fps,frames:new Map()};
    for(const [i,f] of (info.frames??[]).entries()){
      if(!images[i]||!Number.isSafeInteger(f.frame))continue;
      const fingerprint=key+'#'+f.frame+'@'+f.seconds+'#'+hash(images[i].data);
      counts.frameImages++;
      if(pictures.has(fingerprint))counts.repeatFrames++;
      else {pictures.add(fingerprint);counts.uniqueFrames++;}
      row.frames.set(f.seconds,f.frame);
    }
    if(row.frames.size)records.set(key,row);
  }
  const records=map=>[...map.values()].map(({frames,...row})=>({...row,frames:[...frames.values()]}));
  async function capture(toolName,run){
    try{
      const result=await run();
      observe({type:'tool_execution_end',toolName,result});
      return result;
    }catch(error){
      observe({type:'tool_execution_end',toolName,isError:true,result:{content:[{type:'text',text:error.message}]}});
      throw error;
    }
  }
  const plans=new Map();
  const recordPlan=(scene,ids)=>plans.set(scene.id,{revision:hash(JSON.stringify(scene)),ids});
  const subjects=scene=>{
    const plan=plans.get(scene.id);
    return plan&&plan.revision===hash(JSON.stringify(scene))?plan.ids:[];
  };
  return {observe,counts,capture,recordPlan,subjects,summary:()=>({counts:{...counts},sources:records(sources),drafts:records(drafts),audio:[...audio.values()]})};
}
export function failureCause(name,r){
  const reason=r?.content?.find?.(x=>x.type==='text')?.text??'';
  if(pictureTool(name)&&/FRAME_SELECTOR_CONFLICT|请仅指定 frames|offsets 配合/.test(reason))return 'frame-selector';
  if(pictureTool(name)&&/invalid_type|类型错误|Invalid input|validation failed|too_small/.test(reason))return 'frame-schema';
  return name+'#'+hash(reason.replace(/\s+/g,' ').slice(0,512));
}
// Different assets are not a remedy for a selector error. Different actual
// decode failures, however, must not suppress useful exploration.
export function toolGuard(){
  const failures=new Map(),started=new Map();
  const handle=e=>{
    const {toolName:name,toolCallId:id,result:r={}}=e;
    if(e.type==='tool_execution_start'){if(id)started.set(id,e.args);return;}
    if(e.type!=='tool_execution_end')return;
    const args=started.get(id)??e.args;
    started.delete(id);
    if(checkTool(name))return; // The control probe has its own revision guard.
    if(!e.isError&&!r.isError){
      if(writeTool(name)&&r.details?.written?.length)failures.clear();
      else if(pictureTool(name)&&r.content?.some(b=>b.type==='image'))failures.delete('frames');
      else failures.delete(name);
      return;
    }
    const bucket=pictureTool(name)?'frames':name;
    const cause=failureCause(name,r);
    const key=cause.startsWith('frame-')?cause:cause+'#'+hash(JSON.stringify(args??{}));
    const group=failures.get(bucket)??new Map();
    failures.set(bucket,group);
    const n=(group.get(key)??0)+1;
    group.set(key,n);
    const reason=String(r.content?.find?.(x=>x.type==='text')?.text??'').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,190);
    return {n,reason,stop:n>=4,message:name+' 同类错误已重复 '+n+' 次。'+reason};
  };
  handle.reset=()=>{failures.clear();started.clear();};
  return handle;
}
