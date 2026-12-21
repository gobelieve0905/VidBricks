// Legacy regression fixture only. Excluded from the application and npm package.
import {hash} from '../../src/files.mjs';

// Provider input is disposable. Never mutate Pi history, original references,
// tool output or images just requested by the author. Keep the complete latest
// tool batch. For older batches keep recent pixels under a rolling byte budget.
// All frame numbers, paths and digests remain available for re-reading.
export function mediaContext(payload,historyBytes=1024*1024,pins=[],pinBytes=8*1024*1024,api){
  const key=Array.isArray(payload.input)?'input':Array.isArray(payload.messages)?'messages':null;
  if(!key)return {payload,held:[],omitted:pins.map(pin=>pin.path)};
  const input=payload[key],copy=input.slice();
  let images=0,deferred=0,bytes=0,history=0,older=false;
  const seen=new Set(),digests=new Set();
  const lengths=new Set(pins.filter(p=>p.encodedDigest).map(p=>p.encodedLength));
  const body=data=>data.startsWith('data:')?data.slice(data.indexOf(',')+1):data;
  function blocks(list){
    let changed=false;
    const out=list.map(b=>{
      if(!b||typeof b!=='object')return b;
      if(b.type==='tool_result'&&Array.isArray(b.content)){
        const content=blocks(b.content);
        if(content!==b.content){changed=true;return {...b,content};}
      }
      const data=b.type==='input_image'||b.type==='image_url'?b.image_url?.url??b.image_url:b.type==='image'?b.source?.data:null;
      if(typeof data!=='string')return b;
      // New observations never consume the allowance for previous shots.
      const pixels=body(data);
      if(older&&(history+data.length>historyBytes||seen.has(pixels))){
        deferred++;changed=true;
        return {type:b.type==='input_image'?'input_text':'text',text:'[先前已返回的画面。按上文素材路径和帧号用 video_pick / video_frames 重新查看，附件用 video_image，工作文件用 video_workspace view。]'};
      }
      if(older)history+=data.length;
      if(lengths.has(pixels.length))digests.add(hash(pixels));
      seen.add(pixels);images++;bytes+=data.length;
      return b;
    });
    return changed?out:list;
  }
  for(let i=input.length-1;i>=0;i--){
    const m=input[i];
    if(!m||typeof m!=='object')continue;
    if(m.role==='assistant'||m.type==='function_call')older=true;
    const name=m.type==='function_call_output'?'output':'content';
    if(!Array.isArray(m[name]))continue;
    const value=blocks(m[name]);
    if(value!==m[name])copy[i]={...m,[name]:value};
  }
  // Pins live outside the model transcript. Reattach even after compaction.
  // Keep the ledger identity separate from delivery of a historic picture.
  const held=[],omitted=[],extra=[];
  const responses=key==='input',anthropic=!responses&&(api==='anthropic-messages'||
    !!payload.anthropic_version||!!payload.system||
    input.some(m=>m?.content?.some?.(b=>b?.type==='tool_result'||b?.source?.type==='base64')));
  const label=text=>({type:responses?'input_text':'text',text});
  for(const pin of pins){
    const {path,args,details,encodedDigest,encodedLength,mimeType}=pin;
    // A duplicate of the latest batch is already present, even when the
    // reserved pin budget is exhausted. Avoid encoding any omitted image.
    let duplicate=encodedDigest&&digests.has(encodedDigest);
    const overhead=!anthropic&&mimeType?('data:'+mimeType+';base64,').length:0;
    if(!duplicate&&encodedLength+overhead>pinBytes){omitted.push(path);continue;}
    const block=duplicate?undefined:pin.block;
    if(!duplicate)duplicate=seen.has(block.data);
    const data=duplicate?'':anthropic?block.data:'data:'+block.mimeType+';base64,'+block.data;
    if(!duplicate&&data.length>pinBytes){omitted.push(path);continue;}
    held.push(path);
    extra.push(label('已固定的历史快照，仅供对照 '+JSON.stringify({path,...args,revision:details?.revision})));
    if(duplicate)continue;
    extra.push(responses?{type:'input_image',image_url:data}:anthropic?
      {type:'image',source:{type:'base64',media_type:block.mimeType,data}}:
      {type:'image_url',image_url:{url:data}});
    images++;bytes+=data.length;pinBytes-=data.length;seen.add(block.data);
    if(encodedDigest)digests.add(encodedDigest);
  }
  if(omitted.length)extra.push(label('以下固定画面超出本次预算，未附加像素。用 video_workspace view 重看，或重新裁切固定 '+JSON.stringify(omitted)));
  if(extra.length)copy.push({role:'user',content:extra});
  return {payload:deferred||extra.length?{...payload,[key]:copy}:payload,images,deferred,bytes,held,omitted};
}
