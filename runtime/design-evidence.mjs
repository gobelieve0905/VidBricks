import {gameplayRequest} from './src/creation-requirements.mjs';
import {effectiveBrief} from './src/turn-directives.mjs';
import {activity} from './requirement-evidence.mjs';

function changeIssue(result,times){
  const size=result.maxEdge?'（maxEdge='+result.maxEdge+'）':'';
  switch(result.status){
    case 'changed':return;
    case 'insufficient':return '请用 video_pick 或 video_frames 核对本版发生变化的前后两个不同时刻';
    case 'missing':return '本版缺少第 '+result.missing.join('、')+' 帧的可比内容指纹，请用 video_pick 或 video_frames 按相同尺寸补取全幅画面'+size;
    case 'incompatible':return '第 '+times.join('、')+' 帧的视图或时间基准不一致，请用 video_pick 或 video_frames 按同一尺寸和帧率补取本版全幅画面'+size;
    case 'subject':return '画面有变化，尚不能确认所指主体有变化，请检查时段、遮挡和实现方式';
    default:return '所选可比画面内容相同，请检查时段、遮挡和实现方式，或选择能体现变化的前后帧';
  }
}

// The author supplies the meaning of each observation. The host checks
// provenance and timing only. Never infer a visual goal from a file name.
export function assessDelivery({task,details,review,ledger,scene,observed,values,components}){
  const {revision,validation}=details;
  const issues=[];
  const design=task.design;
  const goals=design?.outcomes??[];
  const checks=review?.outcomes??[];
  const audio=ledger?.summary().audio??[];
  const known=new Set(scene.objects.map(row=>row.id));
  const frames=new Set(observed);
  const items=goals.map(({goal,kind='visual'},index)=>{
    const check=checks[index],times=[...new Set(check?.frames??[])];
    let issue;
    if(!check||check.pass!==true||!check.finding?.trim())issue='缺少通过的复核结论';
    else if(!times.length||times.some(f=>!Number.isSafeInteger(f)||f<0||f>=scene.timing.duration))issue='请提供实际核对的帧号';
    else if(check.ids?.some(id=>!known.has(id)))issue='所指对象不在本版合成中';
    else if(kind==='audio'){
      const missing=times.filter(f=>!audio.some(a=>!a.unusable&&(!a.composition||a.composition===scene.id)
        &&a.revision===revision&&!a.asset&&!a.layer&&a.from<=f&&f<a.to));
      if(missing.length)issue='请用 video_audio 核对本版第 '+missing.join('、')+' 帧所在时段的完整混音';
    }else if(times.some(f=>!frames.has(f)))issue='请用 video_pick 或 video_frames 获取本版第 '+times.filter(f=>!frames.has(f)).join('、')+' 帧的全幅画面';
    else if(kind==='change'){
      // A named subject must change during a visible transition. For
      // composition-wide goals no object representation is required.
      const matches=(frames,differences)=>!check.ids?.length||activity({
        scene,values,components,frames,differences,ids:check.ids,allowTransitions:true
      }).changes?.length;
      const result=ledger?.frameEvidence?.(scene.id,revision,times,matches)
        ??(ledger?.differentFrames?.(scene.id,revision,times,matches)?{status:'changed'}:{status:'missing',missing:times});
      issue=changeIssue(result,times);
    }
    if(issue)issues.push(goal+' · '+issue);
    return {goal,kind,frames:times,status:issue?'unverified':'passed',issue};
  });
  if(design&&checks.length!==goals.length)issues.push('请按设计稿结果的原顺序提交 review.outcomes，每项含 frames、finding、pass。');
  if(review?.pass===false||Object.values(review?.evidence??{}).some(item=>item.pass===false)){
    const reasons=review.issues?.filter(reason=>reason.trim());
    issues.push(...(reasons?.length?reasons:['当前版本复核未通过。']));
  }
  const gameplay=gameplayRequest(effectiveBrief(task));
  for(const item of validation.requirements.items){
    if(item.status==='passed')continue;
    // An inferred advertising genre never creates a mandatory mechanic.
    if(item.kind==='gameplay'?!gameplay:item.kind!=='motion'&&!design)continue;
    issues.push(item.reason+' '+item.fix);
  }
  if(gameplay&&!validation.action)issues.push('请核对用户要求的操作和结果。');
  return {status:issues.length?'unverified':design||gameplay?'passed':'not_requested',items,issues};
}
