// Transport-independent schema. All clients use this implementation.
import {z} from 'zod';

const index=z.number().int().nonnegative(), positive=index.positive();
// Explicit null in a nullable optional field means omitted. Never coerce an
// empty asset path to a draft, or choose between two different frame lists.
const paging={limit:positive.nullish(),ifRevision:z.string().min(1).nullish()};
const common={ifRevision:paging.ifRevision,composition:z.string().nullish(),asset:z.string().min(1).nullish(),layer:z.string().nullish(),
  fps:z.number().positive().max(1000).nullish(),from:index.nullish(),to:positive.nullish()};
export const observationTools={
  video_pick:{schema:z.object({...paging,maxEdge:positive.nullish(),source:z.string().min(1),frames:z.array(index).min(1),offset:index.nullish()}),
    description:'Read exactly the specified absolute frames. Source is a listed asset path or "draft" for the current composition, frames is an array of zero-based frame numbers. For a still image use [0]. Optional limit for a client page, maxEdge defaults to 720px (video previews use JPEG, video_frames uses lossless PNG), repeat with the same frames and offset=next until complete. For full resolution, seconds, crop or solo layers use video_frames.'},
  video_frames:{schema:z.object({...common,...paging,frames:z.array(index).min(1).nullish(),seconds:z.array(z.number().nonnegative()).min(1).nullish(),
    step:positive.nullish(),event:z.string().nullish(),offsets:z.array(z.number().int()).min(1).nullish(),
    crop:z.object({x:index,y:index,width:positive,height:positive}).nullish(),maxEdge:positive.nullish(),offset:index.nullish()}),
    description:'Omit unused fields. Choose exactly ONE selector. For simple frame lists prefer video_pick. See any frames of the current composition or an allowed asset path. Use frames:[105], seconds:[1.2,3], from/to (exclusive) with step, or event ID with offsets. Select layer to isolate. Default original pixels, optional crop before maxEdge scaling. MP4 uses presentation order when available; otherwise project fps. Set fps to override, or seconds for timestamps. No selector gives overview and duration. Optional limit adapts to client capacity. Continue with offset=next and ifRevision=revision. Read-only, independent of validation.'},
  video_audio:{schema:z.object({...common,wav:z.boolean().nullish(),summary:z.boolean().nullish()}),
    description:'Measure actual per-frame stereo peak, RMS and clipping of the mix, solo layer or project audio/video asset over [from,to). A short asset ends at availableTo with truncated:true. Continue at next. Use summary:true without wav for peak, RMS and clipping over the entire requested interval. MCP supports wav:true to hear a clip. Measurements alone cannot establish listening quality.'}
};
export function pickQuery({source,frames,offset,limit,ifRevision,maxEdge}){
  return {frames,...limit?{limit}:{},...ifRevision?{ifRevision}:{},...(offset==null?{}:{offset}),maxEdge:maxEdge??720,...(source==='draft'?{}:{asset:source})};
}
export function observationQuery(name,input){
  const args=Object.fromEntries(Object.entries(input).filter(([,v])=>v!=null));
  if(name==='video_frames'){
    const selectors=['frames','seconds','event'].filter(key=>args[key]);
    if(args.from!==undefined||args.to!==undefined)selectors.push('from/to');
    const orphan=args.offsets&&!args.event||args.step&&!selectors.includes('from/to');
    if(selectors.length>1||orphan){
      const tip=args.frames?'video_pick('+JSON.stringify({source:args.asset||'draft',frames:args.frames.slice(0,12)})+')':
        'video_frames('+JSON.stringify({asset:args.asset,seconds:args.seconds?.slice(0,12)??[0]})+')';
      throw Error('FRAME_SELECTOR_CONFLICT 选帧方式冲突 '+selectors.join(' + ')+
        '。只传一种。offsets 仅搭配 event，step 仅搭配 from/to。若按'+(args.frames?'帧号':'秒数')+'，改用 '+tip+'。不要重复原参数。');
    }
  }
  return args;
}
export async function observe(root,name,args,signal,options){
  if(name==='video_pick'){
    const {composition,...input}=args;
    const {observeProject}=await import('../runtime/observations.mjs');
    return observeProject(root,'video_frames',{composition,preview:true,...pickQuery(observationTools.video_pick.schema.strict().parse(input))},signal,options);
  }
  const spec=observationTools[name];
  const {observeProject}=await import('../runtime/observations.mjs');
  return observeProject(root,name,observationQuery(name,spec.schema.strict().parse(args)),signal,options);
}
