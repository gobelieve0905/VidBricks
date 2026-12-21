// Provider input is disposable. Never mutate Pi history, original references,
// tool output or images just requested by the author. Keep the complete latest
// tool batch. For older batches keep recent pixels under a rolling byte budget.
// All frame numbers, paths and digests remain available for re-reading.
export function mediaContext(payload,historyBytes=1024*1024){
  const key=Array.isArray(payload.input)?'input':Array.isArray(payload.messages)?'messages':null;
  if(!key)return {payload};
  const input=payload[key],copy=input.slice();
  let images=0,deferred=0,bytes=0,history=0,older=false;
  const seen=new Set();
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
      if(older&&(history+data.length>historyBytes||seen.has(data))){
        deferred++;changed=true;
        return {type:b.type==='input_image'?'input_text':'text',text:'[先前已返回的画面。按上文素材路径和帧号用 video_pick / video_frames 重新查看，附件用 video_image，工作文件用 video_workspace view。]'};
      }
      if(older)history+=data.length;
      seen.add(data);images++;bytes+=data.length;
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
  return {payload:deferred?{...payload,[key]:copy}:payload,images,deferred,bytes};
}
