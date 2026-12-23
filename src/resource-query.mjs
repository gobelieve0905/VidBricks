import {z} from 'zod';
import {schema} from '../runtime/src/schema.mjs';
import {searchResources} from './resources.mjs';
import {reusePolicy} from '../runtime/resource-plan.mjs';
import {listMedia} from '../runtime/media-library.mjs';
export const resourceFields={
  query:z.string().optional(),kind:z.enum(['component','effect']).optional(),
  offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(80).optional(),
  queries:z.array(z.object({kind:z.enum(['component','effect','motion','audio']),query:z.string(),
    target:z.string().optional(),frame:z.number().int().nonnegative().optional(),strength:z.number().positive().optional(),
    material:z.string().optional(),style:z.string().optional(),duration:z.number().positive().optional(),
    avoid:z.union([z.string(),z.array(z.string())]).optional()}).strict()).min(1).optional()
};
// Portable resources use resourceId. Registered renderers use component,
// even when a new project's portable library is entirely empty.
function componentPage(manifest,{kind,query='',offset=0,limit=20}){
  const page=searchResources(manifest,{kind,query,offset,limit});
  if(kind==='effect')return page;
  const needle=query.trim().toLowerCase();
  const registered=[...schema(manifest).values()].filter(item=>item.name.toLowerCase().includes(needle));
  const start=Math.max(0,offset-page.total);
  const slots=Math.max(0,Math.min(80,limit)-page.items.length);
  for(const {name,version,props,content,cue} of registered.slice(start,start+slots)){
    page.items.push({kind:'component',source:'registered',component:name,version,props,content,...(cue?{audio:true}:{})});
  }
  page.total+=registered.length;
  return page;
}
// Resolve component/effect IDs locally, keeping mixed batches in request order.
// Motion/audio search uses a catalog, never sending a brief or project media.
export async function resourceQuery(root,manifest,args,{files,library,signal,brief}={}){
  const {queries,offset,limit}=args;
  if(!queries)return componentPage(manifest,args);
  if(!Array.isArray(queries)||!queries.length)throw Error('queries 需要至少一项');
  const results=[],totals=[],needs=[],indexes=[];
  for(const [i,q] of queries.entries()){
    if(!q||typeof q.query!=='string')throw Error('请指定资源类型 kind 和用途 query');
    if(q.kind==='component'||q.kind==='effect'){
      const page=componentPage(manifest,{kind:q.kind,query:q.query,offset,limit});
      results[i]=page.items;totals[i]=page.total;
    }else{
      if(q.kind!=='motion'&&q.kind!=='audio')throw Error('kind 请选择 component、effect、motion 或 audio');
      needs.push(q);indexes.push(i);
    }
  }
  let more;
  if(needs.length){
    const {localRows,searchCandidates}=await import('../runtime/resource-selection.mjs');
    const rows=localRows(manifest,typeof files==='function'?files():files??listMedia(root,manifest));
    const groups=new Map();
    for(const [i,need] of needs.entries()){
      const policy=reusePolicy(brief,need.kind);
      if(!groups.has(policy.reason))groups.set(policy.reason,{policy,items:[]});
      groups.get(policy.reason).items.push({need,index:indexes[i]});
    }
    const reasons=[];
    for(const {policy,items} of groups.values()){
      for(let i=0;i<items.length;i+=6){
        signal?.throwIfAborted();
        const chunk=items.slice(i,i+6);
        const batch=await searchCandidates(chunk.map(q=>q.need),policy.project?rows:[],policy.public?library:null,signal);
        for(const [j,list] of batch.results.entries()){
          const {index}=chunk[j];
          results[index]=list;totals[index]=list.length;
          if(policy.reason)reasons.push({index,reason:policy.reason});
        }
        if(policy.public)more??=batch.more;
      }
    }
    if(reasons.length)return {results,totals,more,restrictions:reasons};
  }
  return {results,totals,more};
}
