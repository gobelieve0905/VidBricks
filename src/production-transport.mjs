import {z} from 'zod';
import {hash} from './files.mjs';
import {projectBytes,isProjectData} from './project-size.mjs';
import {scopedPage} from './creation-query.mjs';

// No partially received file can be rendered, reviewed or committed.
export const chunkField=z.object({offset:z.number().int().nonnegative(),last:z.boolean(),revision:z.string().optional()}).strict().optional();
export function receivePart(parts,{path,content,chunk,composition}){
  const key=JSON.stringify([composition,path]);
  if(typeof content!=='string')throw Error('分段写入需要 content');
  if(!chunk){parts.delete(key);return {content};}
  const {offset,last,revision}=chunk;
  const previous=offset?parts.get(key):undefined;
  if(offset&&(!previous||previous.text.length!==offset||previous.revision!==revision))
    throw Error('分段序号或版本已变化，请从 offset 0 重新发送');
  const text=(previous?.text??'')+content;
  const size=Buffer.byteLength(text);
  if(size>(isProjectData(path)?projectBytes:8*1024*1024))throw Error('文件超出容量');
  if(last){parts.delete(key);return {content:text};}
  let total=size;
  for(const [name,p] of parts)if(name!==key)total+=p.size;
  if(total>projectBytes)throw Error('请先完成其他文件分段写入');
  const next={text,size,revision:hash(text)};
  parts.set(key,next);
  return {receipt:{next:text.length,revision:next.revision,complete:false}};
}
export function compositionSummary(before,after){
  const prior=new Map((before?.objects??[]).map(n=>[n.id,JSON.stringify(n)]));
  const changed=after.objects.filter(n=>prior.get(n.id)!==JSON.stringify(n))
    .map(({id,name,component})=>({id,name,component}));
  const ids=new Set(after.objects.map(n=>n.id));
  const removed=[...prior.keys()].filter(id=>!ids.has(id));
  const meta=({objects,...rest}={})=>rest;
  return {changed,removed,compositionChanged:JSON.stringify(meta(before))!==JSON.stringify(meta(after)),
    orderChanged:JSON.stringify([...prior.keys()])!==JSON.stringify([...ids])};
}

export function proposalPage(root,text,page,state){
  const value=scopedPage(root,text,page);
  const header=value.match(/^Page (\d+) \/ (\d+)\n/);
  const count=header?Number(header[2]):1;
  if((page??1)>count||!value.slice(header?.[0].length??0))throw Error('提案页码超出范围');
  const key=hash(text);
  if(state.key!==key){state.key=key;state.seen=new Set();}
  state.seen.add(page??1);
  state.reviewed=state.seen.size===count;
  return value;
}
const finding=z.object({frames:z.array(z.number().int().nonnegative()),ids:z.array(z.string()).optional(),finding:z.string(),pass:z.boolean().nullable()}).strict();
export const reviewField=z.object({revision:z.string(),pass:z.boolean(),outcomes:z.array(finding).optional(),issues:z.array(z.string()).optional(),
  evidence:z.object({gameplay:finding,art:finding,motion:finding,creative:finding}).partial().strict().optional()}).strict();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const receipt=z.object({
  path:z.string().min(1),revision:digest,
  frames:z.array(z.number().int().nonnegative()).min(1).optional(),
  composition:z.string().min(1).optional(),motion:z.string().min(1).optional(),rhythm:z.string().min(1).optional(),
  nativeFrames:z.array(z.object({frame:z.number().int().nonnegative(),rgbaSha256:digest,
    crop:z.object({x:z.number().int().nonnegative(),y:z.number().int().nonnegative(),width:z.number().int().positive(),height:z.number().int().positive()}).strict().optional(),
    fps:z.number().positive().optional()}).strict()).min(1).optional()
}).strict();
export const auditFields={references:z.array(receipt).describe('External reference observations. Provide asset path, revision (SHA256 of source bytes), frames and composition/motion/rhythm notes, or nativeFrames with raw RGBA hashes for pixel verification.').optional(),
  section:z.enum(['summary','coverage','validation','delivery','quality','referenceEvidence']).optional(),
  background:z.boolean().optional(),ticket:z.string().optional(),waitMs:z.number().int().min(0).max(45000).optional(),review:reviewField.optional()};
export const shotFields={render:z.boolean().optional(),shot:z.number().int().positive().optional(),refresh:z.boolean().optional()};
export const waiting=job=>({content:[{type:'text',text:JSON.stringify({ticket:job.ticket,status:'running',progress:job.progress,next:'Poll the same tool with ticket only. Optional waitMs (up to 45000) waits locally for completion.'})}]});
export function runAudit(store,revision,query,signal,run){
  const reply=executeAudit(store,revision,query,signal,run);
  if(!query.section)return reply;
  return Promise.resolve(reply).then(value=>{
    const d=value?.details;
    if(!d||value.isError)return value;
    const details=query.section==='summary'?{revision:d.revision,coverage:d.coverage,quality:d.quality?.gates,
      delivery:d.delivery?.status,issues:d.delivery?.issues,warnings:d.validation?.warnings,next:d.next,performance:d.performance}:
      {revision:d.revision,performance:d.performance,[query.section]:d[query.section]??null};
    return {details,content:[{type:'text',text:JSON.stringify(details)}]};
  });
}
function executeAudit(store,revision,query,signal,run){
  if(query.waitMs!=null&&!query.ticket)throw Error('waitMs 只适用于检查记录轮询');
  if(query.ticket){
    const job=store.job;
    if(query.background||query.review||query.references||query.shot!==undefined||query.frames||query.render===false||query.composition&&query.composition!==job?.composition)
      throw Error('轮询时请仅传入同一次检查的 ticket');
    if(!job||job.ticket!==query.ticket||job.revision!==revision)throw Error('检查记录已过期，请重新检查');
    if(query.waitMs&&!job.done){
      return new Promise((resolve,reject)=>{
        const finish=()=>{
          clearTimeout(timer);
          signal?.removeEventListener('abort',finish);
          job.stop.signal.removeEventListener('abort',finish);
          job.waiters.delete(finish);
          if(signal?.aborted)return reject(signal.reason);
          if(job.stop.signal.aborted||store.job!==job)return reject(Error('检查记录已过期，请重新检查'));
          if(job.error)return reject(job.error);
          resolve(job.result??waiting(job));
        };
        const timer=setTimeout(finish,query.waitMs);
        job.waiters.add(finish);
        signal?.addEventListener('abort',finish,{once:true});
        job.stop.signal.addEventListener('abort',finish,{once:true});
        if(signal?.aborted||job.stop.signal.aborted)finish();
      });
    }
    if(job.error)throw job.error;
    return job.result??waiting(job);
  }
  if(query.shot&&query.review)throw Error('视觉复核需对完整场景进行');
  const key=hash(JSON.stringify([query.composition,query.shot,query.review,query.references,query.frames,query.render===false]));
  // A foreground retry during an identical background verification should
  // get its ticket back. Other previews can still run independently.
  if(!query.background){
    if(store.job&&!store.job.done&&!store.job.stop.signal.aborted&&store.job.revision===revision&&store.job.key===key)
      return waiting(store.job);
    return run(signal);
  }
  if(store.job&&!store.job.done&&!store.job.stop.signal.aborted){
    if(store.job.revision===revision){
      if(store.job.key!==key)throw Error('另一次检查正在运行，请等待后重新发起');
      return waiting(store.job);
    }
    store.job.stop.abort();
  }
  const job=store.job={ticket:crypto.randomUUID(),revision,key,composition:query.composition,stop:new AbortController(),waiters:new Set()};
  const update=(done,total)=>{if(!job.stop.signal.aborted)job.progress={phase:'controls',done,total};};
  Promise.resolve().then(()=>run(job.stop.signal,update)).then(result=>{job.result=result;},error=>{job.error=error;})
    .finally(()=>{job.done=true;for(const finish of job.waiters)finish();});
  return waiting(job);
}

// Applying a reviewed edit checks project integrity and drawing types only.
// Rendering, visual opinions and inferred creative goals stay opt-in.
export async function validateCandidate(directory,signal){
  signal?.throwIfAborted();
  const {checkDesktopProject}=await import('./migration.mjs');
  const {checkDrawings}=await import('./check-drawings.mjs');
  checkDesktopProject(directory);
  await checkDrawings(directory);
  signal?.throwIfAborted();
}
