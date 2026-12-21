import {stageOf,resumeInfo,resumeBody,keepOrigin} from './creation-stages.mjs';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {hash} from '../../../src/files.mjs';
import {rate,wave} from '../../../scripts/render/pcm.mjs';
import {listMedia,importMedia} from '../../../runtime/media-library.mjs';
import {checkpointBytes,clearCheckpoint,saveCheckpoint,protectEdits,preflight,mergeTracks,requestScope,changedLayers,startBaseline,verifyBaseline,candidateDigest,rebaseCreation,creationLocks as busy,creationFile,readLocal,checkDocument,sampleDocument,backUp} from '../../../runtime/trial.mjs';
import {briefSettings} from '../../../runtime/src/brief.mjs';
import {storyboard,createDocument,replaceScene} from '../../../runtime/src/story.mjs';

// Short original transients. Reuse one immutable asset per timbre in a run.
export function chime(kind) {
  const tau=Math.PI*2;
  const samples=new Float32Array(Math.ceil(.5*rate));
  for(let i=0;i<samples.length;i++) {
    const t=i/rate;
    const env=Math.min(1,t*180)*Math.exp(-10*t)*Math.min(1,(.5-t)*25);
    const tone=kind==='rise'?Math.sin(tau*(330*t+820*t*t)):kind==='pop'?
      Math.sin(tau*(190*t+5*(1-Math.exp(-30*t))))*Math.exp(-9*t):
      Math.sin(tau*660*t)+.35*Math.sin(tau*990*t);
    samples[i]=env*tone*7800;
  }
  return wave(samples);
}
function withCues(input,settings,files,effects){
  return storyboard(input,settings,files).map((shot,i)=>{
    const cue=input[i].cue;
    return Number.isInteger(cue)&&effects?.[cue]?{...shot,cue}:shot;
  });
}

export async function creation(ctx,body) {
  const {action,id,doc,prompt}=body;
  const fullScene=run=>['legacy','new'].includes(requestScope(
    doc.manifest.compositions.find(c=>c.id===id),run.request,doc.values).kind);
  const {directory,signal,state,remember}=ctx;
  const primary=creationFile(directory,id,body.session);
  const recovery=primary+'.checked';
  const digest=hash(JSON.stringify(doc));
  const priorRun=readLocal(primary);
  const originFile=primary+'.origin',workFile=primary+'.work';
  const browse=action==='resumeCreation';
  const origin=browse||body.original||body.resumeStage?readLocal(originFile):undefined;
  const pending=browse||action==='plan'?readLocal(workFile):undefined;
  const work=pending?.parent===priorRun?.run&&pending?.digest===digest?pending:undefined;
  const needsChecked=browse||action==='plan'||(body.sourceRun??body.run)!==priorRun?.run;
  const checked=needsChecked?readLocal(recovery):undefined;
  const available=checked&&checked.parent===priorRun?.run&&checked.digest===digest&&checked.previewOnly;
  const archived=!!(body.original&&origin&&origin.digest===digest&&body.run===origin.run&&action==='createShot');
  const resume=archived||available&&(browse||body.run===checked.run);
  const file=resume?recovery:primary;
  const existing=archived?origin:resume?checked:priorRun;
  const describe=run=>({repair:resumeInfo(run),stage:run.stage,interruption:run.interruption,run:run.run,prompt:run.prompt,settings:run.settings,files:run.agent?run.files.filter(f=>f.reference||f.required||run.report?.assets?.includes(f.path)):run.files,shots:run.shots,
    scoped:!!run.proposal&&!!run.impact,agent:run.agent,intent:run.intent,choices:run.choices,report:run.report,autoMedia:!!run.autoMedia,effects:run.effects,done:run.parts.length,snapshot:run.snapshot,stale:run.digest!==digest});
  if(browse){
    const progress=existing&&describe(existing);
    const repair=resumeInfo(work)??(!progress?.stale?progress?.repair:undefined);
    return {progress,repair,origin:origin?.digest===digest?describe(origin):undefined,busy:busy.has(primary)};
  }
  if(busy.has(primary))throw Error('该合成正在生成，请稍后再试');
  busy.add(primary);
  try {
    if(action==='plan') {
      if(typeof prompt!=='string'||!prompt.trim())throw Error('请填写要求');
      const resumeSource=body.resumeStage?[work,available?checked:null,origin].find(r=>r&&r.run===body.sourceRun):undefined;
      if(body.resumeStage)body=resumeBody(directory,resumeSource,body);
      if(available&&(checked.interruption||checked.stage))keepOrigin(originFile,checked);
      const settings=briefSettings(body.keepSettings?'':prompt,body.settings,body.manualCount);
      const media=listMedia(directory,doc.manifest).filter(f=>!doc.manifest.resources?.assets?.[f.path]?.removed);
      const prior={},current=doc.manifest.compositions.find(c=>c.id===id);
      const finishBaseline=startBaseline(directory,body,media);
      const scope=requestScope(current,body,doc.values);
      if(scope?.kind==='legacy'&&current.trackIds?.length){
        prior.linked={objects:current.objects.map(n=>[n.id,n.component,n.parentId]),trackIds:current.trackIds,
          events:current.timing.events.filter(e=>e.sources),detached:current.trackState?.detached};
      }
      if(body.conversation?.length && Array.isArray(body.conversation)){
        prior.conversation=body.conversation.slice(-8).map(t=>({prompt:String(t.prompt).slice(0,2000),result:String(t.result).slice(0,1800)}));
      }
      let source=existing;
      if(body.sourceRun&&body.sourceRun!==existing?.run)
        source=available&&body.sourceRun===checked.run?checked:existing?.versions?.find(v=>v.run===body.sourceRun);
      if(resumeSource)source=resumeSource;
      if(body.sourceRun&&(!source||source.digest!==digest))throw Error('选中的版本已过期，请重新选择预览');
      if(source?.shots && body.session&&!resumeSource)prior.previousShots=source.shots.map(({name,title,seconds,body,layout,background,accent,media})=>
        ({name,title,seconds,body,layout,background,accent,media:source.files[media]?.name}));
      const {studioAgent}=await import('./studio-agent.mjs');
      const runId=randomUUID();
      let fallback,partialWork;
      const onWork=partial=>{
        if(signal.aborted)return;
        const item={...partial,run:runId,parent:priorRun?.run,digest,parts:[],prompt:ctx.brief?.()??prompt,
          baseline:finishBaseline(partial),previewOnly:true};
        item.candidate=candidateDigest(item);
        saveCheckpoint(workFile,item);
        partialWork=item;
      };
      const onChecked=partial=>{
        const item={...partial,run:runId,parent:priorRun?.run,digest,parts:[],prompt:ctx.brief?.()??prompt,
          baseline:finishBaseline(partial)};
        item.candidate=candidateDigest(item);
        saveCheckpoint(recovery,item);
        fallback=item;
      };
      const discardChecked=()=>{
        if(partialWork){
          if(work)saveCheckpoint(workFile,work);
          else clearCheckpoint(workFile);
          partialWork=undefined;
        }
        if(!fallback)return;
        if(available)saveCheckpoint(recovery,checked);
        else clearCheckpoint(recovery);
        fallback=undefined;
      };
      let plan;
      try{
        const continueChecked=!!resumeSource||!!(available&&source===checked&&body.sourceRun===checked.run&&
          !checked.intent?.user?.previewOnly&&!body.newVideo&&checked.baseline&&
          fullScene(checked));
        if(continueChecked&&!resumeSource){
          if(candidateDigest(checked)!==checked.candidate)throw Error('候选已变化，请重新预览');
          verifyBaseline(directory,checked.baseline,body);
          body={...body,autoSound:checked.checkConfig?.autoSound===true};
        }
        if(resumeSource&&!fullScene(resumeSource))throw Error('请从原来的局部选区继续');
        plan=await studioAgent({...ctx,runId,onChecked,onWork,discardChecked,continueChecked,resumeSource},body,media,prior,body.session?source:undefined);
        signal.throwIfAborted();
      }catch(error){
        // A pause preserves unverified edits alongside the selected preview.
        // If resuming a preview, the newer source remains in .work.
        if(signal.aborted&&available&&partialWork&&fallback)saveCheckpoint(recovery,checked);
        const detail=String(error.message??error).replaceAll(directory,'工程').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]').slice(0,500);
        if(!fallback||signal.aborted||error.scopeConflict){
          if(partialWork&&!signal.aborted){
            partialWork.interruption=detail;
            partialWork.candidate=candidateDigest(partialWork);
            saveCheckpoint(workFile,partialWork);
          }
          throw error;
        }
        fallback.interruption='生成中断，'+detail;
        fallback.conflict.reason=fallback.interruption+'。已恢复上次通过全片检查的版本，重新验收前仅供预览。';
        fallback.candidate=candidateDigest(fallback);
        try{saveCheckpoint(recovery,fallback);}catch{ /* Keep the last valid receipt. */ }
        if(!partialWork)clearCheckpoint(workFile);
        if(partialWork){
          partialWork.interruption=fallback.interruption;
          partialWork.candidate=candidateDigest(partialWork);
          saveCheckpoint(workFile,partialWork);
        }
        return {progress:{...describe(fallback),repair:resumeInfo(partialWork??fallback)}};
      }
      if(plan.report?.quality&&!plan.report.quality.passed){
        const interruption='验收未完成，'+plan.report.quality.issues.join(' · ');
        onChecked({...plan,previewOnly:true,interruption,conflict:{reason:interruption,options:[]}});
        clearCheckpoint(workFile);
        return {progress:describe(fallback)};
      }
      if(!plan.final&&!plan.previewOnly){
        protectEdits(doc,id);
        try{mergeTracks(doc,id,plan.scene,plan.request);}
        catch(error){
          // The standalone render passed review, but it cannot carry over
          // manual overrides. Structural errors still keep the last checkpoint.
          if(!error.manualTrackConflict)throw error;
          plan.previewOnly=true;
          plan.conflict={reason:'关联轨道无法合并，仅供预览。'+error.message,options:[]};
        }
      }
      const run={run:runId,prefix:'ad-'+randomUUID().slice(0,8),digest,prompt:ctx.brief?.()??prompt,settings,...plan,parts:[],baseline:finishBaseline(plan)};
      // Only the editor's recent preview branches can be resumed. Keep source
      // inside the same private checkpoint so deleting the chat removes it.
      if(existing?.digest===digest&&body.session&&run.agent){
        const {run:key,program,drawings,files,shots}=existing;
        run.versions=[...(existing.versions??[]),{run:key,digest,program,drawings,files,shots,layerIds:existing.scene?.objects.map(n=>n.id),intent:existing.intent,previewOnly:existing.previewOnly}].slice(-7);
        while(run.versions.length&&Buffer.byteLength(JSON.stringify(run.versions))>6_000_000)run.versions.shift();
      }
      run.candidate=candidateDigest(run);
      while(run.versions?.length&&Buffer.byteLength(JSON.stringify(run))>checkpointBytes-100_000)run.versions.shift();
      if(Buffer.byteLength(JSON.stringify(run))>checkpointBytes-100_000)throw Error('候选和基线超出本地记录大小，请精简本次范围。原预览已保留');
      // Commit the reviewed result before optional history or backup I/O.
      // createShot and verifyCreation still check all dependencies before use.
      saveCheckpoint(file,run);
      // Parent/run matching keeps an obsolete receipt inert even if cleanup fails.
      try{clearCheckpoint(recovery);clearCheckpoint(workFile);}catch{}
      try{
        run.snapshot=backUp(directory,doc,'生成前 · '+id);
        saveCheckpoint(file,run);
      }catch{
        return {progress:describe(run),snapshotPending:true};
      }
      return {progress:describe(run)};
    }
    const refresh=action==='verifyCreation'&&body.allowRebase===true&&existing?.impact&&existing.proposal&&(
      existing.digest!==digest||existing.baseline?.version!==body.version||existing.baseline?.revision!==body.revision);
    const revalidate=action==='revalidateCreation';
    if(!['createShot','verifyCreation','revalidateCreation'].includes(action)||!existing||existing.run!==body.run||!refresh&&existing.digest!==digest)
      throw Error('草稿或生成任务已变化，请重新规划。已保留合成 '+id+' 的原结果 '+(existing?.scene?.objects?.map(n=>n.id).join('、')??''));
    if(existing.baseline){
      if(!refresh){
        if(resume&&action==='createShot'&&existing.baseline.version!==body.version&&existing.checkConfig){
          if(candidateDigest(existing)!==existing.candidate)throw Error('候选已变化，请重新预览');
          verifyBaseline(directory,existing.baseline,{...body,version:existing.baseline.version});
          if(!archived)keepOrigin(originFile,existing);
          existing.baseline={...existing.baseline,version:body.version};
          existing.candidate=candidateDigest(existing);
        }
        try{verifyBaseline(directory,existing.baseline,body);}
        catch(error){throw Error('候选已保存。'+error.message,{cause:error});}
      }
      if(candidateDigest(existing)!==existing.candidate)throw Error('候选或需求修订已变化，请重新预览');
    }else if(!existing.agent||!preflight(doc,id))protectEdits(doc,id);
    let run=existing;
    if(action==='verifyCreation'){
      const requirements=run.report?.validation?.requirements;
      if(requirements?.status==='failed')throw Error(requirements.issues.join(' · ')||'方案未通过需求检查');
      if(run.stage?.ad&&run.report?.quality?.passed!==true||!run.previewDigest||run.previewOnly||!run.parts.length||run.candidate!==body.candidate||
        run.intent?.revision!==body.intentRevision||run.previewDigest!==body.resultDigest)
        throw Error('方案、需求或预览已变化，已保留草稿，请重新预览');
      if(!run.snapshot){
        try{
          run.snapshot=backUp(directory,doc,'应用前 · '+id);
          saveCheckpoint(file,run);
        }catch{throw Error('预览已保存，无法创建恢复快照。请检查记录目录后重新应用');}
      }
      if(!refresh){
        if(run.final)checkDocument(directory,state,run.final,id);
        // "verified" is the compatibility receipt for applying this exact
        // preview. Pending creative observations remain visible separately.
        return {verified:true};
      }
      run=rebaseCreation(directory,run,body);
      const {reviewMerged}=await import('./studio-agent.mjs');
      run.report.validation=await reviewMerged(directory,run.final,id,signal,run.assertions,run.report.validation?.categories,run.program?.checks);
    }
    const recoverable=!!(resume&&run.agent&&run.baseline&&run.program&&!run.intent?.user?.previewOnly&&
      fullScene(run));
    const index=run.parts.length;
    if(!refresh&&index!==body.done)throw Error('生成进度已变化，请重新打开任务');
    if(run.agent){
      const originalBase=run.baseline;
      if(resume&&!archived&&run.interruption)keepOrigin(originFile,run);
      if(revalidate){
        if(stageOf(run)?.ad)throw Error('广告需继续完成玩法、画面与声音验收，请选择继续修复并生成');
        if(!recoverable||!index||!run.previewDigest)throw Error('请先查看可恢复的整片预览');
        protectEdits(doc,id);
      }
      // Opening a protected preview cannot promote it. Use its exact saved
      // layers when no generated WAV needs reconstruction. Final acceptance
      // always recompiles and reviews the whole resumed version.
      const storedPreview=resume&&stageOf(run)?.ad&&(!run.program.objects.some(n=>n.sound)||run.generatedSounds?.length>0);
      if(revalidate||resume&&!storedPreview&&(!index||stageOf(run)?.ad)&&run.checkConfig){
        const finish=startBaseline(directory,{...body,prompt:run.prompt,files:originalBase.paths},listMedia(directory,doc.manifest));
        const {reviewRecovery}=await import('./studio-agent.mjs');
        await reviewRecovery(ctx,run,revalidate);
        verifyBaseline(directory,originalBase,body);
        run.baseline=finish(run);
      }
      if(revalidate){
        run.run=randomUUID();
        run.revalidated=true;
        run.previewOnly=false;
        delete run.parent;
        delete run.conflict;
        delete run.interruption;
      }
      const {attachDrawings,rememberArt}=await import('../../../runtime/generated-art.mjs');
      const {next,sources}=run.final&&run.program?attachDrawings(directory,doc,run.program,run.drawings,id):
        run.final?{next:run.final}:attachDrawings(directory,run.previewOnly&&run.conflict?replaceScene(doc,id,run.scene):
          mergeTracks(doc,id,run.scene,run.request),run.program,run.drawings,id);
      if(run.final&&next.manifest.art!==run.final.manifest.art)throw Error('绘制版本已变化，请重新预览');
      if(sources)rememberArt(directory,next.manifest,sources);
      checkDocument(directory,state,next,id);
      const {frames,layers,animated,assets,simulated,verified}=run.report;
      const changes=run.impact?.entries.filter(e=>e.kind==='direct'||e.kind==='linked');
      const event=changes?.find(e=>e.event);
      const at=event?next.manifest.compositions.find(c=>c.id===id).timing.events.find(e=>e.id===event.id).base:
        changes?Math.max(changes[0].from,Math.min(changes[0].to-1,run.request.frame??frames[Math.floor(frames.length/2)])):frames[Math.floor(frames.length/2)];
      ctx.report?.({phase:'render'});
      const moments=event?[at,...[at-1,at+1].filter(f=>f>=0&&f<run.scene.timing.duration)]:[at];
      const [image,...after]=await sampleDocument(directory,next,id,moments,signal);
      const [original,...before]=await sampleDocument(directory,doc,id,moments,signal);
      signal.throwIfAborted();
      if(run.baseline)verifyBaseline(directory,run.baseline,body);
      if(run.baseline){
        run.previewDigest=hash(JSON.stringify(next));
        run.candidate=candidateDigest(run);
      }
      if(revalidate){
        await ctx.assertCurrent?.();
        signal.throwIfAborted();
        verifyBaseline(directory,originalBase,body);
        run.snapshot=backUp(directory,doc,'重新验收前 · '+id);
        saveCheckpoint(primary,run);
        try{clearCheckpoint(recovery);}catch{}
      }
      if(refresh){
        await ctx.assertCurrent?.();
        saveCheckpoint(file,run);
      }
      if(!index){
        run.parts=[{}];
        if(!archived&&!(resume&&stageOf(run)?.ad))saveCheckpoint(file,run);
        if(!archived&&!run.interruption)remember(directory,{action:'generate',answer:run.answer,run:run.run,prompt:run.prompt,composition:id,result:[run.shots[0].name]});
      }
      const result={original:archived,recoverable:recoverable&&!revalidate,revalidated:run.revalidated,sounds:run.generatedSounds,refreshed:!!refresh,candidate:run.previewOnly?undefined:run.candidate,progress:describe(run),snapshotPending:!run.snapshot&&!run.previewOnly,drawings:run.drawings,image,next,compare:[original,image],adjacent:before.map((part,i)=>[part,after[i]]),conflict:run.conflict,previewOnly:run.previewOnly};
      if(changes){
        const affected=[...new Set(changes.map(e=>e.id))],outside=[...new Set(run.impact.entries.filter(e=>e.kind==='outside').map(e=>e.id))];
        const direct=changes.filter(e=>e.kind==='direct');
        const names={drawing:'绘制颜色',size:'尺寸',keys:'运动轨迹',pivot:'位置',effects:'效果',content:'内容',props:'样式',add:'新增',delete:'删除',parentId:'调整分组'};
        const fields=[...new Set(direct.map(e=>names[e.path[0]]??e.path[0]))];
        const summary=event?event.id+' 第 '+at+' 帧，参与对象从 '+event.before.length+' 个改为 '+event.value.length+' 个。':
          run.impact.scope.kind==='structure'?direct.map(e=>names[e.path[0]]+' '+e.id).join('、')+'。':
          direct.length>1?direct.map(e=>e.id+' 第 '+e.from+'–'+(e.to-1)+' 帧 '+(names[e.path[0]]??e.path[0])).join('、')+'。':
          direct[0].id+' 在第 '+direct[0].from+'–'+(direct[0].to-1)+' 帧修改了'+fields.join('、')+'。';
        return {...result,affected,outside,summary:summary+(run.impact.motion??''),visual:{frame:at,changed:image.src!==original.src},
          changes:changes.map(e=>({
          label:(e.via??[e.id]).join(' → ')+' · '+(e.fields??e.path).join('.')+' · '+(e.event?at:e.from+'–'+(e.to-1)),
          before:e.before,after:e.value,frame:e.event?at:e.from,id:e.id}))};
      }
      const affected=changedLayers(doc,next,id);
      const replacesScene=!run.previewOnly&&!run.final&&!doc.manifest.compositions.find(c=>c.id===id).trackIds?.length;
      return {...result,replacesScene,affected,summary:run.previewOnly?'独立方案仅供预览，原稿保持不变。':'本次修改涉及 '+affected.length+' 个图层。',
        changes:[{label:run.shots[0].name,after:layers+' 层 · '+animated+' 层含动画轨道 · '+assets.length+' 个素材 · 抽检 '+frames.length+' 帧 · 模拟编辑 '+simulated+' 次'+(verified?' · 专项验收 '+verified.length+' 项':'')},
          ...[run.report.validation?.motionSources?.note,...run.report.validation?.warnings??[]].filter(Boolean).slice(0,8).map(after=>({label:'复核提示',after})),
          ...(run.previewOnly?[{label:'独立方案',after:'仅预览，原工程未修改'}]:[]),
          ...(sources?[{label:'TSX · '+next.manifest.art,after:Object.keys(run.drawings).join(' · ')}]:[]),
          ...(run.references??[]).map(r=>({label:r.path,after:[r.composition,r.motion,r.rhythm].join(' · ')}))]};
    }
    // Resume checkpoints written by older versions only.
    if(!index)run.shots=withCues(body.shots??run.shots,run.settings,run.files,run.effects);

    if(run.bedScore&&!run.files.some(f=>f.kind==='audio')){
      const {synth,stems}=await import('../../../runtime/src/sound.mjs');
      for(const [i,voice] of stems(run.bedScore).entries()){
        const bed=await importMedia(directory,doc.manifest,'VB-music-'+i+'.wav',Readable.from(Buffer.from(synth(voice))));
        run.files.push(bed);
        run.sounds={...run.sounds,['bed'+i]:bed};
      }
    }
    let shot,sound;
    while(run.parts.length<run.shots.length){
      signal.throwIfAborted();
      shot=run.shots[run.parts.length];
      ctx.report?.({phase:'shot',index:run.parts.length+1,total:run.shots.length});
      sound=run.effects?.[shot.cue];
      if(!sound&&shot.sound!=='none'){
        run.sounds??={};
        sound=run.sounds[shot.sound];
        if(!sound){
          sound=await importMedia(directory,doc.manifest,'VidBricks-'+shot.sound+'.wav',Readable.from(chime(shot.sound)));
          run.sounds[shot.sound]=sound;
          saveCheckpoint(file,run);
        }
      }
      const duration=run.cueLengths?.[shot.cue];
      run.parts.push({kind:shot.sound,sound:sound&&duration>0?{...sound,duration}:sound});
      if(run.parts.length===run.shots.length)break;
      saveCheckpoint(file,run);
    }
    const next=createDocument(doc,id,run);
    checkDocument(directory,state,next,id);
    const current=shot??run.shots.at(-1);
    const at=Math.floor((current.from+current.to)/2);
    ctx.report?.({phase:'render'});
    const image=await sampleDocument(directory,next,id,at,signal);
    signal.throwIfAborted();
    const finished=run.parts.length===run.shots.length;
    if(shot)saveCheckpoint(file,run);
    const progress=describe(run);
    if(!finished)return {progress,image,sound};
    if(shot)remember(directory,{action:'generate',run:run.run,prompt:run.prompt,composition:id,result:run.shots.map(s=>s.name)});
    return {progress,image,sound,sounds:Object.values(run.sounds??{}),next,replacesScene:true,compare:[await sampleDocument(directory,doc,id,at,signal),image],
      changes:run.shots.map(s=>({label:s.name+' · '+s.from+'–'+(s.to-1),after:[s.title,s.body,s.price,s.button].filter(Boolean).join(' · ')}))};
  } finally {busy.delete(primary);}
}
