import {adDirection} from './video-guide.mjs';
import {deliveryIssue,designInfo} from './design-review.mjs';
import {differences} from './changes.mjs';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {hash} from './files.mjs';
import {studioTools,describeTools,guide} from './studio-tools.mjs';
import {draftRequest} from './app-hub.mjs';
import {draftState,releaseDraft,draftLedger,ensureDraft} from './live-production.mjs';
import {connectWorkspace} from './author-workspace.mjs';
import {authoring,briefFor} from './authoring-session.mjs';
import {windowLayerReply} from './layer-tools.mjs';
import {scopeFor,proposal} from '../runtime/src/guard.mjs';
import {stagedArt} from '../runtime/generated-art.mjs';
import {createTurnContext,updateTurnContext} from './turn-context.mjs';
import {registerTool} from './agent-tool-registry.mjs';
import {projectViewDefinitions,createProjectWorkspaceView} from './agent-workspace-view.mjs';

const text=value=>({content:[{type:'text',text:typeof value==='string'?value:JSON.stringify(value)}]});
const validators=studioTools({bound:true});
for(const [name,spec] of Object.entries(projectViewDefinitions))
  registerTool(validators,{name,description:spec.description,schema:spec.schema,readOnly:spec.readOnly,
    surfaces:['task','project'],permissions:['read']});
export const taskTools=describeTools(validators);

// The only host-owned payload shared by every Agent entry point. It contains
// user references and transport metadata, never a workflow or a tool order.
export function referencePacket({request='',context={},link,images=[],catalog={},skill='',profile}={}){
  return {
    schema:'vidbricks.reference.v1',
    request:String(request??''),
    context:{...context},
    channel:link?{ticket:link.ticket,command:link.command,transport:'VidBricks task channel'}:undefined,
    bridgeTools:Object.keys(catalog).sort(),
    skill:typeof skill==='string'&&skill.trim()?skill:undefined,
    profile,
    attachments:images.map(image=>({mimeType:image?.mimeType,bytes:image?.data?.length??0}))
  };
}
// Only the wire view changes. The task file, authorization checks and
// studio_selection retain the canonical, ordered TurnContext.
export function promptContext(context){
  const {selectedLayers:rows,...rest}=context;
  if(!Array.isArray(rows)||rows.length<2||context.selectedLayerTable)return context;
  const common={};
  for(const [key,value] of Object.entries(rows[0])){
    if(key!=='id'&&rows.every(row=>Object.hasOwn(row,key)&&isDeepStrictEqual(value,row[key])))common[key]=value;
  }
  const table={common,rows:rows.map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>!Object.hasOwn(common,key)))),
    decode:'Merge common into each row for selectedLayers in order. Full context: studio_selection.'};
  return Buffer.byteLength(JSON.stringify(table))<Buffer.byteLength(JSON.stringify(rows))?
    {...rest,selectedLayerTable:table}:context;
}
export function referencePrompt(packet,{resume=false}={}){
  return [
    packet.request,
    '【VidBricks 用户选择与批注上下文】',
    JSON.stringify({schema:packet.schema,context:promptContext(packet.context),channel:packet.channel,attachments:packet.attachments}),
    !resume&&packet.profile&&`【VidBricks 能力档案】\n${JSON.stringify(packet.profile)}`,
    packet.profile?.workspace?.projectCli?.status==='different'&&'工程附带的 CLI 与当前宿主实现不同。当前任务的工具以邀请通道 list 和 help 为准，旧 CLI 可用于复现原版工程。',
    packet.skill&&`【VidBricks 默认 Skill】\n${packet.skill}`,
    !resume&&packet.bridgeTools.includes('studio_selection')&&'当前草稿和素材可直接用本轮 VidBricks MCP（如 video_pick、video_verify），工具可延迟发现。只读终端优先用可用的 MCP，无需提权写文件。任务 CLI 可用 probe 实测队列，工具名前加 --files 返回单份 JSON 和按请求顺序的媒体路径、帧号、版本，--collect 自动续取。按返回索引查看，勿按目录时间推测。原生工具的参考观察可直接在 video_verify.references 补交。',
    `【VidBricks 工程资源视图】\nVidBricks · ${packet.channel?.command??''} list。${resume?'工具目录未变，按需用 list 或 help 查看':'可用工具名：'+packet.bridgeTools.join(', ')}。原生工具、已授权工程目录和任务工具均可自主使用。project_* 查看磁盘资源，video_* 和 studio_selection 读取编辑器当前草稿。资源不可见时必须返回诊断，不能凭空重建或静默替代。`,
    packet.bridgeTools.includes('studio_selection')&&'编辑器任务直接返回候选，由用户在编辑器应用。续改以当前草稿为准。仅确认应用时保留原候选，找不到时说明情况，勿重新创作。'
  ].filter(Boolean).join('\n\n');
}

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
  return ranked.map(row=>row.file)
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
    const frames=Array.isArray(details?.frames)?details.frames.map(r=>r?.frame??r).filter(Number.isSafeInteger):[];
    report?.({phase:'inspect',samples:images.length,frames,counts:counts()});
    // The UI mirrors a picture actually requested by this client. It does
    // not capture an extra frame or send any new media to the model.
    const shown=images.at(-1);
    if(frames.length&&shown.data.length<=4000000)report?.({phase:'stagePreview',frames:[frames.at(-1)],
      source:details.asset??details.layer,mimeType:shown.mimeType,image:shown.data});
  };
}
const cancelReview=text=>/(?:不必|不要|无需|不用|跳过|取消).{0,6}(?:审图|确认|设计稿|试听)|(?:skip|cancel) (?:the )?(?:approval|review)/i.test(text.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g,''));
function designRequested(prompt=''){
  const request=prompt.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g,'');
  return !cancelReview(request)&&
    /(?:先|等待|等我).{0,12}(?:审图|试听|看.{0,5}(?:稿|样)|设计稿|确认.{0,6}(?:再|后))|(?:approve|review) (?:the )?(?:design|preview) first/i.test(request);
}
export async function createAgentDraft({root,id,doc,frame=0,scope={kind:'all'},selection,choice={},signal,workspaceFile,library,
  readOnly=false,creation=false,prompt,settings,autoSound,reviewProfile,mentions=[],references=[],required=[],attachments=[],projectId,
  permissionProfile,report,onDraft,previewRevision,confirmDesign,requireDesignApproval=false,sources=stagedArt(root,doc.manifest)}){
  const scene=doc.manifest.compositions.find(c=>c.id===id);
  if(!scene)throw Error('合成不存在');
  const projectView=createProjectWorkspaceView({root,composition:id,taskScratchpad:workspaceFile?path.dirname(workspaceFile):null,agentCwd:root});
  const resolved=scopeFor(scene,doc.values,scope,frame);
  if(!Number.isSafeInteger(frame)||frame<0||frame>=(scene.timing?.duration??scene.duration))throw Error('预览帧越界');
  const pinned=scope.kind==='shot'?{...scope,kind:'range',from:resolved.from,to:resolved.to}:
    scope.kind==='all'&&!scope.targets?{kind:'all'}:scope;
  const w={windowId:randomUUID(),previewRevision,pinned:true,workspaceFile,readOnly,scope:pinned,mentions,scoped:pinned.kind!=='all'||!!pinned.targets};
  const snap={...doc,composition:id,frame,selection:selection??scope.ids??scope.targets??[],choice,production:true,
    base:hash(JSON.stringify(doc)),version:1,generation:0,dirty:true,sources:sources?.size?[...sources]:undefined};
  const send=(method,args={},stop=signal)=>draftRequest(root,w,snap,{...args,method},stop);
  // The host performs one read-only selection lookup for context. It does not
  // bind a brief or choose a production workflow before the Agent starts.
  const base=await send('selection');
  ensureDraft(w,snap,doc.manifest);
  const counts=()=>{
    const {writes,frameImages,toolErrors}=draftLedger(w).counts;
    return {writes,frameImages,toolErrors};
  };
  const observe=observations(report,counts);
  const current=base;
  function snapshot(){
    const {plan,metrics,partial}=draftState(w,id);
    const precision=w.proposal;
    const next=precision?.next??(w.stage?{manifest:w.stage.manifest,values:w.stage.values??snap.values}:undefined);
    const revision=precision?.candidate??w.stage?.revision;
    const issue=next&&deliveryIssue(task,plan,revision,{manual:true});
    const notice=!issue&&next&&deliveryIssue(task,plan,revision);
    const delivery=task.delivery?.revision===revision?task.delivery:undefined;
    return {next,metrics,partial,plan,revision,issue,
      coverage:delivery?.coverage,scopeNote:[notice,delivery?.scopeNote].filter(Boolean).join(' '),design:designInfo(task),output:delivery?.output,
      scope:precision?.scope??pinned,changes:precision?.changes,affected:precision?.affected,
      sources:precision?.sources??plan?.sources??w.stage?.sources??sources,drawing:precision?.drawing,
      checked:!issue&&!notice&&!!(precision||w.stage)&&(precision??w.stage).verified===(precision?.candidate??w.stage?.revision)};
  }
  const defaults={
    width:current.canvas.width,height:current.canvas.height,fps:current.canvas.fps,
    seconds:current.canvas.duration/current.canvas.fps
  };
  const resolvedSettings=settings??(creation&&!w.scoped&&!readOnly?briefFor({prompt},defaults):defaults);
  const canvasFor=settings=>settings?{...current.canvas,width:settings.width,height:settings.height,
    fps:settings.fps,duration:Math.round(settings.seconds*settings.fps)}:current.canvas;
  const canvas=canvasFor(resolvedSettings);
  let context=createTurnContext({projectId,composition:id,frame:current.frame??frame,selection:snap.selection,
    selectedLayers:current.selectedLayers,canvas,scope:pinned,revision:current.revision,mentions,
    references,required,attachments,settings:resolvedSettings,
    ...reviewProfile==='game-ad'?{reviewProfile,specialist:adDirection(prompt,{active:true})}:{},
    codeVideoPipelineFingerprint:projectView.codeVideoPipeline?.fingerprint,
    mode:readOnly?'consult':w.scoped?'selection':'composition',
    permissionProfile:permissionProfile??(readOnly?'consult':'controlled-authoring'),windowId:w.windowId});
  // Seed only the canonical task metadata. This is context, not a workflow
  // transition. The Agent may still call video_begin later, or never call it.
  // Keeping the brief and authorized media available to workspace scripts
  // prevents an optional bridge tool from silently losing user intent.
  const task=authoring(draftLedger(w),id);
  if(library!==undefined)task.library=library;
  if(!readOnly&&confirmDesign)task.confirmDesign=confirmDesign;
  if(!readOnly&&(requireDesignApproval||designRequested(prompt)))task.requireDesignApproval=true;
  Object.assign(task,{prompt:String(prompt??''),references:[...references],required:[...required],settings:resolvedSettings,
    casualAd:reviewProfile==='game-ad',initialSettings:resolvedSettings,...autoSound===undefined?{}:{autoSound}});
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
    const args=schema.parse(input??{});
    if(projectViewDefinitions[name])return text(projectView.execute(name,args));
    if(args.composition&&args.composition!==id)throw Error('已绑定其他合成');
    report?.({phase:'tool',tool:name});
    if(name==='video_guide')report?.({phase:'skill',document:args.document??'skill'});
    const docText=guide(name,args);
    if(docText!==undefined)return text(docText);
    if(name==='studio_selection'){
      const {frame,canvas,selectedLayers,candidate}=await send('selection',{candidate:args.candidate??w.proposal?.candidate},stop);
      const settings=draftState(w,id).settings??context.settings;
      context=updateTurnContext(context,{frame,canvas:canvasFor(settings)??canvas,selectedLayers,candidate,settings,
        revision:draftState(w,id).revision??context.revision,
        scope:w.scoped?w.proposal?.scope??pinned:pinned});
      return text(context);
    }
    const previous=w.proposal?.candidate??w.stage?.revision;
    const checked=(w.proposal??w.stage)?.verified,priorDelivery=task.delivery;
    let reply;
    if(name==='studio_preview'||name==='studio_layers'){
      const preview=name==='studio_preview';
      if(preview){
        if(readOnly)throw Error('当前为咨询模式，不接收修改');
        args.changesOnly??=true;
        if(w.scoped)args.scope=w.proposal?.scope??pinned;
      }
      if(w.proposal&&!args.candidate)args.candidate=w.proposal.candidate;
      if(!preview&&w.scoped&&pinned.kind==='selection'&&!args.query&&args.selectedOnly===undefined&&
         snap.selection.length){
        args.selectedOnly=true;
      }
      const data=await send(preview?'preview':'layers',args,stop);
      reply=windowLayerReply(data);
    }else{
      reply=await send(name,args,stop);
    }
    const revision=w.proposal?.candidate??w.stage?.revision;
    if(previous!==revision)report?.({phase:revision?'draftChanged':'draftDiscarded',tool:name,counts:counts()});
    if(previous!==revision||priorDelivery!==task.delivery||checked!==(w.proposal??w.stage)?.verified)await onDraft?.(snapshot());
    observe(name,reply);
    return reply;
  }
  function revise(message){
    task.prompt+='\n'+message;
    task.requirementRevision=(task.requirementRevision??0)+1;
    if(designRequested(message))task.requireDesignApproval=true;
    if(task.design){delete task.design;task.requireDesignApproval=true;}
    if(!requireDesignApproval&&cancelReview(message))task.requireDesignApproval=false;
    delete task.review;
    task.delivery={issue:'需求已更新，请按最新要求复核候选'};
    for(const candidate of [w.stage,w.proposal])if(candidate)delete candidate.verified;
  }
  // Reconstruct an ordinary editor proposal from native refinement writes.
  // The complete document must round-trip. Unsupported changes never ride
  // along with an otherwise authorized edit.
  function fromFiles(next,registry,merge){
    const base=snapshot();
    const pending=issue=>({...base,next,previewOnly:true,checked:false,issue});
    const reason=deliveryIssue(task,null,hash(JSON.stringify(next)));
    if(reason||readOnly||base.partial||base.next&&!merge||task.required?.length||task.references?.length||
       !registry||!isDeepStrictEqual(doc.manifest,next.manifest))
      return pending(reason??'原生文件修改需复核素材、范围或依赖，仅可预览。');
    const ops=[],layer=new Map();
    const field=(target,key,value)=>{
      if(!layer.has(target))layer.set(target,{});
      layer.get(target)[key]=value;
    };
    for(const {path:[group,key,property,target,attr,...rest],value,remove} of differences(doc.values,next.values)){
      if(group==='positions'&&!property)ops.push({op:'position',id:key,value:remove?[0,0]:value});
      else if(group==='scales'&&!property)ops.push({op:'scale',id:key,value:remove?100:value});
      else if(['scalesX','scalesY'].includes(group)&&!property&&!remove){
        // A uniform operation already writes both axes. Replaying the
        // derived entries as separate edits can undo or duplicate it.
        if(value!==next.values.scales?.[key]||value===doc.values.scales?.[key])
          field(key,group==='scalesX'?'scaleX':'scaleY',value);
      }
      else if(group==='content'&&['asset','color','text'].includes(property)&&!target)
        ops.push({op:property,id:key,value:remove?null:value});
      else if(group==='layers'&&key===id&&property==='edits'&&target&&attr&&!rest.length&&!remove&&
        !['locked','protect','deleted','parentId','source','__proto__','constructor','prototype'].includes(attr))field(target,attr,value);
      else return pending('原生文件中含未能独立验证的字段，仅可预览。');
    }
    for(const [id,value] of layer)ops.push({op:'layer',id,value});
    try{
      const checked=proposal(registry,doc,id,frame,pinned,ops);
      if(!checked.next||!isDeepStrictEqual(checked.next,next))
        return pending('原生修改与授权范围或编辑器的实际结果不一致，仅可预览。');
      if(base.next){
        const combined=merge(id,doc,base.next,next);
        const replay=proposal(registry,base.next,id,frame,pinned,ops);
        if(!isDeepStrictEqual(combined,replay.next))return pending('两份提案不能独立重放，原生文件另存待核对。');
        return {...base,next:combined,output:undefined,revision:hash(JSON.stringify(combined)),checked:false,revalidated:true,
          changes:[...base.changes??[],...replay.changes],affected:base.affected&&[...new Set([...base.affected,...replay.affected])]};
      }
      return {...base,...checked,checked:false,revalidated:true};
    }catch(error){return pending(error.message);}
  }
  const connectCopy=copy=>connectWorkspace({owner:task,root,workspaceFile},copy,report);
  return {catalog:taskTools,context,revise,fromFiles,connectCopy,currentContext:()=>context,snapshot,execute,close:()=>releaseDraft(w)};
}
