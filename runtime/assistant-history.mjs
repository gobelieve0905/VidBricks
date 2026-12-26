import {recycleChat} from './chat-store.mjs';
import path from 'node:path';
import {saveJson} from '../src/files.mjs';
import {activeChats,creationLocks,localFolder,readLocal,checkDocument,sampleDocument} from './trial.mjs';
import {publicText} from '../src/agent-connection.mjs';
export {publicText};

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

function logFile(directory) {return path.join(localFolder(directory,'conversation'),'history.json');}
export function history(directory) {return readLocal(logFile(directory),[]);}
const belongs=(t,id,session)=>t.composition===id&&(t.session??'legacy')===session;
export function manageSession(directory,body,file){
  const {id,session,action}=body;
  if(activeChats.has(file)||creationLocks.has(file))throw Error('请在当前任务结束后管理会话');
  const turns=history(directory),matches=t=>belongs(t,id,session);
  if(!turns.some(matches))throw Error('会话不存在或已删除');
  if(action==='pinSession'||action==='archiveSession'){
    const prop=action==='pinSession'?'pinned':'archived';
    for(const turn of turns)if(matches(turn))turn[prop]=body.enabled===true;
    saveJson(logFile(directory),turns);
    return {ok:true};
  }
  if(action==='renameSession'){
    const title=typeof body.title==='string'?body.title.trim():'';
    if(!title||title.length>80||/[\x00-\x1F]/.test(title))throw Error('会话标题应为 1 到 80 个字符');
    for(const turn of turns)if(matches(turn))turn.sessionTitle=title;
    saveJson(logFile(directory),turns);
    return {title};
  }
  // Only the private checkpoint belongs to this chat. Shared project files
  // and independent restore snapshots may still be in use after an edit.
  if(action!=='deleteSession')throw Error('未知操作');
  const bytes=recycleChat(directory,id,session,file,turns.filter(matches),
    ()=>saveJson(logFile(directory),turns.filter(t=>!matches(t))));
  const next=turns.findLast(t=>t.composition===id&&!matches(t)&&!t.archived);
  return {deleted:true,checkpointBytes:bytes,nextSession:next?(next.session??'legacy'):undefined};
}
export function remember(directory,turn) {
  const turns=history(directory);
  const record={...turn,at:turn.piEntry?turn.at:Date.now()};
  const previous=turns.find(t=>belongs(t,turn.composition,turn.session??'legacy'));
  if(previous)for(const field of ['sessionTitle','pinned','archived'])if(previous[field]!=null)record[field]=previous[field];
  const index=turn.run?turns.findIndex(t=>t.run===turn.run):-1;
  if(index>=0){
    const prior=turns.splice(index,1)[0];
    if(turn.action==='generate'&&prior.action==='plan'){
      record.activity=[...(prior.activity??[]),{phase:'preview'}];
      record.durationMs=(prior.durationMs??0)+(turn.durationMs??0);
    }
    turns.push({...prior,...record});
  }
  else turns.push(record);
  saveJson(logFile(directory),turns);
}

export async function versionAction(ctx,body){
  const {directory,signal}=ctx;
  const {id,doc,action}=body;
  if(action==='versions'||action==='editVersion'){
    const {listVersions,editVersion,cleanupPending}=await import('./version-store.mjs');
    if(action==='editVersion')editVersion(directory,body.point,body.patch);
    return {items:listVersions(directory),pending:cleanupPending(directory)};
  }
  if(['versionUsage','cleanupVersion','resumeCleanup'].includes(action)){
    const {usage,cleanup,resumeCleanup}=await import('./version-usage.mjs');
    if(action==='versionUsage')return usage(directory,body.point);
    if(action==='resumeCleanup')resumeCleanup(directory);
    else cleanup(directory,body.point,body.token);
    return {items:(await import('./version-store.mjs')).listVersions(directory)};
  }
  if(action==='compareVersions'){
    const {compareVersions}=await import('./version-compare.mjs');
    return compareVersions(directory,body,signal);
  }
  if(action==='checkpoint'){
    checkDocument(directory,ctx.state,doc,id);
    const {captureVersion}=await import('./version-files.mjs');
    const protect=body.protect===true;
    if(protect&&body.restoredFrom)(await import('./version-restore.mjs')).verifyRestore(directory,body.restoredFrom);
    return {point:await captureVersion(directory,doc,{manual:body.manual,source:protect?'protect':'named',
      view:!protect&&body.choice?{id,choice:body.choice}:undefined,
      name:protect?'采用前 · '+id.slice(0,90):body.name?.trim()||'检查点',pinned:!protect&&body.pinned===true,signal})};
  }
}

export async function restorePreview({directory,signal,state},body,scene){
  const {id,doc,frame=0}=body;
  const {restoreDraft}=await import('./version-restore.mjs');
  const result=await restoreDraft(directory,body.snapshot,signal);
  const {next}=result;
  checkDocument(directory,state,next,id);
  const other=next.manifest.compositions.find(s=>s.id===id);
  const duration=s=>s.duration??s.timing.duration;
  const at=(s,seconds)=>Math.round(seconds*s.fps);
  const limit=Math.min(duration(scene)-1,Math.ceil((duration(other)-.5)*scene.fps/other.fps)-1);
  const start=Math.min(limit,frame)/scene.fps;
  const valid=t=>[scene,other].every(s=>at(s,t)>=0&&at(s,t)<duration(s));
  if(!Number.isSafeInteger(frame)||frame<0||!valid(start))throw Error('超出两版共同的时长，请从较早位置预览 / Outside the shared duration');
  const times=[start];
  if(body.motion===true){
    for(let i=1;i<6&&valid(start+i/6);i++)times.push(start+i/6);
  }
  const pairs=await Promise.all([doc,next].map((item,i)=>sampleDocument(directory,item,id,
    times.map(t=>at(i?other:scene,t)),signal,{check:i===1&&!!next.manifest.art})));
  const compare=pairs.map(row=>row[0]);
  if(body.motion===true)return {motion:pairs};
  return {...result,compare,changes:[{label:'恢复快照',after:body.snapshot}]};
}
