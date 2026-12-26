import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {hash} from './files.mjs';
import {assetFile} from './content-project.mjs';
import {listMedia} from '../runtime/media-library.mjs';
import {mediaHints} from '../runtime/production-evidence.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {assetUrl} from '../runtime/src/scene.mjs';

// File copies can preserve every timestamp and overwrite an existing inode.
// Supplement a live binding's metadata with at most three 4 KiB reads. These
// bytes only invalidate stale views. They are never observation evidence.
const block=4096;
function probeFile(file,stat,digest){
  const size=Number(stat.size);
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{
    const opened=fs.fstatSync(fd,{bigint:true});
    if(!opened.isFile()||opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size!==stat.size)return false;
    const bytes=Buffer.allocUnsafe(Math.min(size,block*3));
    const offsets=size>bytes.length?[0,Math.floor((size-block)/2),size-block]:[0];
    const length=bytes.length/offsets.length;
    for(const [i,offset] of offsets.entries()){
      let n=0;
      while(n<length){
        const count=fs.readSync(fd,bytes,i*length+n,length-n,offset+n);
        if(!count)return false;
        n+=count;
      }
    }
    digest.update(bytes);
    return true;
  }finally{fs.closeSync(fd);}
}

// A listing alone must not open originals. Register the task object once per
// authoring session, independently of resets to the agent-supplied brief.
const liveTasks=new WeakSet();
export function trackTaskMedia(task){
  liveTasks.add(task);
  return task;
}

function fileVersion(root,manifest,path,live){
  try{
    const file=assetFile(root,(manifest.publicDir??'public')+'/'+path);
    const stat=fs.lstatSync(file,{bigint:true});
    if(!stat.isFile())return null;
    const stamp=[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('|');
    if(!live)return 'stat:'+hash(stamp);
    const digest=createHash('sha256').update(stamp+'|');
    return probeFile(file,stat,digest)?'file:'+digest.digest('hex'):null;
  }catch{/* Keep an unavailable binding visible, without following a link or substituting a namesake. */}
  return null;
}

function declarations(references,required,referenceOnly,excluded){
  const rows=new Map();
  for(const [purpose,paths] of [['reference',references],['required',required],['reference-only',referenceOnly],['excluded',excluded]]){
    for(const path of paths??[])if(typeof path==='string')rows.set(path,purpose);
  }
  return rows;
}

// Project a task without changing its original prompt, bindings or file order.
// Explicit user controls take precedence over a later author's selection.
export function taskMediaBindings(root,manifest,task,input={}){
  const live=liveTasks.has(task);
  const {userReferences,userRequired,userReferenceOnly,userExcluded}=task;
  const user=declarations(userReferences,userRequired,userReferenceOnly,userExcluded);
  const references=task.references??input.references?.map(r=>r.path);
  const all=declarations(references,task.required,task.referenceOnly,task.excluded);
  const paths=[...new Set([...all.keys(),...user.keys()])];
  if(!paths.length)return [];
  const refs=new Set([...references??[],...userReferences??[]]);
  const files=paths.map(path=>({path}));
  const hints=mediaHints(files,effectiveBrief(task),task.mentions);
  const currentAuthor=task.authorBrief&&(task.authorBriefStart??0)===(task.briefStart??0);
  const author=currentAuthor?mediaHints(files,task.authorBrief):new Map();
  const origins=!!(userReferences||userRequired||userReferenceOnly||userExcluded);
  const promptSource=task.declaredBy==='agent'?'agent':origins?'user':'unknown';
  const otherSource=origins||task.declaredBy==='agent'||!task.references&&input.references?'agent':'unknown';
  return paths.map(path=>{
    const selected=user.get(path);
    const purpose=selected&&selected!=='reference'?selected:all.get(path)??selected;
    const source=selected===purpose?'user':otherSource;
    const required=purpose==='required',referenceOnly=purpose==='reference-only',excluded=purpose==='excluded';
    const reference=!excluded&&(referenceOnly||refs.has(path));
    const promptHint=hints.get(path),hint=promptHint??author.get(path);
    const role=required?'required':excluded?'excluded':promptHint?.role??'reference';
    const version=fileVersion(root,manifest,path,live&&!excluded);
    const row={path,version,source,purpose,required,reference,referenceOnly,excluded,role};
    row.userRequired=required&&source==='user';
    if(required&&reference&&promptHint?.role)row.referenceRole=promptHint.role;
    if(hint){
      row.quote=hint.quote;
      row.hintSource=promptHint?promptSource:'agent';
      if(hint.purposeHint)row.purposeHint=hint.purposeHint;
    }
    return row;
  });
}

const unbound={reference:false,required:false,userRequired:false,referenceOnly:false,excluded:false,purpose:'unknown',source:'unknown'};

// A compiled inventory can also include generated audio that has never been
// published. Keep those entries and the original order when refreshing it.
export function refreshTaskFiles(root,manifest,task,input,existing){
  const bindings=new Map(taskMediaBindings(root,manifest,task,input).map(row=>[row.path,row]));
  if(!existing&&!bindings.size)return [];
  return (existing??listMedia(root,manifest,{fonts:true})).map(file=>{
    const active=bindings.get(file.path);
    if(!file.purpose||file.purpose==='unknown')return {...file,...active??unbound};
    const {role,referenceRole,quote,hintSource,purposeHint,version,...base}=file;
    const changed=active&&version!==active.version;
    return {...base,...active??unbound,...(changed?{compiledVersion:version}:{})};
  });
}

export function taskMedia(root,manifest,task,input={}){
  return refreshTaskFiles(root,manifest,task,input,listMedia(root,manifest,{fonts:true}));
}

// Observation receipts use content digests, never a stat stamp or basename.
// Reuse video checks and the immutable bytes prepared for this candidate.
// Other observed sources must be read in full on each review. Even an
// unchanged probe cannot prove that the rest of a large file is identical.
export async function mediaRevisions(root,snapshot,revisions,signal,{sources,audio}){
  const {manifest}=snapshot.job;
  for(const path of new Set([...sources,...audio].map(row=>row.asset).filter(Boolean))){
    if(revisions.has(path))continue;
    signal?.throwIfAborted();
    const data=snapshot.assets.get(assetUrl(path))?.[1];
    if(data){
      revisions.set(path,hash(data));
      continue;
    }
    const version=fileVersion(root,manifest,path,true);
    if(!version)continue;
    try{
      const file=assetFile(root,(manifest.publicDir??'public')+'/'+path);
      const digest=createHash('sha256');
      for await(const chunk of fs.createReadStream(file,{signal,flags:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)}))
        digest.update(chunk);
      if(fileVersion(root,manifest,path,true)!==version)continue;
      revisions.set(path,digest.digest('hex'));
    }catch(error){
      signal?.throwIfAborted();
      if(['ENOENT','EACCES','EBUSY','EPERM','ELOOP'].includes(error.code))continue;
      if(fileVersion(root,manifest,path,true)===version)throw error;
    }
  }
  return revisions;
}
