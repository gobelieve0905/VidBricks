import {observationTools} from './agent-observe.mjs';

// A watch is an author's choice of samples. It is always disposable and
// never a substitute for the final candidate's validation.
const active=new WeakMap();
export function watch(owner,args){
  if(!['watch','unwatch'].includes(args.action))return;
  if(args.action==='unwatch')active.delete(owner);
  else{
    if(!args.frames?.length)throw Error('请用 frames 指定希望连续观察的帧号');
    const {frames,crop,layer,maxEdge=720}=args;
    active.set(owner,observationTools.video_frames.schema.parse({frames,crop,layer,maxEdge}));
  }
  const data={watch:active.get(owner)??null};
  return {content:[{type:'text',text:JSON.stringify(data)}],details:data};
}
export const watching=owner=>active.get(owner);
export async function afterWrite(owner,result,capture,signal){
  const query=watching(owner);
  if(!query||result?.isError||!result?.details?.written?.length||result.details.inspect)return result;
  try{
    const view=await capture(query);
    if(view.isError)throw Error(view.content[0].text);
    return {...result,details:{...result.details,watch:view.details},content:[...result.content,...view.content]};
  }catch(error){
    signal?.throwIfAborted();
    // Partial code remains editable after an unsuccessful preview.
    return {...result,content:[...result.content,{type:'text',text:'已暂存，本版预览未就绪 · '+error.message.slice(0,500)}]};
  }
}
