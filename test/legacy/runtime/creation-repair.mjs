import {checkedSteps} from './repair-sampling.mjs';
import {batchRepair,applyBatch} from './creation-batch-repair.mjs';
import {isDeepStrictEqual} from 'node:util';
import {applyDelta} from '../../../runtime/creation-context.mjs';

// A patch is safe only for a compiler diagnostic attributed to a single
// native layer. Never infer a target from a substring of the user's brief.
export function planRepair(program,issue,settings){
  if(!Array.isArray(program?.objects)||program.objects.length<2||!issue.object)return;
  const targets=program.objects.filter(row=>row?.id===issue.object);
  if(targets.length!==1||!program.objects.every(o=>o&&typeof o.id==='string'))return;
  const [target]=targets;
  if(target.component||target.part||target.resourceId||target.repeat||
    !['text','ellipse','rectangle','group'].includes(target.kind))return;
  const prefix=target.id+' ';
  if(!issue.reason.startsWith(prefix))return;
  const message=issue.reason.slice(prefix.length);
  const field=message.startsWith('运动采样需')?'motion':
    message.startsWith('关键帧应在图层时间范围内')?'keys':
    message.startsWith('图层起止帧越界')?'timing':null;
  if(!field)return;
  if(field==='motion'&&!target.motion)return;
  const fields=field==='timing'?['from','to']:[field];
  const batch=batchRepair({program,target,fields,settings,frames:Math.round(settings.fps*settings.seconds)});
  if(batch)return batch;
  const constraint=field==='motion'?'仅返回 motion.steps 正整数，最多图层帧数减一，不改公式。':
    field==='keys'?'保持各键数量、顺序和属性，只修正越界帧号。':'只修正起止帧。';
  const prompt=constraint+'只返回 {"delta":{"id":"原ID","changes":{}}}，changes 仅含需要修正的允许字段。数组整项替换。不要写文件或重发场景。帧区间左闭右开。\n'+
    JSON.stringify({repairTarget:target,fields,reason:issue.reason,frames:Math.round(settings.fps*settings.seconds)});
  if(Buffer.byteLength(prompt)>8192)return;
  return {program,target,fields,prompt,settings,frames:Math.round(settings.fps*settings.seconds)};
}

export function repairProgram(plan,answer){
  if(plan.targets)return applyBatch(plan,answer);
  const changes=answer?.delta?.changes;
  if(!changes||Object.keys(answer).length!==1||!Object.keys(changes).length||
    Object.keys(changes).some(k=>!plan.fields.includes(k)))throw Error('局部纠错只能修改指定图层的错误字段');
  if(plan.fields[0]==='motion'&&(!Number.isInteger(changes.motion?.steps)||
    Object.keys(changes.motion).length!==1))throw Error('只需修正 motion.steps，保留原运动公式');
  if(plan.fields[0]==='motion'){
    const steps=checkedSteps(plan.target,changes.motion.steps,plan.settings);
    return applyDelta(plan.program,plan.target,{...answer.delta,changes:{motion:{steps}}});
  }
  if(plan.fields[0]==='keys'){
    const keys=changes.keys,original=plan.target.keys;
    if(!Array.isArray(keys)||!Array.isArray(original)||keys.length!==original.length||
      keys.some((key,i)=>{
        if(!Number.isSafeInteger(key?.f))return true;
        const before=original[i];
        if(!before||typeof before!=='object')return true;
        return !isDeepStrictEqual({...key,f:before.f},before)||
          (before.f>=(plan.target.from??0)&&before.f<(plan.target.to??plan.frames)&&key.f!==before.f);
      }))throw Error('仅允许修正越界帧号');
  }
  return applyDelta(plan.program,plan.target,answer.delta);
}
