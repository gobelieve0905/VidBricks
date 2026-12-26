import {randomUUID} from 'node:crypto';
import {hash} from './files.mjs';
import {motionRequested} from '../runtime/motion-requirements.mjs';
import {gameplayRequest} from '../runtime/src/creation-requirements.mjs';
import {checkTaskMedia,hasMediaRules} from '../runtime/src/delivery-check.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';

// Kept outside the manifest, prompt and work files. A drawing is a reference
// for human judgement, never a required pixel match or a prescribed layout.
export function designInfo(task){
  const d=task.design;
  if(d)return {status:d.status,designRevision:d.revision,outcomes:d.outcomes,paths:d.paths,path:d.path,frames:d.frames};
  if(task.requireDesignApproval)return {status:'required'};
}
const reply=(details,images=[])=>({details,content:[{type:'text',text:JSON.stringify(details)},...images]});
export async function presentDesign(task,args,images,signal){
  if(!args.outcomes?.length)throw Error('请用 outcomes 指出用户需要看到或听到的结果');
  if(!images.length||images.some(b=>!(b.type==='audio'?b.mimeType==='audio/wav':b.type==='image'&&['image/png','image/jpeg','image/webp'].includes(b.mimeType))||!b.data)||
     new Set(images.map(b=>hash(b.data))).size!==images.length)
    throw Error('请提供不同的 PNG、JPEG、WebP 设计稿或 WAV 试听稿');
  const {paths,path,frames,outcomes}=args;
  const d=task.design={paths,path,frames,outcomes,status:'awaiting_user',revision:hash(JSON.stringify([
    randomUUID(),paths,outcomes,images.map(b=>hash(b.data))
  ]))};
  delete task.delivery;
  delete task.review;
  if(!task.confirmDesign)return reply({...designInfo(task),next:
    '请在当前对话展示全部设计稿或试听稿，等待用户明确确认。确认后用 video_workspace 的 acknowledge 和本次 designRevision 转达。'},images);
  const approved=await task.confirmDesign({kind:'confirm',design:true,title:'确认设计稿',
    detail:outcomes.map(o=>o.goal).join('\n'),images},signal);
  signal?.throwIfAborted();
  if(task.design!==d)throw Error('设计稿已更新，请查看最新一组内容');
  d.status=approved===true?'approved':'declined';
  return reply({...designInfo(task),...approved===true?{}:{
    feedback:approved?.approved===false?approved.feedback:undefined,
    next:'尚未确认。按反馈调整后重新展示，缺少必要信息时向用户询问。'
  }},images);
}

// Only external conversations can relay a decision. A desktop decision can
// never be acknowledged by a tool call, a timeout or an Agent message.
export function acknowledgeDesign(task,args){
  const d=task.design;
  if(task.confirmDesign||d?.status!=='awaiting_user'||!args.designRevision||d.revision!==args.designRevision)
    throw Error('请核对最新设计稿。编辑器内只能由用户在对话中的审稿消息确认。');
  d.status='relayed';
  return reply(designInfo(task));
}
export function requireDesign(task){
  if((task.requireDesignApproval||task.design)&&!['approved','relayed'].includes(task.design?.status))
    throw Error('请先用 video_workspace 的 present 展示 paths 中的临时图片或试听稿和 outcomes，等用户明确确认。可继续在 work/ 试作。');
}

// Delivery is keyed by proposal identity. Render evidence uses a separate
// digest (including media bytes), checked again before the project is changed.
export function deliveryIssue(task,plan,revision,{manual=false}={}){
  if((task.requireDesignApproval||task.design)&&!['approved','relayed'].includes(task.design?.status))return '最新设计稿尚未确认。';
  if(plan?.config&&(plan.config.requirementRevision??0)!==(task.requirementRevision??0))
    return '制作要求已更新，请以最新要求重新编译当前工作稿。';
  if(plan?.deferred)return '工作稿尚未完成，'+plan.deferred;
  const check=task.delivery;
  // Only the editor user may choose to apply a structurally complete,
  // unreviewed proposal. Preserve approval and automatic delivery gates.
  if(manual&&!task.design&&!task.requireDesignApproval&&!check?.failed)return;
  if(check?.revision===revision&&check?.design===task.design?.revision)
    return check.issue;
  if(task.design||gameplayRequest(effectiveBrief(task))||check?.issue)
    return '请对当前候选调用 video_verify，核对用户要求的结果。';
}
export function assertDelivery(task,plan,revision){
  requireDesign(task);
  const issue=deliveryIssue(task,plan,revision);
  if(issue)throw Error(issue);
}
export function noteDelivery(task,revision,report){
  const details=report.details;
  const issue=report.isError?'上次检查未通过，请重新核对当前候选。':
    details.delivery?.status==='unverified'||task.design&&details.delivery?.status!=='passed'?
      details.delivery?.issues?.find(s=>s?.trim())||'本次复核尚未通过。':undefined;
  task.delivery={revision,failed:!!report.isError,design:task.design?.revision,issue,coverage:details.coverage,scopeNote:details.scopeNote,output:details.revision};
  return !issue;
}

// Direct application need not take a prescribed tool path. When no check
// already covered this output, measure visual change at the handoff itself.
export async function checkOutput(directory,id,output,{task,ledger,signal}={}){
  const motion=task&&motionRequested(effectiveBrief(task));
  if(!output&&!motion&&!hasMediaRules(task))return;
  const {prepare}=await import('../runtime/host.mjs');
  const {outputRevision}=await import('../runtime/control-audit.mjs');
  const snapshot=await prepare({directory,id});
  checkTaskMedia(task,snapshot.job.manifest.compositions.find(s=>s.id===id),snapshot.job.values);
  if(output&&outputRevision(snapshot)!==output)
    throw Error('当前画面、素材或声音已变，请用 video_verify 重新检查。');
  if(motion&&(!output||task.delivery?.output!==output||task.delivery.issue)){
    const {verifyMotionOutput}=await import('../runtime/agent-review.mjs');
    await verifyMotionOutput(snapshot,ledger,signal);
  }
}

export async function checkDraftOutput(root,id,{next,output,sources,plan,previewOnly},review){
  if(!next)return;
  if(!previewOnly)checkTaskMedia(review?.task,next.manifest.compositions.find(s=>s.id===id),next.values);
  if(!output&&(previewOnly||!motionRequested(effectiveBrief(review?.task))))return;
  const {inCopy}=await import('../runtime/trial.mjs');
  await inCopy(root,next,dir=>checkOutput(dir,id,output,previewOnly?undefined:review),[],sources,plan?.sounds);
}
