import fs from 'node:fs';
import {agentOptions} from '../src/agents.mjs';
import {imageBlock} from '../src/agent-delivery.mjs';
import {replyImages} from '../src/agent-reply-images.mjs';
import {rasterType} from '../src/image-type.mjs';
import {createWithAgent} from '../src/agent-task.mjs';
import {resolveAgentRequestMode} from '../src/decomposition-request.mjs';
import {checkDraftOutput} from '../src/design-review.mjs';
import {bindingPath} from '../src/agent-sessions.mjs';
import {hash,readJson,saveJson} from '../src/files.mjs';
import {checkDocument,sampleDocument,captureBaseline} from './trial.mjs';
import {same,patch,differences} from '../src/changes.mjs';
import {propertyChanges,handoffReview} from './src/manual-edits.mjs';
import {rememberArt,drawingBundle} from './generated-art.mjs';
import {draftSounds,stageSounds} from './staged-sound.mjs';
import {editLayers} from '../src/layers.mjs';
import {scopeFor} from './src/guard.mjs';

const stateFile=(directory,id,session)=>bindingPath(directory,id,session??'legacy')+'.draft';
const digest=doc=>hash(JSON.stringify([doc.manifest,doc.values]));
const mentionFields=['type','name','path','token','id','from','to','detail','ids','component','kind','referenceOnly','purpose'];
export function mentionPacket(references=[]){
  return (Array.isArray(references)?references:[]).map(reference=>Object.fromEntries(
    mentionFields.filter(key=>reference?.[key]!==undefined).map(key=>[key,reference[key]])
  ));
}
export function hasAgentDraft(directory,id,session,pending=false){
  return !!id&&!!session&&fs.existsSync(stateFile(directory,id,session)+(pending?'.pending':''));
}
export function clearAgentDraft(directory,id,session){
  fs.rmSync(stateFile(directory,id,session),{force:true});
  fs.rmSync(stateFile(directory,id,session)+'.pending',{force:true});
}
function identity(directory,id,doc){
  return {revision:digest(doc),resources:captureBaseline(directory,{id,doc}).resources};
}
export function observationLoop(turns){
  if(turns===undefined||turns===null)return;
  if(!Number.isSafeInteger(turns)||turns<1)throw Error('多轮观察次数无效');
  return {maxTurns:turns,observe({turn,snapshot}){
    if(!snapshot?.next||snapshot.checked)return {done:true};
    return {prompt:[
      `这是第 ${turn+1} 轮观察与修订。`,
      '读取当前候选、选区和最新工程版本，使用实际预览或检查工具观察结果。',
      '如果发现问题，直接修订候选并重新检查。确认通过后调用相应的验证工具并说明结果。',
      '不要覆盖其他窗口的新修改，也不要凭空重建不可见资源。'
    ].join('\n')};
  }};
}
function checkpoint(directory,file,base,body,snapshot){
  if(!snapshot.next)return;
  const target=snapshot.issue?file+'.pending':file;
  // A user-private checkpoint, outside the shared project. Do not serialize
  // the Agent workspace, media samples, native transcript or command stream.
  const {next,scope,changes,affected,sources,metrics,plan,checked,output}=snapshot;
  const sounds=[...draftSounds(directory,next,plan?.sounds)].map(([p,b])=>[p,b.toString('base64')]);
  saveJson(target,{base,issue:snapshot.issue,coverage:snapshot.coverage,scopeNote:snapshot.scopeNote,frame:body.frame??0,action:body.action,requested:body.scope,next,scope,changes,affected,checked,output,
    revalidated:snapshot.revalidated,warnings:plan?.deferred,metrics,sources:sources&&[...sources],sounds},0);
  if(!snapshot.issue)fs.rmSync(file+'.pending',{force:true});
}
export async function recoverAgentDraft(ctx,body){
  const {directory,state}=ctx;
  checkDocument(directory,state,body.doc,body.id);
  const data=readJson(stateFile(directory,body.id,body.session)+(body.pending?'.pending':''));
  if(data.issue&&!body.pending)throw Error(data.issue);
  if(data.base!==digest(body.doc))throw Error('当前草稿已变化，请先回到原版本');
  const sources=data.sources&&new Map(data.sources);
  const sounds=data.sounds&&new Map(data.sounds.map(([p,b])=>[p,Buffer.from(b,'base64')]));
  const draft={...data,sources,plan:{sounds,deferred:data.warnings,assets:[]}};
  if(!body.pending)await checkDraftOutput(directory,body.id,draft);
  const result=await present(ctx,{...body,frame:data.frame,action:data.action,scope:data.requested},draft);
  return {...result,previewBase:data.base,...body.pending?{previewOnly:true,checked:false,summary:data.issue,warnings:[data.issue]}:{}};
}
async function present(ctx,body,draft){
  const {directory,signal,state}=ctx;
  const {id,doc,frame=0}=body;
  const {next,plan,sources,metrics,changes,affected,scope}=draft;
  const base=doc.manifest.compositions.find(c=>c.id===id);
  const range=scopeFor(base,doc.values,body.scope??{kind:'all'},Math.min(frame,(base.timing?.duration??base.duration)-1));
  const at=Math.max(range.from,Math.min(range.to-1,frame));
  const sounds=stageSounds(directory,next,plan?.sounds);
  if(!sources?.size)checkDocument(directory,state,next,id);
  // Render only for the user's before/after view, at the requested playhead.
  // It is never sent back into the conversation or treated as a review.
  ctx.report?.({phase:'render'});
  const compare=await Promise.all([
    sampleDocument(directory,doc,id,at,signal),
    sampleDocument(directory,next,id,at,signal,{check:!!sources?.size,sources})
  ]);
  signal.throwIfAborted();
  if(sources)rememberArt(directory,next.manifest,sources);
  if(sources?.size)checkDocument(directory,state,next,id);
  const drawings=sources?.size&&next.manifest.art!==doc.manifest.art?drawingBundle(directory,next.manifest,sources).files:undefined;
  return {native:true,revalidated:!!draft.revalidated,next,compare,drawings,proof:identity(directory,id,next),scope:range,nextScope:scope,changes:changes??[],affected,sounds,
    replacesScene:!affected,agentEvidence:metrics,checked:!!draft.checked,
    coverage:draft.coverage,warnings:[plan?.deferred,draft.scopeNote].filter(Boolean),summary:plan?.deferred};
}
// Rebase only independent layer edits over the latest draft in this editor.
// Never resolve a timing, component, hierarchy or lock conflict by overwriting it.
export function mergeIndependent(id,before,current,next){
  const conflict=row=>Error('草稿或轨道已变化，保留本地修改，请重新预览'+
    (row?' · '+row.name+' · '+row.path.join(' / ')+' · '+row.from+'–'+(row.to-1)+' 帧':''));
  const rows=doc=>doc.manifest.compositions.find(c=>c.id===id).objects;
  const structure=doc=>({...doc.manifest,compositions:doc.manifest.compositions.map(c=>c.id!==id?c:
    {...c,regions:undefined,production:undefined,objects:c.objects.map(({id,component,parentId,locked,protect,group})=>({id,component,parentId,locked,protect,group}))})});
  if(!same(structure(before),structure(current))||!same(structure(before),structure(next)))throw conflict();
  const local=propertyChanges(before,current,id);
  const {changes,hits}=handoffReview(before,next,id,local);
  const linked=hits.find(c=>c.dependent)??handoffReview(before,current,id,changes).hits.find(c=>c.dependent);
  if(linked)throw conflict(linked);
  const intersects=(a,b)=>a.every((p,i)=>i>=b.length||p===b[i]);
  const structural=new Set(['exists','parent','order','family','component','hidden','from','to','shift','mode','sync']);
  const owners=new Set(rows(before).filter(row=>row.group).map(row=>row.id));
  for(const l of local)for(const r of changes){
    if(l.to<=r.from||r.to<=l.from)continue;
    if(l.layer===null&&l.path[0]==='production'||r.layer===null&&r.path[0]==='production')continue;
    if(l.layer===null||r.layer===null||owners.has(l.layer)||owners.has(r.layer))throw conflict(l);
    if(l.layer===r.layer&&(structural.has(l.path[0])||structural.has(r.path[0])||
      intersects(l.path,r.path)&&!same(l.value,r.value)))throw conflict(l);
  }
  function merge(base,live,proposed){
    const ours=differences(base,live),theirs=differences(base,proposed);
    for(const a of ours){
      if(a.path.some(k=>['protect','locked','deleted','parentId','source'].includes(k)))throw conflict();
      for(const b of theirs)if(intersects(a.path,b.path)&&!same(a,b))throw conflict();
    }
    return patch(live,theirs);
  }
  const original=rows(before),proposed=rows(next);
  const objects=rows(current).map((row,i)=>merge(original[i],row,proposed[i]));
  // A position is stored as a pair but its two axes are independently editable.
  const normalized=[before,current,next].map(doc=>({...doc.values}));
  const positions=normalized.map(v=>v.positions??{});
  for(const key of new Set([...Object.keys(positions[0]),...Object.keys(positions[2])])){
    const [base,live,proposal]=positions.map(p=>p[key]??[0,0]);
    if(same(positions[1][key],positions[0][key])||same(positions[2][key],positions[0][key])||same(positions[1][key],positions[2][key]))continue;
    const pair=proposal.map((v,i)=>{
      if(v===base[i])return live[i];
      if(live[i]!==base[i]&&live[i]!==v)throw conflict();
      return v;
    });
    normalized[0].positions={...normalized[0].positions,[key]:live};
    normalized[1].positions={...normalized[1].positions,[key]:live};
    normalized[2].positions={...normalized[2].positions,[key]:pair};
  }
  const values=merge(...normalized);
  const [base,live,proposal]=[before,current,next].map(doc=>doc.manifest.compositions.find(c=>c.id===id));
  const scene={...proposal,objects};
  if(!same(base.production,live.production)){
    if(same(base.production,proposal.production))scene.production=live.production;
    else if(!same(live.production,proposal.production)){
      if(!base.production||!live.production||!proposal.production)throw conflict();
      const axes=['variants','sizes','locales'];
      // Compare independently owned edition rows by their stable ID. Leave
      // ordering, additions and deletions to an explicit conflict resolution.
      const without=data=>Object.fromEntries(Object.entries(data).filter(([key])=>!axes.includes(key)));
      scene.production=merge(...[base,live,proposal].map(s=>without(s.production)));
      for(const key of axes){
        const [a,b,c]=[base,live,proposal].map(s=>s.production[key]??[]);
        const ids=list=>list.map(item=>item.id);
        if(!same(ids(a),ids(b))||!same(ids(a),ids(c)))throw conflict();
        scene.production[key]=a.map((item,i)=>merge(item,b[i],c[i]));
      }
    }
  }
  if(!same(base.regions,live.regions)){
    if(same(base.regions,proposal.regions))scene.regions=live.regions;
    else if(!same(live.regions,proposal.regions)){
      const original=base.regions??[];
      for(const s of [live,proposal])if(!same(original,s.regions?.slice(0,original.length)))throw conflict();
      scene.regions=[...live.regions,...proposal.regions.slice(original.length)];
    }
  }
  const merged={...next,values,manifest:{...next.manifest,compositions:next.manifest.compositions.map(c=>c.id===id?scene:c)}};
  // A successful structural merge must also preserve the effective value of
  // each independent change after all overlays have been resolved.
  const effective=propertyChanges(before,merged,id);
  for(const expected of [...local,...changes]){
    if(expected.path[0]==='production')continue;
    let until=expected.from;
    for(const row of effective)if(row.layer===expected.layer&&same(row.path,expected.path)&&
      same(row.value,expected.value)&&row.from<=until&&row.to>until)until=row.to;
    if(until<expected.to)throw conflict();
  }
  return merged;

}
// Keep independent changes only when the result is a provable subset of
// the original proposal. Never synthesize a value or split a keyframe array.
export function preserveManual(before,next,id,hits,selection){
  const fail=()=>Error('没有能安全拆分的修改，请保留原稿并重新预览');
  if(!Array.isArray(hits)||selection!==undefined&&!Array.isArray(selection)||(!hits.length&&!selection))throw fail();
  const get=doc=>doc.manifest.compositions.find(c=>c.id===id);
  const a=get(before),b=get(next);
  const original=propertyChanges(before,next,id);
  const matches=(h,c)=>h.layer===c.layer&&same(h.path,c.path)&&h.from===c.from&&h.to===c.to;
  const allowed=original.filter(change=>selection?selection.some(h=>matches(h,change)):
    !hits.some(h=>h.layer===change.layer&&h.from<change.to&&h.to>change.from&&same(h.path,change.path)));
  if(!allowed.length||!selection&&allowed.length===original.length||
    selection&&selection.length!==allowed.length)throw fail();
  const withScene=(doc,scene)=>({...doc,manifest:{...doc.manifest,
    compositions:doc.manifest.compositions.map(s=>s.id===id?scene:s)}});
  const included=change=>allowed.some(c=>c.layer===change.layer&&same(c.path,change.path)&&
    c.from<=change.from&&c.to>=change.to&&same(c.value,change.value));
  let result=before;
  const accept=trial=>{
    let edits;
    try{
      if(!propertyChanges(result,trial,id).length)return;
      edits=propertyChanges(before,trial,id);
    }catch{return;} // An intermediate fragment may require another field.
    if(edits.length&&edits.every(included))result=trial;
  };
  // Restrict value writes to this composition. Shared definitions, timing,
  // links and layer structure are indivisible when keeping manual edits.
  const existing=new Map(b.objects.map(n=>[n.id,n]));
  const rows=new Map(a.objects.filter(n=>{
    const other=existing.get(n.id);
    return other&&n.component===other.component&&n.parentId===other.parentId;
  }).map(n=>[n.id,n]));
  for(const change of differences(before.values,next.values)){
    const [field,key,type,target]=change.path;
    if(field==='positions'&&rows.has(key)){
      const pair=[...before.values.positions?.[key]??[0,0]];
      for(const [i,axis] of ['x','y'].entries()){
        if(allowed.some(c=>c.layer===key&&c.path[0]===axis))pair[i]=change.value?.[i]??0;
      }
      if(!same(pair,before.values.positions?.[key]??[0,0]))
        accept({...result,values:patch(result.values,[{path:change.path,value:pair}])});
      continue;
    }
    if(field==='layers'&&key===id&&type==='edits'&&rows.has(target)&&
       !['source','locked','protect','parentId','deleted','link','family','editGroup','group'].includes(change.path[4])||
       ['scales','scalesX','scalesY','content'].includes(field)&&rows.has(key)){
      const base=field==='layers'&&!result.values.layers?.[id]?editLayers(a,result.values,{}):result.values;
      accept({...result,values:patch(base,[change])});
    }
  }
  for(const row of a.objects){
    const candidate=existing.get(row.id);
    if(!candidate||candidate.component!==row.component||candidate.parentId!==row.parentId)continue;
    for(const change of differences(row,candidate)){
      if(!['pivot','size','props','content','opacity','keys','crop','typography'].includes(change.path[0]))continue;
      const scene=get(result);
      const trial=withScene(result,{...scene,objects:scene.objects.map(n=>n.id===row.id?patch(n,[change]):n)});
      accept(trial);
    }
  }
  if(!same(a.regions,b.regions)&&same(a.regions??[],(b.regions??[]).slice(0,a.regions?.length??0))){
    for(const region of b.regions.slice(a.regions?.length??0)){
      const scene=get(result);
      accept(withScene(result,{...scene,regions:[...scene.regions??[],region]}));
    }
  }
  const applied=propertyChanges(before,result,id);
  if(!applied.length||selection&&allowed.some(row=>!applied.some(c=>matches(row,c)&&same(c.value,row.value))))throw fail();
  return result;
}

export async function verifyAgentDraft(ctx,body){
  const {directory,state,signal}=ctx;
  const {doc,id,before,next,proof}=body;
  signal.throwIfAborted();
  if(!proof||digest(next)!==proof.revision)throw Error('候选已变化，请重新预览');
  checkDocument(directory,state,next,id);
  if(proof.resources!==identity(directory,id,next).resources)throw Error('素材或绘制脚本已变化，请重新预览');
  const split=body.preserveManual||body.selectionChanges;
  if(!before&&!split&&!body.noteTrial)return {verified:true};
  if(body.noteTrial&&(before||split))throw Error('试改期间工程已变化，请重新预览');
  checkDocument(directory,state,doc,id);
  if(before)checkDocument(directory,state,before,id);
  if(before&&split)throw Error('工程已变化，请更新草稿后再选择保留手调');
  if(body.noteTrial){
    checkDocument(directory,state,body.noteTrial,id);
    const changes=propertyChanges(next,body.noteTrial,id);
    if(!changes.length||!Array.isArray(body.noteGroups)||changes.some(c=>!body.noteGroups.some(({scope})=>
      scope.targets.includes(c.layer)&&scope.from<=c.from&&scope.to>=c.to)))
      throw Error('试改超出批注范围，请重新预览');
  }
  const merged=body.noteTrial??(before?mergeIndependent(id,before,doc,next):
    preserveManual(doc,next,id,body.preserveManual??[],body.selectionChanges));
  checkDocument(directory,state,merged,id);
  const frame=Math.min(body.frame??0,(merged.manifest.compositions.find(s=>s.id===id).timing?.duration??1)-1);
  const compare=await Promise.all([doc,merged].map(doc=>sampleDocument(directory,doc,id,frame,signal)));
  return {refreshed:true,next:merged,compare,proof:identity(directory,id,merged)};
}
// Keep image bytes out of the textual context, history, and project media.
// The editor checks decoding. Recheck the wire format at the service boundary.
export function chatImageBlocks(images=[]){
  const invalid=()=>Error('图片附件无效，请重新选择 PNG、JPEG 或 WebP 图片。');
  if(!Array.isArray(images))throw invalid();
  return images.map(image=>{
    if(!imageBlock(image))throw invalid();
    const {mimeType,data}=image;
    const header=Buffer.from(data.slice(0,24),'base64');
    if(rasterType(header)!==mimeType)throw invalid();
    return {type:'image',mimeType,data};
  });
}

export async function agentTurn(ctx,body){
  const {directory,state,signal}=ctx;
  const {action,doc,id,prompt,session='legacy',frame=0}=body;
  // A plain workspace is the default for ordinary creation. Decomposition is
  // the only user-facing route that remains in the VidBricks workflow.
  const route=resolveAgentRequestMode(prompt,{codeSourceAvailable:body.codeSourceAvailable});
  if(!doc&&route.mode==='native'){
    const options={...agentOptions(ctx,body),prompt,freeCreation:true,standaloneCreation:true};
    if(body.includeReplyImages===true&&!body.privateNotes)options.replyImages=replyImages();
    const images=chatImageBlocks(body.chatImages);
    if(images.length)options.images=images;
    const references=(Array.isArray(body.references)?body.references:[]).map(value=>
      typeof value==='string'?value:value?.path).filter(value=>typeof value==='string'&&value);
    const visualContext={
      mode:'free-creation',
      frame:body.frame??frame,
      selection:body.selection,
      selectedLayers:body.selectedLayers,
      scope:body.scope,
      references:body.references,
      attachments:body.attachments,
      canvas:body.settings
    };
    const result=await createWithAgent(options,{standalone:true,references,context:visualContext});
    signal.throwIfAborted();
    const imageItems=options.replyImages?.values?.();
    return {...result,freeCreation:true,standalone:true,
      ...(imageItems?.length?{replyImages:{id:crypto.randomUUID(),count:imageItems.length,items:imageItems}}:{}),
      ...(result.draft?{draft:{...result.draft,standalone:true}}:{})};
  }
  if(!doc&&route.mode==='decompose'){
    const options={...agentOptions(ctx,body),prompt,freeCreation:false,standaloneCreation:false};
    const references=(Array.isArray(body.references)?body.references:[]).map(value=>
      typeof value==='string'?value:value?.path).filter(value=>typeof value==='string'&&value);
    const result=await createWithAgent(options,{standalone:true,references,context:{mode:'decomposition',...body}});
    if(result.decompositionIntake)
      return {answer:result.answer,decompositionIntake:result.decompositionIntake,decompositionRequested:true,requiresUserChoice:true,previewOnly:true,checked:false};
    return {...result,decompositionRoute:true,requiresVidBricksProject:true};
  }
  checkDocument(directory,state,doc,id);
  const projectId=body.projectId??ctx.projectId??ctx.project?.id;
  const attachments=[...(Array.isArray(body.attachments)?body.attachments:[])];
  const loop=observationLoop(body.turns);
  const options={...agentOptions(ctx,body),confirmDesign:ctx.confirm,composition:id,projectId,chat:body.privateNotes?undefined:session,nativeSession:body.nativeSession,
    ...(loop?{turnLoop:loop}:{}),prompt,
    onBound:ctx.onBound};
  if(body.includeReplyImages===true&&!body.privateNotes)options.replyImages=replyImages();
  const images=chatImageBlocks(body.chatImages);
  const requireInline=body.requireInline===true||body.attachment?.requireInline===true;
  for(const [i,{mimeType}] of images.entries()){
    const name=body.chatImages[i].name;
    attachments.push({kind:'image',index:i+1,mimeType,
      ...typeof name==='string'&&name&&!/[\\/\x00-\x1f]/.test(name)&&{name},...requireInline&&{requireInline}});
  }
  if(body.attachment){
    const {at,doc:source}=body.attachment;
    const target=checkDocument(directory,state,source,id);
    if(!Number.isSafeInteger(at)||at<0||at>=(target.duration??target.timing.duration))throw Error('预览帧越界');
    const {src}=await sampleDocument(directory,source,id,at,signal);
    images.push({type:'image',mimeType:'image/png',data:src.split(',')[1]});
    attachments.push({kind:'frame',frame:at,mimeType:'image/png',...requireInline&&{requireInline}});
  }
  if(images.length){
    options.images=images;
    if(requireInline)options.capabilityRequirements={...options.capabilityRequirements,imageInput:true};
  }
  const media=(body.references??[]).filter(t=>t.type==='asset');
  const paths=purpose=>media.filter(t=>t.purpose===purpose).map(t=>t.path);
  const excluded=[...new Set([...(body.excluded??[]),...paths('excluded')])];
  const referenceOnly=[...new Set([...(body.referenceOnly??[]),...paths('reference-only')])];
  const references=[...new Set([...(body.library??[]).filter(t=>t.reference).map(t=>t.path),...media.map(t=>t.path)])]
    .filter(path=>!excluded.includes(path));
  const required=[...new Set([...(body.files??[]),...paths('required')])];
  const file=stateFile(directory,id,session);
  const base=typeof body.previewBase==='string'&&/^[a-f0-9]{64}$/.test(body.previewBase)?body.previewBase:digest(doc);
  let stale=false;
  const result=await createWithAgent(options,{id,projectId,doc,frame,registry:state.registry,isolate:true,merge:mergeIndependent,privateNotes:body.privateNotes,previewRevision:body.previewBase===base?digest(doc):undefined,readOnly:action==='consult',scope:body.scope,
    creation:action==='plan'||action==='generate',settings:body.settings,autoSound:body.autoSound,reviewProfile:body.reviewProfile,choice:body.choice,selection:body.selection,references,required,excluded,referenceOnly,
    mentions:mentionPacket(body.references),attachments,permissionProfile:body.permissionProfile,
    workspaceFile:body.privateNotes?undefined:bindingPath(directory,id,session)+'.work',
    onDraft:snapshot=>{
      if(body.privateNotes)return;
      try{checkpoint(directory,file,base,body,snapshot);stale=false;}
      catch{stale=true;ctx.report?.({phase:'checkpointUnavailable'});}
    }});
  signal.throwIfAborted();
  if(result.decompositionIntake){
    return {answer:result.answer,decompositionIntake:result.decompositionIntake,decompositionRequested:true,requiresUserChoice:true,previewOnly:true,checked:false};
  }
  const {answer,draft,turns,turnLoop}=result;
  const response=draft.next?await present(ctx,body,draft):{native:true,answer,agentEvidence:draft.metrics};
  // Only the task response contains bytes. Saved transcripts can identify a
  // reply in this tab, but cannot retrieve its files or forward them.
  const items=options.replyImages?.values();
  const imageReply=items?.length?{id:crypto.randomUUID(),count:items.length}:undefined;
  if(imageReply)response.replyImages={id:imageReply.id,items};
  if(draft.previewOnly)Object.assign(response,{previewOnly:true,checked:false,summary:draft.issue,warnings:[draft.issue]});
  if(!draft.next&&!answer)response.answer=draft.partial?'已收到部分文件，尚未生成可预览的工作稿。':
    imageReply?(body.language==='en'?'Image reply':'图片回复'):'会话已结束，未收到修改提案。';
  if(result.workspaceChanges?.length){
    response.workspaceChanges=result.workspaceChanges;
    const extra=result.workspaceChanges.filter(f=>!['vidbricks-refine.json','vidbricks-project.json'].includes(f.path));
    if(extra.length){
      const message='工作副本另有 '+extra.length+' 个文件变化，未写入原工程。'+extra.slice(0,5).map(f=>f.path).join('、');
      response.warnings=[...response.warnings??[],message];
      if(!draft.next)response.answer=[answer,message].filter(Boolean).join('\n');
    }
  }
  if(draft.nativeIssue)response.warnings=[...response.warnings??[],draft.nativeIssue];
  if(draft.next)response.summary=[answer,draft.nativeIssue,response.summary].filter(Boolean).join('\n');
  const text=[answer||response.answer||'已收到工作稿',draft.scopeNote].filter(Boolean).join('\n');
  ctx.record(directory,{action,composition:id,prompt:ctx.brief(),native:true,agent:result.agent??'external',imageReply,
    nativeSession:result.session,nativePermissions:result.capability?.nativePermissions,taskChannel:result.capability?.taskChannel,scope:body.scope?.kind,answer:text,result:text,coverage:draft.coverage,agentEvidence:draft.metrics,
    ...(turns?{turns}:{ }),...(turnLoop?{turnLoop}:{ }),
    ...(result.usage?{nativeUsage:result.usage}:{}),hasProposal:!!draft.next||body.previewBase===base});
  return {...response,delivery:result.delivery,projectVersion:result.projectVersion?.id,previewBase:base,agent:result.agent??'external',nativeSession:result.session,
    ...(turns?{turns}:{ }),...(turnLoop?{turnLoop}:{ }),checkpointUnavailable:stale};
}
