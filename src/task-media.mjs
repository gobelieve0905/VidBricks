import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {hash} from './files.mjs';
import {assetFile} from './content-project.mjs';
import {listMedia} from '../runtime/media-library.mjs';
import {mediaHints} from '../runtime/production-evidence.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {assetUrl} from '../runtime/src/scene.mjs';

// This is a file version, not a receipt for its decoded content. Refresh it
// for bound paths only, without loading a video into memory on every tool call.
function fileVersion(root,manifest,path){
  try{
    const file=assetFile(root,(manifest.publicDir??'public')+'/'+path);
    const stat=fs.lstatSync(file,{bigint:true});
    if(stat.isFile())return 'stat:'+hash([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('|'));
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
    const row={path,version:fileVersion(root,manifest,path),source,purpose,required,reference,referenceOnly,excluded,role};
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
// For other observed sources keep at most one digest per path in this task.
const checkedSources=new WeakMap();
export async function mediaRevisions(root,snapshot,ledger,revisions,signal,{sources,audio}){
  const cache=checkedSources.get(ledger)??new Map();
  checkedSources.set(ledger,cache);
  const {manifest}=snapshot.job;
  for(const path of new Set([...sources,...audio].map(row=>row.asset).filter(Boolean))){
    if(revisions.has(path))continue;
    signal?.throwIfAborted();
    const data=snapshot.assets.get(assetUrl(path))?.[1];
    if(data){
      revisions.set(path,hash(data));
      continue;
    }
    const version=fileVersion(root,manifest,path);
    if(!version)continue;
    if(cache.get(path)?.version===version){
      revisions.set(path,cache.get(path).revision);
      continue;
    }
    try{
      const file=assetFile(root,(manifest.publicDir??'public')+'/'+path);
      const digest=createHash('sha256');
      for await(const chunk of fs.createReadStream(file,{signal,flags:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)}))
        digest.update(chunk);
      if(fileVersion(root,manifest,path)!==version)continue;
      const revision=digest.digest('hex');
      cache.set(path,{version,revision});
      revisions.set(path,revision);
    }catch(error){
      signal?.throwIfAborted();
      if(['ENOENT','EACCES','EBUSY','EPERM','ELOOP'].includes(error.code))continue;
      if(fileVersion(root,manifest,path)===version)throw error;
    }
  }
  return revisions;
}
