import {randomUUID} from 'node:crypto';
import {hash} from './files.mjs';
import {studioTools,describeTools,guide} from './studio-tools.mjs';
import {draftRequest} from './app-hub.mjs';
import {draftState,releaseDraft,draftLedger} from './live-production.mjs';
import {windowLayerReply} from './layer-tools.mjs';
import {scopeFor} from '../runtime/src/guard.mjs';
import {stagedArt} from '../runtime/generated-art.mjs';
import {taskMedia} from './authoring-session.mjs';

const text=value=>({content:[{type:'text',text:typeof value==='string'?value:JSON.stringify(value)}]});
const validators=studioTools({bound:true});
export const taskTools=describeTools(validators);

export function matchProjectAssets(media=[],prompt=''){
  const briefText=String(prompt??'').normalize('NFKC').toLowerCase();
  const keywords=[...briefText.matchAll(/[a-z0-9][a-z0-9_-]{1,}|[\p{Script=Han}]{2,}/gu)]
    .map(m=>m[0]).filter(word=>!/^(?:this|that|with|from|the|and|for|use|need|make|create|video|please)$/i.test(word));
  const ranked=media.map((file,index)=>{
    const value=`${file.path??''} ${file.name??''}`.toLowerCase();
    let score=(file.reference||file.required)?10000:0;
    for(const word of keywords)if(value.includes(word))score+=100;
    return {file,index,score};
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score||a.index-b.index);
  return ranked.slice(0,120).map(row=>row.file)
    .map(file=>({path:file.path,kind:file.kind,reference:!!file.reference,required:!!file.required}));
}

// An advisory for the user only. Seeing the same bytes may be intentional.
// Never interrupt the client, edit its messages or send a "repair" turn.
function observations(report,counts){
  const observed=new Set();
  let repeated=0;
  return (name,result)=>{
    const images=result.content?.filter(b=>b.type==='image'&&b.data)??[];
    if(name==='studio_preview'||result.details?.written?.length){
      observed.clear();repeated=0;
    }
    if(!images.length)return;
    let novel=false;
    for(const img of images){
      const key=hash(img.data);
      if(!observed.has(key))novel=true;
      observed.add(key);
    }
    if(novel)repeated=0;
    else if(++repeated===3)report?.({phase:'repeatObservation',repeated});
    const details=result.details?.watch??result.details;
    const frames=details?.frames?.map(r=>r.frame)??[];
    report?.({phase:'inspect',samples:images.length,frames,counts:counts()});
    // The UI mirrors a picture actually requested by this client. It does
    // not capture an extra frame or send any new media to the model.
    const shown=images.at(-1);
    if(frames.length&&shown.data.length<=4000000)report?.({phase:'stagePreview',frames:[frames.at(-1)],
      source:details.asset??details.layer,mimeType:shown.mimeType,image:shown.data});
  };
}
export async function createAgentDraft({root,id,doc,frame=0,scope={kind:'all'},selection,choice={},signal,workspaceFile,
  readOnly=false,prompt,settings,autoSound,mentions=[],references=[],required=[],report,onDraft,sources=stagedArt(root,doc.manifest)}){
  const scene=doc.manifest.compositions.find(c=>c.id===id);
  if(!scene)throw Error('合成不存在');
  const resolved=scopeFor(scene,doc.values,scope,frame);
  if(!Number.isSafeInteger(frame)||frame<0||frame>=(scene.timing?.duration??scene.duration))throw Error('预览帧越界');
  const pinned=scope.kind==='shot'?{...scope,kind:'range',from:resolved.from,to:resolved.to}:
    scope.kind==='all'&&!scope.targets?{kind:'all'}:scope;
  const w={windowId:randomUUID(),pinned:true,workspaceFile,readOnly,scope:pinned,mentions,scoped:pinned.kind!=='all'||!!pinned.targets};
  const snap={...doc,composition:id,frame,selection:selection??scope.ids??scope.targets??[],choice,production:true,
    base:hash(JSON.stringify(doc)),version:1,generation:0,dirty:true,sources:sources?.size?[...sources]:undefined};
  const send=(method,args={},stop=signal)=>draftRequest(root,w,snap,{...args,method},stop);
  const base=await send('selection');
  const counts=()=>{
    const {writes,frameImages,toolErrors}=draftLedger(w).counts;
    return {writes,frameImages,toolErrors};
  };
  const observe=observations(report,counts);
  const brief={prompt,references,required,...autoSound===undefined?{}:{autoSound}};
  if(settings){
    const {width,height,fps,seconds}=settings;
    brief.settings={width,height,fps,seconds};
  }
  await send('video_begin',brief);
  const initial=draftState(w,id);
  // Pre-index the selected project's imported media before the native Agent
  // starts writing. This keeps the asset catalog inside the selected folder
  // and gives the Agent concrete candidates for intent-based reuse.
  const media=taskMedia(root,doc.manifest,{prompt,references,required});
  const assetCatalog={total:media.length,kinds:Object.fromEntries([...new Set(media.map(file=>file.kind).filter(Boolean))].map(kind=>[kind,media.filter(file=>file.kind===kind).length])),matches:matchProjectAssets(media,prompt)};
  report?.({phase:'assetsPreflight',total:assetCatalog.total,matches:assetCatalog.matches.length});
  function snapshot(){
    const {plan,metrics,partial}=draftState(w,id);
    const precision=w.proposal;
    const next=precision?.next??(w.stage?{manifest:w.stage.manifest,values:w.stage.values??snap.values}:undefined);
    return {next,metrics,partial,plan,revision:precision?.candidate??w.stage?.revision,
      scope:precision?.scope??pinned,changes:precision?.changes,affected:precision?.affected,
      sources:precision?.sources??plan?.sources??w.stage?.sources??sources,drawing:precision?.drawing,
      checked:!!(precision||w.stage)&&(precision??w.stage).verified===(precision?.candidate??w.stage?.revision)};
  }
  const context={composition:id,frame,selection:snap.selection,selectedLayers:base.selectedLayers,canvas:base.canvas,
    scope:pinned,revision:base.revision,...mentions.length?{mentions}:{},
    mode:readOnly?'consult':w.scoped?'selection':'composition',references,required,settings:initial.settings,
    assetCatalog};
  async function execute(name,input,stop=signal){
    const ledger=draftLedger(w);
    const previousErrors=ledger.counts.toolErrors;
    try{
      const response=await perform(name,input,stop);
      if(response.isError)failure(response);
      return response;
    }catch(error){
      if(!stop.aborted)failure({content:[{type:'text',text:error.message}]});
      throw error;
    }
    function failure(result){
      // Schema failures and preflight checks can precede the renderer's
      // own receipt. Count each failed tool call only once.
      if(previousErrors===ledger.counts.toolErrors)
        ledger.observe({type:'tool_execution_end',toolName:name,result,args:input,isError:true});
      report?.({phase:'toolFailed',tool:name,counts:counts()});
    }
  }
  async function perform(name,input,stop){
    stop.throwIfAborted();
    const schema=validators.get(name)?.schema;
    if(!schema)throw Error('未知制作工具');
    const args=schema.parse(input);
    if(args.composition&&args.composition!==id)throw Error('已绑定其他合成');
    report?.({phase:'tool',tool:name});
    if(name==='video_guide')report?.({phase:'skill',document:args.document??'skill'});
    const docText=guide(name,args);
    if(docText!==undefined)return text(docText);
    if(name==='studio_selection'){
      const {frame,canvas,selectedLayers,candidate}=await send('selection',{candidate:args.candidate??w.proposal?.candidate},stop);
      return text({...context,frame,canvas,selectedLayers,candidate,settings:draftState(w,id).settings,
        scope:w.scoped?w.proposal?.scope??pinned:pinned});
    }
    const previous=w.proposal?.candidate??w.stage?.revision;
    const checked=(w.proposal??w.stage)?.verified;
    let reply;
    if(name==='studio_preview'||name==='studio_layers'){
      const preview=name==='studio_preview';
      if(preview){
        if(readOnly)throw Error('当前为咨询模式，不接收修改');
        if(w.scoped)args.scope=w.proposal?.scope??pinned;
      }
      if(w.proposal&&!args.candidate)args.candidate=w.proposal.candidate;
      const data=await send(preview?'preview':'layers',args,stop);
      reply=windowLayerReply(data);
    }else{
      if(name==='video_begin'){
        // The editor already supplied the original user brief, never replace it
        // with a different task or a paraphrase from a tool call.
        if(!args.settings&&!args.references&&!args.required)return text(brief);
        Object.assign(args,{prompt,references:args.references??references,required:[...new Set([...required,...args.required??[]])]});
      }
      reply=await send(name,args,stop);
    }
    const revision=w.proposal?.candidate??w.stage?.revision;
    if(['video_write','video_append','video_patch','video_compute','video_stage_file'].includes(name)){
      const plan=draftState(w,id).plan;
      report?.({phase:'assetUsage',used:Array.isArray(plan?.assets)?plan.assets.length:0,candidates:assetCatalog.matches.length});
    }
    if(previous!==revision)report?.({phase:revision?'draftChanged':'draftDiscarded',tool:name,counts:counts()});
    if(previous!==revision||checked!==(w.proposal??w.stage)?.verified)await onDraft?.(snapshot());
    observe(name,reply);
    return reply;
  }
  return {catalog:taskTools,context,snapshot,execute,close:()=>releaseDraft(w)};
}
