import {publicText} from '../src/agent-connection.mjs';

// Display records only. Never feed these back into the agent or replace a
// tool response, attachment, user request or native transcript with one.
const phases=new Set(['brief','commentary','reasoning','receiving','tool','nativeToolEnd','toolFinished','inspect','draftChanged','draftDiscarded','toolFailed','repeatObservation','compare','verified','retry','redirected','validate','render','reconnecting']);
const counts=['call','elapsedMs','references','samples','layers','animated','frames','assets','reasoning','characters'];
function displayRecord(event){
  if(!phases.has(event?.phase))return;
  const {phase,settings}=event;
  const item={phase};
  for(const key of counts)if(Number.isFinite(event[key]))item[key]=event[key];
  for(const key of ['tool','source','status','call']){
    if(typeof event[key]==='string')item[key]=publicText(event[key]).slice(0,150);
  }
  if(phase==='brief'&&settings){
    const {width,height,seconds,fps}=settings;
    if([width,height,seconds,fps].every(Number.isFinite))item.settings={width,height,seconds,fps};
  }
  if(phase==='inspect'&&Array.isArray(event.frames))item.frames=event.frames.slice(0,64).filter(Number.isSafeInteger);
  const text=phase==='commentary'?event.text:phase==='retry'?event.reason??event.text:undefined;
  if(typeof text==='string')item.text=publicText(text).slice(0,600);
  return item;
}

// Count the JSON brackets, commas and UTF-8 bytes once per change. Keep the
// opening step when possible and always make room for the latest status.
export function activityLog(){
  const rows=[],sizes=[];
  let bytes=2,previous;
  function remove(index){
    bytes-=sizes.splice(index,1)[0]+(rows.length>1?1:0);
    rows.splice(index,1);
  }
  function append(event){
    const item=displayRecord(event);
    if(!item)return false;
    const json=JSON.stringify(item);
    if(json===previous)return false;
    const size=Buffer.byteLength(json);
    if((item.phase==='receiving'||item.phase==='reasoning')&&rows.at(-1)?.phase===item.phase)remove(rows.length-1);
    while(rows.length&&(rows.length>=60||bytes+1+size>12000))remove(rows.length>1?1:0);
    bytes+=size+(rows.length?1:0);
    previous=json;
    rows.push(item);sizes.push(size);
    return true;
  }
  return {rows,append};
}
