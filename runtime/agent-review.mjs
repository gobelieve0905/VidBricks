import {checkTaskMedia} from './src/delivery-check.mjs';
import {motionRequested} from './motion-requirements.mjs';
import {effectiveBrief} from './src/turn-directives.mjs';
import {reviewCoverage,coverageNote} from './review-scope.mjs';
import {gameplaySources} from './production-evidence.mjs';
import {assessDelivery} from './design-evidence.mjs';
import {authoring} from '../src/authoring-session.mjs';
import {mediaRevisions,refreshTaskFiles} from '../src/task-media.mjs';
import {assetFile} from '../src/content-project.mjs';
import {visualProgram,draftFrames} from './draft-preview.mjs';
import {auditControls,auditDrawingChange,outputRevision,trialImages} from './control-audit.mjs';
import {normalizeSounds} from './creation-sound.mjs';
import {prepareDraft,previewInputs,renderingProgram} from './creation-draft.mjs';
import {automaticSound} from './video-sound.mjs';
import {arrange} from './agent-sound.mjs';
import {occlusionAudit} from './creation-occlusion.mjs';
import {reviewColumns,maxShotProbes} from './src/creation-limits.mjs';
import {activity,assessRequirements,gameplayOf,layerRequestEvidence,unitWarnings} from './requirement-evidence.mjs';
import {supplementFrames,trackEvidence,motionProbes,areaPreview} from './creation-evidence.mjs';
import {verifyEvents,verifyCategories} from './creation-verification.mjs';
import {creationIssue} from './creation-context.mjs';
import {reviewChoices} from './creation-intent.mjs';
import {readDrawings,attachDrawings} from './generated-art.mjs';
import {checkDrawings} from '../src/check-drawings.mjs';
import path from 'node:path';
import {hash,saveJson,sourceText} from '../src/files.mjs';
import {PNG} from 'pngjs';
import {checkPositionProject} from '../src/position-check.mjs';
import {withPage} from '../scripts/render/browser.mjs';
import {seekAndCapture} from '../scripts/render/surface.mjs';
import {replaceScene} from './src/story.mjs';
import {mergeTracks} from './src/linked-tracks.mjs';
import {prepare} from './host.mjs';
import {inCopy,readLocal} from './trial.mjs';
import {compileScene,checkReferenceAnalysis,motionSources} from './agent-scene.mjs';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {verifySubjects,checkDrawingBindings,mediaAudit,traceDrawingMedia} from './agent-bindings.mjs';

function samples(scene,focus){
  const last=scene.timing.duration-1;
  if(Array.isArray(focus))return focus;
  const around=f=>[f-1,f,f+1].filter(n=>n>=0&&n<=last);
  if(Number.isSafeInteger(focus))return around(Math.max(0,Math.min(last,focus)));
  const frames=new Set([0,last]);
  // Reserve whole triplets, including the final event even in long scenes.
  const cues=[...new Set(scene.timing.events.map(e=>e.base))].sort((a,b)=>a-b);
  for(let i=0;i<Math.min(6,cues.length);i++){
    const at=cues.length<=6?i:Math.round(i*(cues.length-1)/5);
    for(const f of around(cues[at]))frames.add(f);
  }
  for(const t of [.2,.5,.8])frames.add(Math.round(last*t));
  const moving=scene.objects.find(o=>o.keys?.length>1||o.effects?.length||o.animation);
  if(moving)frames.add(moving.keys?.[Math.floor(moving.keys.length/2)]?.f??Math.min((moving.to??last+1)-1,(moving.from??0)+5));
  supplementFrames(scene,frames);
  return [...frames].sort((a,b)=>a-b);
}
function visualEvidence(validation,scene,frames,flat,differences){
  const events=scene.timing.events;
  const observations=events.map(({id,base,sources,result})=>{
    const index=frames.indexOf(base);
    const complete=frames[index-1]===base-1&&frames[index+1]===base+1;
    const changed=complete&&differences[index]+differences[index+1]>0;
    return {id,frame:base,...(!sources||!result?{cue:true}:{}),readability:!complete?'unverified':changed?'review':'indistinct'};
  });
  validation.samples=observations;
  validation.eventCoverage={total:observations.length,complete:observations.filter(e=>e.readability!=='unverified').length};
  if(scene.shots?.length>1){
    const shots=scene.shots;
    const sampled=shots.filter(s=>frames.some(f=>s.from<=f&&f<s.to));
    validation.shotCoverage={sampled:sampled.length,total:shots.length};
    if(sampled.length<shots.length){
      const seen=new Set(sampled);
      validation.shotCoverage.firstUnseen=shots.find(s=>!seen.has(s)).from;
    }
  }
  const similar=frames.filter((f,i)=>i>0&&differences[i]===0&&f!==frames[i-1]);
  if(similar.length>=2)validation.similarFrames={frames:similar,
    note:'与各自上一个抽样画面无明显变化。若预期有动作，可用 video_pick 自选中间帧和操作前后帧核对。'};
  if(flat.length)validation.warnings.push('第 '+flat.join('、')+' 帧对比度低，请检查主体大小与遮挡');
  for(const row of observations.filter(r=>!r.cue&&r.readability!=='review').slice(0,8))
    validation.warnings.push(row.id+' 第 '+row.frame+' 帧'+(row.readability==='indistinct'?'操作前后无明显变化，请加强交接反馈':'缺少完整前后帧，操作可读性未验证'));
}
// Cache pixels, never a verdict. A built-in sound layer's static gain cannot
// affect the visual output. Keep all other data, including source bytes and
// custom code, in the key. Re-evaluate rules, audio and the full revision.
const visualMemos=new WeakMap(),auditMemos=new WeakMap();
export function visualKey(snapshot){
  const {job}=snapshot;
  if(job.manifest.art||job.manifest.components?.length)return outputRevision(snapshot);
  const strip=scene=>!scene.objects?scene:{...scene,objects:scene.objects.map(n=>
    n.audio&&!n.group?{...n,opacity:undefined}:n)};
  return outputRevision({...snapshot,job:{...job,scene:strip(job.scene),
    manifest:{...job.manifest,compositions:job.manifest.compositions.map(strip)}}});
}
async function inspect(snapshot,scene,signal,custom,focus,check){
  const {width,height}=scene,anchors=samples(scene,focus);
  if(check?.additional?.length){
    const seen=new Set(anchors);
    for(const f of check.additional)if(Number.isSafeInteger(f)&&f>=0&&f<scene.timing.duration&&!seen.has(f)){
      anchors.push(f);seen.add(f);
    }
    anchors.sort((a,b)=>a-b);
  }
  const frames=check?.retry?motionProbes(scene,snapshot.job.values,anchors):anchors;
  const memo=check?.memo;
  const key=memo&&hash(JSON.stringify([visualKey(snapshot),frames,check.ids,!!check.validation,!!check.needsMotion,
    !!check.retry,snapshot.job.mode,snapshot.job.reviewIds,custom.map(n=>n.id)]));
  const cached=memo&&visualMemos.get(memo);
  const applyNotes=notes=>{
    if(!check?.validation)return;
    const {warnings,...rest}=structuredClone(notes);
    Object.assign(check.validation,rest);
    check.validation.warnings.push(...warnings);
  };
  if(cached&&cached.key===key){
    signal?.throwIfAborted();
    applyNotes(cached.notes);
    check.timing.visualCacheHit=true;
    return cached.result;
  }
  const occlusion=check?.validation&&occlusionAudit(scene,snapshot.job.values,check.ids,frames);
  const audit=custom.length?mediaAudit(scene,custom,snapshot.job.manifest.components,snapshot.job.values):null;
  // Also inspect short-lived objects between the normal contact sheet frames.
  const extra=new Set();
  for(const n of custom){
    if(extra.size>=8)break;
    const from=n.from??0,to=n.to??scene.timing.duration;
    if(!frames.some(f=>f>=from&&f<to))extra.add(Math.floor((from+to-1)/2));
  }
  const scale=Math.min(1,280/Math.max(width,height));
  const w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
  const columns=reviewColumns(frames.length);
  const sheet=new PNG({width:w*columns,height:h*Math.ceil(frames.length/columns)});
  const flat=[],differences=[];
  let changed=false,previousPixels;
  const canvasAudit=occlusion&&snapshot.job.manifest.components?.some(c=>c.renderer==='canvas');
  const input=canvasAudit?{...snapshot,job:{...snapshot.job,canvasAudit:true}}:snapshot;
  await withPage(input,async({page})=>{
    if(audit)await page.evaluate(traceDrawingMedia);
    for(const [i,f] of frames.entries()){
      signal?.throwIfAborted();
      await page.evaluate(seekAndCapture,{f,width,height});
      await audit?.inspect(page,f);
      const png=PNG.sync.read(await page.screenshot({type:'png',optimizeForSpeed:true}));
      if(png.width!==width||png.height!==height)throw Error('实际渲染尺寸偏离目标规格');
      await occlusion?.inspect(page,f,png,signal);
      const fine=check?.retry&&scale<1;
      const pixels=fine?areaPreview(png,w,h):png.data;
      let varied=false;
      differences[i]=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const src=4*(fine?y*w+x:Math.floor(y/scale)*width+Math.floor(x/scale));
        const dest=4*((Math.floor(i/columns)*h+y)*sheet.width+i%columns*w+x);
        for(let c=0;c<3;c++){
          const v=sheet.data[dest+c]=pixels[src+c];
          if(Math.abs(v-pixels[c])>8)varied=true;
          if(i){
            const previous=4*((Math.floor((i-1)/columns)*h+y)*sheet.width+(i-1)%columns*w+x);
            if(Math.abs(sheet.data[previous+c]-v)>4){changed=true;differences[i]++;}
          }
        }
        sheet.data[dest+3]=255;
      }
      // Subpixel strokes in authored drawings can disappear between
      // thumbnail samples even when no motion requirement was declared.
      if(fine||custom.length){
        const data=png.data;
        if(!varied)varied=data.some((v,j)=>j%4!==3&&Math.abs(v-data[j%4])>8);
        if(!differences[i]&&previousPixels&&!data.equals(previousPixels)){
          changed=true;
          differences[i]++;
        }
        previousPixels=data;
      }
      if(!varied)flat.push(f);
    }
    for(const f of extra){
      signal?.throwIfAborted();
      await page.evaluate(seekAndCapture,{f,width,height});
      await audit.inspect(page,f);
    }
  });
  if(!check?.retry&&check&&check.needsMotion&&!changed){
    return inspect(snapshot,scene,signal,custom,focus,{...check,retry:true});
  }
  const notes={warnings:[]};
  occlusion?.report(notes);
  applyNotes(notes);
  const drawingDetails=audit?.finish();
  const image=PNG.sync.write(sheet).toString('base64');
  const result={frames,changed,drawingDetails,image,flat,differences,sheet,w,h,columns};
  if(memo&&!signal?.aborted)visualMemos.set(memo,{key,result,notes});
  return result;
}

// A short custom animation may fall entirely between automatic probes.
// Accept any comparable full frames returned for this exact render revision.
function observedChange(ledger,id,revision){
  return !!ledger?.differentFrames?.(id,revision,authorFrames(ledger,id,revision));
}
export async function verifyMotionOutput(snapshot,ledger,signal){
  const {job}=snapshot;
  const scene=job.manifest.compositions.find(item=>item.id===job.scene.id);
  if(observedChange(ledger,scene.id,outputRevision(snapshot)))return;
  const {changed}=await inspect({...snapshot,job:{...job,isolated:true}},scene,signal,[],undefined,{needsMotion:true});
  if(!changed)throw Object.assign(Error('本版抽检未见用户要求的画面变化。可用 video_pick 或 video_frames 自选变化前后的全幅帧补查，或修改工作稿。'),
    {code:'MOTION_UNVERIFIED'});
}

// Compare the author's chosen interval in the composition and in the actual
// isolated drawing. A moving score over a static board is insufficient.
function matchingChange(full,solo,from,to){
  const offset=({frames,w,h,sheet,columns},f)=>{
    const i=frames.indexOf(f);
    return 4*(Math.floor(i/columns)*h*sheet.width+i%columns*w);
  };
  const a=offset(full,from),b=offset(full,to),x=offset(solo,from),y=offset(solo,to);
  const f=full.sheet.data,s=solo.sheet.data;
  let overlap=false,spatial=false;
  for(let row=0;row<full.h;row++){
    const p=row*full.sheet.width*4,q=row*solo.sheet.width*4;
    for(let col=0;col<full.w*4;col+=4)for(let c=0;c<3;c++){
      const i=p+col+c,j=q+col+c;
      const difference=s[x+j]-s[y+j];
      if(Math.abs(f[a+i]-f[b+i])>4&&Math.abs(difference)>4)overlap=true;
      if(Math.abs(difference-(s[x+c]-s[y+c]))>4)spatial=true;
      if(overlap&&spatial)return true;
    }
  }
  return false;
}

async function actionEvidence(snapshot,scene,signal,full,request,sample,unseen,independentReview){
  const selected=sample?.frames?.length?[...new Set(sample.frames)].sort((a,b)=>a-b):full.frames;
  const observed=selected.every(f=>full.frames.includes(f));
  const range=request.range??(request.shot?scene.shots?.[request.shot-1]:undefined);
  const frames=(observed?selected:full.frames).filter(f=>(!range||f>=range.from&&f<range.to)&&
    (!request.afterShot||f>=scene.shots?.[request.afterShot-1]?.to));
  const differences=frames.map((f,i)=>{
    if(!i)return 0;
    return full.differences.slice(full.frames.indexOf(frames[i-1])+1,full.frames.indexOf(f)+1).some(Boolean);
  });
  const {changes=[],actors,unknown}=activity({scene,values:snapshot.job.values,components:snapshot.job.manifest.components,
    frames,differences,ids:request.object?[request.object]:sample?.ids});
  const result={raw:request.raw,kind:request.value,frames,changes:changes.slice(0,12),unknown,unseen,confirmed:false};
  if(!observed||!changes.length||(!sample?.pass&&!independentReview)||unseen.length)return result;
  const job={...snapshot.job,mode:'check',reviewIds:actors};
  const solo=await inspect({...snapshot,job},scene,signal,[],frames);
  const witness=changes.find(({from,to})=>matchingChange(full,solo,from,to));
  if(witness){
    result.confirmed=true;
    result.witness=witness;
  }
  return result;
}

function stageChecks(root,id,checks){
  if(checks==null)return;
  if(!Array.isArray(checks))throw Error('checks 需要数组');
  if(checks.length)saveJson(path.join(root,'vidbricks-checks.json'),checks.map(test=>({...test,composition:id})));
}
function noteControls(validation,controls){
  for(const c of controls)if(c.status!=='verified')validation.warnings.push(c.id+'.'+c.key+
    (c.status==='isolated'?' 仅独显时有效，请核对遮挡或混音':' 缺少替换选项，未验证'));
}

// Draft frames are local, silent and advisory. Use the same isolated source
// compiler and rendering path, without writing scene.json or .inspected.json.
export function renderDraft(folder,config,draft,signal){
  const preview=previewInputs(draft.program,config);
  return review(folder,preview.config,preview.program,signal,undefined,{draft});
}

// The tool and the host run the same checks. Always verify the final bytes again.
async function failureSite(snapshot,scene,signal,issue){
  const {frames,image}=await inspect(snapshot,scene,signal,[],issue.frame);
  const pair=await trialImages(snapshot,issue,signal).catch(()=>{signal?.throwIfAborted();return [];});
  return {frames,image,pair};
}

// Only current source pixels can stand in for written reference notes.
// Never treat a thumbnail, a draft or an old revision of the file as a read.
export async function observedReferences(root,manifest,files,sources=[],signal,sequences,references=[],digests,remembered){
  const result=new Set();
  for(const file of files){
    if(!file.reference||file.kind!=='video')continue;
    const reads=sources.filter(s=>s?.asset===file.path&&s.revision&&Array.isArray(s.frames)&&
      s.frames.some(f=>Number.isSafeInteger(f)&&f>=0));
    const receipt=Array.isArray(references)&&references.find(r=>r?.path===file.path);
    let external=receipt?.nativeFrames;
    if(!reads.length&&!external&&!receipt?.revision&&!digests)continue;
    const digest=createHash('sha256');
    const full=assetFile(root,(manifest.publicDir??'public')+'/'+file.path);
    for await(const chunk of createReadStream(full,{signal}))digest.update(chunk);
    const revision=digest.digest('hex');
    digests?.set(file.path,revision);
    if(receipt?.revision&&receipt.revision!==revision){
      if(!remembered?.has(file.path))throw Error('原生观察素材版本已变化 '+file.path);
      external=undefined;
      remembered.delete(file.path);
    }
    const current=reads.filter(s=>s.revision===revision);
    if(external){
      if(!Array.isArray(external)||!external.length)throw Error('nativeFrames 需要帧记录 '+file.path);
      const {observe}=await import('../src/agent-observe.mjs');
      const groups=new Map();
      for(const item of external){
        if(item?.revision!==revision)throw Error('原生观察素材版本已变化 '+file.path);
        if(!Number.isSafeInteger(item.frame)||item.frame<0||!/^[0-9a-f]{64}$/.test(item.rgbaSha256??''))
          throw Error('请提供原生观察的 frame、revision 和 rgbaSha256');
        const key=JSON.stringify([item.fps,item.crop]);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(item);
      }
      for(const group of groups.values()){
        const {crop,fps}=group[0],frames=group.map(item=>item.frame);
        let offset=0;
        while(offset<frames.length){
          signal?.throwIfAborted();
          const response=await observe(root,'video_frames',{asset:file.path,frames,crop,fps,offset,ifRevision:revision},signal,{doc:{manifest}});
          const images=response.content.filter(b=>b.type==='image');
          if(!images.length)throw Error('原生取帧未返回像素 '+file.path);
          for(const block of images){
            const item=group[offset++];
            if(!item||hash(PNG.sync.read(Buffer.from(block.data,'base64')).data)!==item.rgbaSha256)
              throw Error('原生取帧像素与当前素材不一致 '+file.path+' · '+item?.frame);
          }
        }
        current.push({asset:file.path,revision,frames});
      }
    }
    if(current.length)result.add(file.path);
    if(sequences){
      const frames=current.flatMap(s=>s.frames).filter(f=>Number.isSafeInteger(f)&&f>=0);
      if(frames.some(f=>f!==frames[0]))sequences.add(file.path);
    }
  }
  return result;
}

// Native and project clients measure the same authorized mix.
function authorAudio(config,program){
  const autoSound=automaticSound(program,config.brief,config.autoSound);
  return {...config,autoSound,
    finalAudio:!!(config.finalAudio||autoSound||program?.soundtrack||program?.objects?.some?.(n=>n?.sound))};
}

export async function review(folder,config,program,signal,host,shotPreview){
  program=normalizeSounds(program);
  if(config.author&&!config.adEdit)config=authorAudio(config,program);
  const musicRows=config.finalAudio?program.objects?.filter?.(n=>n?.sound?.kind==='music'):undefined;
  let sounds,split;
  if(Array.isArray(program?.objects)&&program.objects.some(row=>row?.sound!==undefined)){
    ({program,config,sounds,split}=arrange(program,config));
  }
  if(config.librarySounds?.size)sounds=new Map([...sounds??[],...config.librarySounds]);
  const doc={manifest:readLocal(path.join(folder,'vidbricks-project.json')),values:readLocal(path.join(folder,'vidbricks-refine.json'))};
  const sequences=new Set();
  const observed=await observedReferences(folder,doc.manifest,config.files,config.sourceReceipts,signal,sequences,program.references);
  config={...config,sequences};
  const {scene,metrics,subjects,needsMotion,animated,assets}=compileScene(program,{...config,observedReferences:observed},doc.manifest.resources?.portable);
  if(!shotPreview)for(const f of config.files.filter(f=>f.reference)){
    try{assetFile(folder,(doc.manifest.publicDir??'public')+'/'+f.path);}
    catch{throw Error('参考原件不可用，请重新关联 '+f.path);}
  }
  if(config.intent&&!shotPreview)reviewChoices(program,scene,config.intent,{portable:doc.manifest.resources?.portable??[],explicit:new Set()},assets);
  // The restricted agent can overwrite files, but cannot delete a previous
  // attempt's drawing tree. An explicit empty declaration retires that tree.
  const files=Array.isArray(program.components)&&!program.components.length?{}:shotPreview?.draft?.files??readDrawings(folder);
  let impact;
  if(host&&!host.drawing&&(Object.keys(files).length||program.components?.length))
    throw Error('局部修改不能重写共享绘制源码，请保留组件并只提交目标属性或事件');
  const base=host?.doc.manifest.compositions.find(s=>s.id===config.id);
  // An omitted sibling in a one-ID patch is not a requested deletion.
  let candidate=scene;
  if(host?.delta){
    const target=scene.objects.find(o=>o.id===host.delta);
    if(!target)throw Error('未找到目标实例 '+host.delta);
    const objects=base.objects.map(n=>n.id===host.delta?target:n);
    if(!objects.includes(target))objects.push(target);
    candidate={...base,objects};
  }
  let next,sources,conflict;
  if(host?.drawing){
    ({next,sources}=attachDrawings(host.directory,host.doc,program,files,config.id));
    if(next.manifest.art===host.doc.manifest.art)throw Error('绘制颜色未变化，请仅修改目标组件');
    impact={scope:host.scope,shared:[],entries:[{kind:'direct',id:host.scope.target,path:['drawing'],from:0,to:base.timing.duration,
      before:host.doc.manifest.art,value:next.manifest.art}]};
  }else if(host){
    try{next=mergeTracks(host.doc,config.id,candidate,host.request,r=>{impact=r;});}
    catch(error){
      if(!error.scopeConflict||/锁定|受保护/.test(error.message))throw error;
      // Keep a renderable proposal separate from the protected document.
      // It must pass the same compilation and sampling steps before display.
      next=replaceScene(host.doc,config.id,candidate);
      const event=base.timing?.events?.find(e=>e.id===host.scope.event);
      const id=event?.id??host.scope.target??host.scope.ids?.join('、');
      const retry=event?'保留 '+event.id+' 第 '+event.base+' 帧的原结果、声音与效果，仅重排本次来源并让剩余对象留场':
        '保留原对象身份、结构与其他手调，只重做 '+id+' 指定的修改';
      conflict={reason:error.message,options:[
        {label:event?'保留原结局，重做这次操作':'保留原稿，局部重做',prompt:host.request.prompt+'。'+retry},
        {label:event?'保留操作，另试新结局':'另做独立方案',prompt:'另做一条，'+host.request.prompt+'。'+(event?'沿用本次操作，允许结局随之变化':'独立试做，不覆盖原稿')}
      ]};
    }
  }else ({next,sources}=attachDrawings(folder,mergeTracks(doc,config.id,scene),program,files,config.id));
  const preview=next.manifest.compositions.find(s=>s.id===config.id);

  const custom=shotPreview?.observe?[]:checkDrawingBindings(preview,next.manifest.components??[],files,config.files);
  return inCopy(host?.directory??folder,next,async root=>{
    signal?.throwIfAborted();
    if(shotPreview?.observe)return shotPreview.observe(await prepare({directory:root,id:config.id}));
    if(!shotPreview)stageChecks(root,config.id,program.checks);
    const {simulated,verified:structure=[],pending=[],warnings}=checkPositionProject(root,{requireLayers:true,edits:!shotPreview,editSession:config.controlMemo});
    if(sources&&!shotPreview)await checkDrawings(root);
    signal?.throwIfAborted();
    config.measure?.('prepare');
    const snapshot=await prepare({directory:root,id:config.id});
    if(shotPreview){
      const {draft}=shotPreview;
      const selected=draft?draftFrames(preview,draft.changed,draft.problem?.frame):shotPreview.frames;
      const {frames,image,flat}=await inspect(snapshot,preview,signal,[],selected);
      return {image,report:{status:'preview',shot:shotPreview.index,frames,flat,final:false}};
    }
    const {frames,image,localImage,changed,verified,verifiedIds,validation,drawingDetails,tracks}=await auditScene({
      snapshot,preview,next,host,program,config,signal,pending,structure,custom,files,subjects,needsMotion,musicRows,split});
    assessRequirements({validation,frames});
    config.captureSnapshot?.(snapshot,split);
    const visualLayers=preview.objects.filter(row=>!(row.audio&&row.id?.startsWith('vb-'))).length;
    return {sounds,scene,image,localImage,files,impact,conflict,proposal:host&&!host.drawing?candidate:undefined,final:host?next:undefined,report:{...(config.author?{revision:outputRevision(snapshot)}:{}),validation,metrics,tracks,subjects:verifiedIds.length,sources:Object.keys(files),layers:visualLayers,customLayers:custom.length,drawingDetails,animated:validation.motionSources?.tracks??animated,assets,frames,changed,simulated,verified:verified.length?verified:undefined,
        warnings:warnings?.filter(w=>w.code!=='PENDING_RENDER')}};
  },[],sources,sounds);
}
// One verification pipeline for Studio, native proposals, CLI and the live window.
async function auditScene({snapshot,preview,next,host,program,config,signal,pending=[],structure=[],custom,files,subjects,needsMotion,musicRows,split}){
    if(config.onUpdate&&(pending.length>8||custom.length>8)){
      const {frames,image}=await inspect(snapshot,preview,signal,[],[0,Math.floor(snapshot.job.scene.duration/2),snapshot.job.scene.duration-1]);
      config.onUpdate({content:[{type:'image',mimeType:'image/png',data:image}],details:{frames,preview:true}});
    }
    const controls=await auditControls(snapshot,{pending,signal,drawings:files,memo:config.controlMemo,onProgress:config.controlProgress??(config.onUpdate&&((done,total)=>{
      const progress='正在验证控件 '+done+'/'+total;
      config.onUpdate({content:[{type:'text',text:progress}],details:{progress}});
    }))}).catch(async error=>{
      if(config.previewFailures&&Number.isSafeInteger(error.issue?.frame)){
        try{
          error.site=await failureSite(snapshot,preview,signal,error.issue);
        }catch{signal?.throwIfAborted();}
      }
      throw error;
    });
    const verified=[...structure,...controls.filter(c=>c.status==='verified')];
    let validation;
    try{
      validation=verifyEvents(preview,next.values,config.assertions);
      validation.categories=verifyCategories(preview,next.values,config.assertions,program.editableSets);
    }catch(error){
      if(Number.isSafeInteger(error.issue?.frame)){
        try{
          error.site=await failureSite(snapshot,preview,signal,error.issue);
        }catch{signal?.throwIfAborted();} // Preserve the original violation if capture fails.
      }
      throw error;
    }
    config.measure?.('render');
    const verifiedIds=[...new Set([...(host?preview.trackIds??[]:subjects),...validation.categories.flatMap(c=>c.ids)])];
    const request=gameplayOf(config);
    const revision=(request||needsMotion)&&outputRevision(snapshot);
    const selected=request&&config.reviewSelection?.(revision);
    const sample=selected?.verdict?.revision===revision?selected?.verdict?.evidence?.gameplay:undefined;
    const additional=sample?.frames?.filter(f=>selected.observed.includes(f)).slice(0,maxShotProbes);
    const startVisual=performance.now();
    const timing=config.performance??={};
    const inspected=await inspect(snapshot,preview,signal,custom,undefined,
      {needsMotion,ids:verifiedIds,additional,memo:config.visualMemo,timing,validation:config.local||config.reviewIds?undefined:validation});
    timing.visualMs=Math.round(performance.now()-startVisual);
    const {frames,changed,drawingDetails,image,flat,differences}=inspected;
    if(host?.drawing){
      await inCopy(host.directory,host.doc,async directory=>{
        const before=await prepare({directory,id:config.id});
        await auditDrawingChange(before,snapshot,host.scope.target,frames,signal);
      });
    }
    visualEvidence(validation,preview,frames,flat,differences);
    validation.warnings.push(...unitWarnings(preview,next.values,config.reviewIds));
    if(request){
      const sources=gameplaySources(config.files,request,config.brief);
      const unseen=sources.filter(f=>!config.sequences?.has(f.path)).map(f=>f.path);
      validation.action=await actionEvidence(snapshot,preview,signal,inspected,request,sample,unseen,config.independentReview);
    }
    const motion=motionSources(preview,next.manifest.components);
    validation.motionSources=motion;
    if(needsMotion&&!motion.tracks&&!motion.clips&&!motion.custom){
      motion.note='当前只发现图层时间切换，未找到运动轨道、可见视频或自绘组件。片尾变化不能证明主体按要求完成了动作。请自选操作前、中、后的帧核对，按需修订。';
    }
    noteControls(validation,controls);
    // Gameplay already checks the visible transition and its actor. A
    // generic check must not override or duplicate its stronger evidence.
    if(needsMotion&&!changed&&(!request||request.value==='ad')&&!observedChange(config.visualMemo,preview.id,revision)){
      const possible=custom.length||motion.custom||motion.tracks||motion.clips||preview.objects.some(n=>!n.audio&&(
        n.from>0||n.to<preview.timing.duration||n.animation||n.effects?.length||n.component==='Video'||
        n.keys?.some(k=>['x','y','scale','opacity'].some(key=>k[key]!==n.keys[0][key]))));
      if(!possible)throw Object.assign(Error('用户要求动作，但轨道静止且没有画面变化'),{site:{frames,image}});
      validation.motionUnverified=true;
      validation.warnings.push('抽检帧未发现画面变化。可用 video_pick 或 video_frames 自选变化前后的全幅帧补查，或核对运动时段与遮挡');
    }
    config.measure?.('subjects');
    const layers=config.local||config.reviewIds?undefined:layerRequestEvidence(config,preview,next.values);
    const mandatory=new Set(verifiedIds);
    const additionalLayers=layers?.ids.filter(id=>!mandatory.has(id))??[];
    if(layers){
      validation.layering={raw:layers.raw,editable:layers.ids.length,locked:layers.locked};
      if(!layers.ids.length)validation.layering.issue='未找到可单独编辑的可见图层。';
      else if(layers.ids.length===1)validation.layering.issue='当前仅一个可编辑画面层，尚未证明主体能分开修改。';
    }
    if(verifiedIds.length||additionalLayers.length)await withPage({...snapshot,job:{...snapshot.job,mode:'check'}},async({page})=>{
      validation.instances=await verifySubjects(page,preview,verifiedIds,signal,next.values);
      if(!additionalLayers.length)return;
      try{
        const checked=await verifySubjects(page,preview,additionalLayers,signal,next.values);
        validation.instances.push(...checked);
        verifiedIds.push(...additionalLayers);
      }catch(error){
        signal?.throwIfAborted();
        if(error.issue?.code!=='TRACK_BINDING')throw error;
        validation.layering.issue=error.message;
      }
    });
    let localImage;
    if(config.reviewIds){
      const reviewIds=config.reviewIds.filter(id=>preview.objects.some(n=>n.id===id));
      if(!reviewIds.length)throw Error('没有可供画面复核的局部目标');
      config.measure?.('localRender');
      localImage=(await inspect({...snapshot,job:{...snapshot.job,mode:'check',reviewIds}},preview,signal,[])).image;
    }
    const tracks=config.local||config.reviewIds?undefined:trackEvidence(preview,next.values,frames);
    if(config.finalAudio){
      const {auditMix}=await import('./creative-quality.mjs');
      validation.audio=await auditMix(snapshot,preview,{...config,musicRows,split,soundtrack:program.soundtrack},signal);
    }
    return {frames,image,localImage,changed,flat,differences,controls,verified,verifiedIds,validation,drawingDetails,tracks};
}

export function authorFrames(ledger,id,revision){
  if(!revision||!ledger)return [];
  return [...new Set(ledger.summary().drafts
    .filter(r=>r.composition===id&&r.revision===revision&&!r.layer&&!r.cropped&&!r.unusable).flatMap(r=>r.frames))];
}

export const reviewId=(config,program,files)=>hash(JSON.stringify([config,program,files]));
export async function checkWorkspace(folder,signal,shot,includeSite=false,onUpdate,controlMemo={},ledger,verdict){
  const config=readLocal(path.join(folder,'.studio.json'));
  const original=readLocal(path.join(folder,'scene.json'));
  let program=original,normalized;
  if(!config.local)try{
    normalized=prepareDraft(shot!==undefined&&Array.isArray(original?.objects)?visualProgram(original):original,config,{local:config.adEdit});
    program=normalized.program;
  }catch(error){throw Error(JSON.stringify(creationIssue(error,config,original,folder)),{cause:error});}
  if(!program)throw Error('请先写入 scene.json');
  if(config.local){
    if(program.delta&&program.delta.id!==config.target)throw Error('差量超出当前可修改目标');
    const report={status:'pending',message:'局部副本仅预检目标，完整合并与画面验收由宿主执行'};
    return {content:[{type:'text',text:JSON.stringify(report)}],details:report};
  }
  // Preview never earns an inspection receipt, even for one continuous take.
  if(shot!==undefined){
    const duration=Math.round(config.settings.seconds*config.settings.fps);
    const timeline=program.shots??[{name:'全片',from:0,to:duration}];
    if(config.reviewIds||!Number.isSafeInteger(shot)||shot<1||!Array.isArray(timeline)||shot>timeline.length)
      throw Error('请指定已追加的镜头序号，从 1 开始');
    const {from,to}=timeline[shot-1],end=timeline.at(-1).to;
    // Complete only the temporary timeline. Leave all layer clocks absolute,
    // never modify the draft or mark the incomplete scene as inspected.
    const shots=end<duration?[...timeline,{name:'未完成',from:end,to:duration}]:timeline;
    const frames=[...new Set([from-1,from,Math.floor((from+to-1)/2),to-1,to].filter(f=>f>=0&&f<end))];
    const {image,report}=await review(folder,{id:config.id,settings:config.settings,brief:'',
      files:config.files.map(f=>({...f,reference:false,required:false})),intent:{user:{previewOnly:true}}},
      {...visualProgram(program),shots},signal,undefined,{index:shot,frames});
    return {content:[{type:'text',text:JSON.stringify(report)},{type:'image',mimeType:'image/png',data:image}],details:report};
  }
  const prior=readLocal(path.join(folder,'.research.json'),{});
  const sourceReceipts=[...ledger?.summary().sources??[],...(Array.isArray(prior?.sources)?prior.sources:[])];
  const rendering=renderingProgram(program,config);
  const previous=readLocal(path.join(folder,'.inspected.json'));
  const reviewSelection=revision=>({verdict:verdict??previous?.report?.authorVerdict,observed:authorFrames(ledger,config.id,revision)});
  const {image,report,files,scene}=await review(folder,{...config,sourceReceipts,reviewSelection,previewFailures:includeSite||config.previewFailures,onUpdate,controlMemo},rendering,signal).catch(error=>{
    signal?.throwIfAborted();
    const issue=creationIssue(error,config,program,folder);
    if(includeSite&&error.site){
      issue.frames=error.site.frames;
      if(error.site.pair?.length)issue.comparison='拼图之后两张为故障帧试改前、后的合成导出画面';
    }
    throw Object.assign(Error(JSON.stringify(issue),{cause:error}),{site:includeSite&&error.site});
  });
  const receiptId=reviewId(config,program,files);
  if(config.author){
    if(verdict&&(!report.revision||verdict.revision!==report.revision))throw Error('复核画面版本已变化，请重新取帧');
    // Both task inputs and rendered output must match, even if the brief
    // alone changed and the old pixels could still be reproduced.
    if(!verdict&&report.revision&&previous?.id===receiptId&&previous.report?.revision===report.revision&&
      previous.report.authorVerdict?.revision===report.revision)verdict=previous.report.authorVerdict;
    assessRequirements(report,verdict);
    if(config.casualAd&&!config.adEdit){
      const {creativeQuality,reviewContract}=await import('./creative-quality.mjs');
      report.observedFrames=authorFrames(ledger,config.id,report.revision);
      report.quality=creativeQuality(report,verdict,config.brief);
      if(!report.quality.passed)report.review=reviewContract;
    }
    report.coverage=reviewCoverage({scene,frames:report.frames,observed:authorFrames(ledger,config.id,report.revision),
      verdict,validation:report.validation,quality:report.quality});
    report.scopeNote=coverageNote(report.coverage);
    if(report.quality)Object.assign(report.quality,{scope:report.coverage.scope,fullAcceptance:report.coverage.fullAcceptance});
    if(verdict)report.authorVerdict=verdict;
  }else if(verdict)throw Error('该会话由独立复核处理');
  if(original!==program){
    const target=path.join(folder,'scene.json');
    if(hash(JSON.stringify(readLocal(target)))!==hash(JSON.stringify(original)))throw Error('校验期间场景已变化，请重新验收');
    saveJson(target,program,0);
    if(normalized.linkRepair)report.linkRepair=true;
    if(normalized.soundRepair)report.soundRepair=true;
  }
  if(report.validation.requirements?.issues.length)report.next=report.validation.requirements.issues.join(' · ');
  // Later tool writes may leave scene.json or the drawing tree incomplete.
  // Publish both together and only after a full (never a shot) check.
  saveJson(path.join(folder,'.inspected.json'),{id:receiptId,program,files,scene,report},0);
  const details=controlMemo.controls?.length?{...report,controlProof:controlMemo}:report;
  return {content:[{type:'text',text:JSON.stringify(report)},{type:'image',mimeType:'image/png',data:image}],details};
}

export async function reviewMerged(directory,doc,id,signal,assertions,sets,checks){
  return inCopy(directory,doc,async root=>{
    signal.throwIfAborted();
    stageChecks(root,id,checks);
    const {pending}=checkPositionProject(root,{requireLayers:true,edits:true});
    const snapshot=await prepare({directory:root,id});
    const controls=await auditControls(snapshot,{signal,pending});
    const scene=doc.manifest.compositions.find(s=>s.id===id);
    const validation=verifyEvents(scene,doc.values,assertions);
    validation.categories=verifyCategories(scene,doc.values,assertions,sets);
    noteControls(validation,controls);
    const ids=[...new Set([...(scene.trackIds??[]),...validation.categories.flatMap(c=>c.ids)])];
    const customNames=new Set(doc.manifest.components?.map(c=>c.name));
    const custom=scene.objects.filter(row=>customNames.has(row.component));
    const {frames,flat,differences}=await inspect(snapshot,scene,signal,custom,undefined,{ids,validation});
    visualEvidence(validation,scene,frames,flat,differences);
    if(ids.length)await withPage({...snapshot,job:{...snapshot.job,mode:'check'}},async({page})=>{
      validation.instances=await verifySubjects(page,scene,ids,signal,doc.values);
    });
    if(assertions?.gameplay)validation.action={raw:assertions.gameplay.raw,frames,changes:[]};
    assessRequirements({validation,frames});
    return validation;
  });
}

// Native and authoring callers share the control probe and evidence format.
// Rendering is explicit on project transports so a structural check stays cheap.
export function drawingSources(root,snapshot){
  const sources={};
  for(const input of snapshot.inputs)if(input.startsWith('drawing:')){
    const file=input.slice(8);
    sources[file]=sourceText(root,file);
  }
  return sources;
}
// Only reuse control probes within the same task and exact output digest.
const controlMemos=new WeakMap();
export async function verifyNative(root,id,signal,ledger,shot,review,controlProgress,references,mediaRoot=root){
  const start=performance.now();
  const {checkDesktopProject}=await import('../src/migration.mjs');
  const report=checkDesktopProject(root,{edits:shot===undefined,editSession:ledger});
  const prepared=performance.now();
  const snapshot=await prepare({directory:root,id});
  const ready=performance.now();
  snapshot.job.isolated=true;
  const scene=snapshot.job.manifest.compositions.find(s=>s.id===snapshot.job.scene.id);
  if(review&&review.revision!==outputRevision(snapshot))throw Error('复核画面版本已变化，请重新取帧');
  if(!shot&&snapshot.job.manifest.art)await checkDrawings(root);
  const plan=ledger?.plan?.(scene.id);
  const task=authoring(ledger,scene.id);
  try{
    if(shot!==undefined){
      const timeline=plan?.original.shots??scene.shots??[{from:0,to:snapshot.job.scene.duration}];
      const item=timeline[shot-1];
      if(!Number.isInteger(shot)||!item)throw Error('请指定已追加的镜头序号，从 1 开始');
      const {from,to}=item;
      const selected=[...new Set([from-1,from,Math.floor((from+to-1)/2),to-1,to].filter(f=>f>=0&&f<timeline.at(-1).to))];
      const {frames,image,flat}=await inspect(snapshot,scene,signal,[],selected);
      const details={status:'preview',final:false,shot,frames,flat,revision:outputRevision(snapshot)};
      return {details,content:[{type:'text',text:JSON.stringify(details)},{type:'image',mimeType:'image/png',data:image}]};
    }
    const requirementRevision=task.requirementRevision??0;
    if(plan?.config&&(plan.config.requirementRevision??0)!==requirementRevision)
      throw Error('需求已更新，请通过 video_patch 或 video_write 更新工作稿后再核对');
    if(plan?.deferred)throw Error('草稿尚未完成，'+plan.deferred);
    checkTaskMedia(task,scene,snapshot.job.values);
    const program=plan?.original??{};
    const owner=plan??ledger;
    const design=task.design;
    const previous=task.review?.design===design?.revision?task.review?.verdict:undefined;
    const verdictFor=revision=>review??(previous?.revision===revision?previous:undefined);
    if(owner&&!controlMemos.has(owner))controlMemos.set(owner,{});
    const brief=task.prompt===undefined?plan?.config?.brief??'':effectiveBrief(task);
    const profile=task.casualAd;
    const config={...(plan?authorAudio({...plan.config,brief},program):{id:scene.id,brief}),
      files:refreshTaskFiles(mediaRoot,snapshot.job.manifest,task,program,plan?.config?.files),
      casualAd:profile??plan?.config?.casualAd,
      visualMemo:ledger,performance:{visualCacheHit:false},controlProgress,controlMemo:owner?controlMemos.get(owner):undefined};
    // A note without a content revision belongs to the originally compiled file.
    const replaced=new Set(config.files.filter(f=>Object.hasOwn(f,'compiledVersion')).map(f=>f.path));
    const receiptsByPath=new Map((program.references??[]).filter(r=>r.revision||!replaced.has(r.path)).map(r=>[r.path,r]));
    const imported=new Map(task.externalObservations);
    const allowed=new Set(config.files.filter(f=>f.reference&&f.kind==='video').map(f=>f.path));
    for(const row of references??[]){
      if(!allowed.has(row.path))throw Error('不在当前视频参考清单 '+row.path);
      if(!row.nativeFrames&&!(row.frames?.length&&[row.composition,row.motion,row.rhythm].every(s=>s?.trim())))
        throw Error('外部观察请提供 frames、composition、motion、rhythm，或 nativeFrames 像素依据');
      imported.set(row.path,{...row,nativeFrames:row.nativeFrames?.map(frame=>({...frame,revision:row.revision}))});
    }
    for(const [asset,row] of imported)if(allowed.has(asset))receiptsByPath.set(asset,row);
    let notes=[...receiptsByPath.values()];
    const digests=new Map();
    if(plan||task.prompt||task.design||references?.length){
      config.sequences=new Set();
      const fresh=new Set(references?.map(r=>r.path));
      const remembered=new Set([...imported.keys()].filter(asset=>!fresh.has(asset)));
      const receipts=await observedReferences(root,snapshot.job.manifest,config.files,
        ledger?.summary().sources,signal,config.sequences,notes,digests,remembered);
      for(const asset of imported.keys())if(!fresh.has(asset)&&!remembered.has(asset)){
        imported.delete(asset);
        receiptsByPath.delete(asset);
      }
      notes=[...receiptsByPath.values()];
      config.referenceEvidence=checkReferenceAnalysis({...program,references:notes},config.files,receipts,{allowMissing:true}).map(item=>{
        const row=receiptsByPath.get(item.asset);
        if(!row?.revision)return {...item,revision:digests.get(item.asset)};
        return {...item,revision:digests.get(item.asset),reportedFrames:row.frames??row.nativeFrames?.map(f=>f.frame),source:row.nativeFrames?'verifiedPixels':item.source};
      });
      config.reviewSelection=revision=>({verdict:verdictFor(revision),observed:authorFrames(ledger,scene.id,revision)});
    }
    const files=plan?.drawings??drawingSources(root,snapshot);
    const custom=plan?checkDrawingBindings(scene,snapshot.job.manifest.components??[],files,config.files):[];
    const subjects=[...new Set([...(scene.trackIds??[]),...ledger?.subjects(scene)??[]])];
    if(subjects.some(id=>!scene.objects.some(n=>n.id===id)))throw Error('已声明的独立主体缺失，请重新提交分层绑定');
    if(config.intent)reviewChoices(program,scene,config.intent,{portable:snapshot.job.manifest.resources?.portable??[],explicit:new Set()},plan.assets);
    if(scene.objects.some(n=>n.audio||n.component==='Video')){
      if(!config.finalAudio)config.autoSound=false;
      config.finalAudio=true;
      config.settings??={fps:scene.fps,width:scene.width,height:scene.height,seconds:scene.timing.duration/scene.fps};
      config.brief??='';
    }
    const revision=outputRevision(snapshot);
    const usage=ledger?.summary();
    // Reuse only the expensive checks. Assess user requirements, approvals
    // and the creative verdict separately against live evidence on every call.
    const needsMotion=plan?.needsMotion??motionRequested(brief);
    const key=ledger&&hash(JSON.stringify([revision,program,files,report.pending,subjects,needsMotion,plan?.split,
      config.settings,config.intent,config.assertions,config.files,config.brief,config.finalAudio,config.autoSound,config.casualAd,requirementRevision,
      config.referenceEvidence,[...config.sequences??[]],usage?.sources,usage?.audio,
      verdictFor(revision)?.evidence?.gameplay,authorFrames(ledger,scene.id,revision),
      needsMotion?ledger.frameEvidenceVersion?.():undefined]));
    const cached=ledger&&auditMemos.get(ledger);
    signal?.throwIfAborted();
    const hit=!!cached&&key===cached.key;
    const audit=hit?structuredClone(cached.value):await auditScene({snapshot,preview:scene,next:snapshot.job,
      program,config,signal,pending:report.pending,custom,files,subjects,needsMotion,
      musicRows:program.objects?.filter(n=>n.sound?.kind==='music'),split:plan?.split});
    signal?.throwIfAborted();
    if(ledger&&!hit)auditMemos.set(ledger,{key,value:structuredClone(audit)});
    config.performance.auditCacheHit=hit;
    if(hit)Object.assign(config.performance,{visualCacheHit:true,visualMs:0});
    const assetRevisions=plan&&await mediaRevisions(mediaRoot,snapshot,ledger,digests,signal,usage);
    const {frames,image,controls,changed,flat,validation}=audit;
    const details={composition:scene.id,frames,controls,changed,flat,validation,
      ...config.referenceEvidence?.length?{referenceEvidence:config.referenceEvidence}:{},revision};
    if(requirementRevision!==(task.requirementRevision??0)||profile!==task.casualAd)throw Error('核对期间需求更新，请重新检查');
    if(design!==task.design)throw Error('设计稿已更新，请重新检查');
    if(references||task.externalObservations)task.externalObservations=imported;
    if(review)task.review={design:design?.revision,verdict:review};
    const verdict=verdictFor(details.revision);
    const requirements=assessRequirements(details,verdict);
    // A successful render is not evidence of a semantic check. Keep a
    // separate result for native callers that did not request any outcomes.
    if(!requirements.items.length)requirements.status='not_requested';
    details.delivery=assessDelivery({task,details,review:verdict,ledger,scene,values:snapshot.job.values,
      components:snapshot.job.manifest.components,observed:authorFrames(ledger,scene.id,details.revision)});
    for(const item of config.referenceEvidence??[])if(item.source==='unverified'){
      details.delivery.status='unverified';
      details.delivery.issues.push('参考视频 '+item.asset+' 暂无观察记录，可用 video_pick 或 video_verify.references 补交。');
    }
    const pending=[...new Set([...details.delivery.issues,...requirements.issues])];
    if(pending.length)details.next=pending.join(' · ');
    const sheets=ledger?.sheetFrames?.(details.revision)??[];
    if(plan){
      const {productionEvidence}=await import('./production-evidence.mjs');
      details.observations=productionEvidence(config.files,{...program,references:notes},
        {assets:plan.assets,referenceEvidence:config.referenceEvidence,assetRevisions,revision},ledger);
    }
    if(config.casualAd){
      const {creativeQuality,reviewContract}=await import('./creative-quality.mjs');
      const observedFrames=authorFrames(ledger,scene.id,details.revision);
      details.quality=creativeQuality({validation,frames:sheets,changed,observedFrames},verdict,config.brief);
      if(!verdict)details.review=reviewContract;
    }
    details.coverage=reviewCoverage({scene,frames,sheets,goals:design?.outcomes,observed:authorFrames(ledger,scene.id,details.revision),verdict,validation,quality:details.quality});
    details.scopeNote=coverageNote(details.coverage);
    if(details.quality)Object.assign(details.quality,{scope:details.coverage.scope,fullAcceptance:details.coverage.fullAcceptance});
    details.performance={structureMs:Math.round(prepared-start),prepareMs:Math.round(ready-prepared),
      verificationMs:Math.round(performance.now()-ready),...config.performance};
    return {details,content:[{type:'text',text:JSON.stringify(details)},{type:'image',mimeType:'image/png',data:image}]};
  }catch(error){
    if(!Number.isSafeInteger(error.issue?.frame))throw error;
    const {frames,image,pair}=await failureSite(snapshot,scene,signal,error.issue);
    const details={...error.issue,frames,revision:outputRevision(snapshot),
      comparison:pair.length?'拼图之后两张为故障帧试改前、后的合成导出画面':undefined};
    return {details,isError:true,content:[{type:'text',text:JSON.stringify(details)},{type:'image',mimeType:'image/png',data:image},...pair]};
  }
}
