import {relatedIssues} from '../../../runtime/creation-diagnostics.mjs';
import {casualAd} from '../../../runtime/src/game-creative.mjs';
import {candidateDigest,readLocal,saveCheckpoint,verifyBaseline} from '../../../runtime/trial.mjs';
export {fingerprint} from '../creation-loop.mjs';

export function stageOf(run){
  if(!run)return;
  const audio=/音效|配乐|声部|音符|音轨|SFX_LINK|audio/i.test(run.interruption);
  if(run.stage?.name==='scene'&&audio)return {...run.stage,name:'audio'};
  if(run.stage)return run.stage.name==='ready'?undefined:run.stage;
  if(!run.previewOnly||!run.checkConfig)return;
  const ad=run.checkConfig.casualAd||casualAd(run.prompt);
  return {name:audio?'audio':'scene',ad:!!ad,legacy:true};
}

export function resumeInfo(run){
  const stage=stageOf(run);
  if(!stage||!run.baseline||!run.program||run.intent?.user?.previewOnly)return;
  return {stage,run:run.run,prompt:run.prompt,settings:run.settings,interruption:run.interruption,
    files:run.files.filter(f=>f.required||f.reference).map(({path,reference,required})=>({path,reference,required})),
    layers:run.report?.layers,objects:run.program.objects.length};
}

export function resumeBody(root,source,body){
  if(!source||!resumeInfo(source)||body.sourceRun!==source.run||body.prompt!==source.prompt||
    source.candidate!==candidateDigest(source))throw Error('恢复点或原始要求已变化，请重新打开任务');
  // A new installed editor has a different build hash. A recovery only
  // feeds an isolated re-render, never reuses an old approval.
  verifyBaseline(root,source.baseline,{...body,version:source.baseline.version});
  const refs=source.files.filter(f=>f.reference);
  const library=refs.map(f=>{
    const item=body.library?.find(r=>r.path===f.path);
    if(!item&&f.kind!=='audio')throw Error('请重新读取原始参考画面 '+f.name);
    return {...item,path:f.path,reference:true};
  });
  return {...body,files:source.files.filter(f=>f.required).map(f=>f.path),resources:source.selectedResources,
    settings:source.settings,keepSettings:true,strategy:source.intent.strategy,autoMedia:true,library,
    newVideo:source.request.newVideo===true,fresh:false,frame:source.request.frame,selection:source.request.selection,
    autoSound:source.checkConfig?.autoSound,conversation:[]};
}

// The first interrupted version remains immutable, even if later previews
// replace the current receipt or a subsequent run succeeds.
export function keepOrigin(file,run){
  if(!run?.previewOnly||!run.program||!run.baseline||readLocal(file))return;
  if(candidateDigest(run)!==run.candidate)throw Error('原始候选已变化，停止覆盖');
  saveCheckpoint(file,run);
}

export function continuation(run){
  const stage=stageOf(run);
  const program=run.program;
  const gameplay=stage.ad&&run.report?.validation?.gameplay!=='passed';
  const focus=stage.name==='audio'&&!stage.binding&&!/需要关联同一 link/.test(run.interruption)?
    '先核对已有操作与结果事件，再修正报错的音轨。sound 用 tracks:[{wave,notes}]，音乐 beats 是完整乐段总拍数。仅需自动补声时用 soundtrack:"auto"。':
    stage.name==='audio'?'原音效关联失败。只绑定明确画面主体，动作与音效同一 link。若保存点没有失败音轨，按真实动作补回并对拍，不猜原始对象。':
    stage.name==='quality'?'只修复未通过的验收项及依赖，配合报告中的具体帧号逐项核查。':'从已保存的场景继续，修复失败处。';
  const diagnostics=relatedIssues(program,run.settings);
  return [focus,diagnostics.length&&'已保存工作稿存在以下可定位的问题，修复后按原要求继续制作。'+JSON.stringify(diagnostics),gameplay&&'玩法尚未验证。检查实际操作、参与层、因果、结果和反馈，补齐缺少的动作，明确 events 的 id/name/base/min/max 或 simulation.events，不得用静止布局或只加音轨替代玩法。',
    'scene.json 已还原。对照原要求与实际帧，自主修正不符合要求的设计，保留未受影响的部分。不要删除验收项或减少声部掩盖错误，最后做整片 video_check。缺失音轨可交宿主按事件合成。',
    '用 video_task({section:"layers"}) 分页查看全部 ID，video_context 查询当前工作稿。用 video_patch 按 ID 修正，重复实例用展开的 ID。可用 events:[{id,name,base,min,max}] 更新真实操作时刻，完成后复查。',
    JSON.stringify({stage:stage.name,binding:stage.binding,problem:run.interruption,issues:run.report?.quality?.issues,objects:program.objects.slice(0,80).map(n=>n.id),
      total:program.objects.length,previousFrames:run.report?.frames}),
    '验收必须保留原始要求、规格、必用素材和禁止项。额外素材可用 video_assets 按需查询。'
  ].filter(Boolean).join('\n');
}
