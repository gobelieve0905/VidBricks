import {maxFrames} from '../../../runtime/src/creation-limits.mjs';
import {isDeepStrictEqual} from 'node:util';
import {checkedSteps} from './repair-sampling.mjs';
import {onlyRotation} from '../../../runtime/creation-motion.mjs';
// Only include independently provable errors. Links give context, never
// permission to edit a healthy parent, sibling, cue or shared definition.
export function batchRepair(primary){
  const {program,frames}=primary;
  const byId=new Map(program.objects.map(row=>[row.id,row]));
  if(byId.size!==program.objects.length)return;
  const targets=[];
  const references=new Set();
  for(const row of program.objects){
    if(row.repeat||row.part||row.resourceId||row.component||
       !['text','ellipse','rectangle','group'].includes(row.kind))continue;
    const from=row.from??0,to=row.to??frames;
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to))continue;
    const fields=[];
    if(from>=frames||to<=0||from>=to)continue;
    if(from<0)fields.push('from');
    if(to>frames)fields.push('to');
    if(Number.isSafeInteger(row.motion?.steps)&&row.motion.steps<1)fields.push('motion');
    const keys=Array.isArray(row.keys)&&(!row.motion||onlyRotation(row.motion))&&row.keys.length<=120&&
      row.keys.every(k=>Number.isSafeInteger(k?.f))?row.keys:undefined;
    if(keys?.some(k=>k.f<Math.max(0,from)||k.f>=Math.min(frames,to)))fields.push('keys');
    if(!fields.length)continue;
    if(fields.includes('motion')&&fields.length>1)return;
    const {id,parentId,anchor,link}=row;
    for(const ref of [parentId,anchor,link]){
      if(typeof ref==='string'&&byId.has(ref))references.add(ref);
    }
    targets.push({id,fields,from,to,parentId,anchor,link,keys:fields.includes('keys')?keys:undefined,motion:fields.includes('motion')?row.motion:undefined});
    if(targets.length>12)return;
  }
  const first=targets.find(o=>o.id===primary.target.id);
  if(targets.length<2||!first||!first.fields.some(k=>primary.fields.includes(k)))return;
  const related=[...references].map(id=>{
    const {from=0,to=frames,parentId}=byId.get(id);
    return {id,from,to,parentId};
  });
  const prompt='仅返回 {"deltas":[{"id":"原ID","changes":{}}]}，每个 repairTargets 对象恰好一次，只修 fields 中列出的错误字段。from、to 是绝对整数帧，0≤from<to≤frames，保留原可见时段，motion 仅返回 steps 整数 1 至图层帧数减一，根据公式选择采样密度，必要时逐帧采样。keys 返回原数量的完整数组，仅改越界 f，须严格递增且 from≤f<to。related 只读。不要写文件或重发全片。\n'+
    JSON.stringify({frames,repairTargets:targets,related});
  if(Buffer.byteLength(prompt)>8192)return;
  return {program,targets,frames,prompt,settings:primary.settings};
}

export function applyBatch({program,targets,frames,settings},answer){
  const deltas=answer?.deltas;
  const invalid=()=>{throw Error('批量纠错必须逐项修正指定字段，保留其他轨道');};
  if(!Array.isArray(deltas)||Object.keys(answer).length!==1||deltas.length!==targets.length)invalid();
  const patches=new Map();
  for(const delta of deltas){
    const item=targets.find(t=>t.id===delta?.id),patch=delta?.changes;
    if(!item||patches.has(item.id)||Object.keys(delta).length!==2||!patch||Array.isArray(patch)||
      Object.keys(patch).length!==item.fields.length||item.fields.some(k=>!Object.hasOwn(patch,k)))invalid();
    const from=Object.hasOwn(patch,'from')?patch.from:item.from,to=Object.hasOwn(patch,'to')?patch.to:item.to;
    if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to>frames||from>=to)invalid();
    if(from!==Math.max(0,item.from)||to!==Math.min(frames,item.to))invalid();
    if(item.fields.includes('motion')){
      const steps=patch.motion?.steps;
      if(!Number.isInteger(steps)||steps<1||steps>=maxFrames||Object.keys(patch.motion).length!==1)invalid();
    }
    if(item.fields.includes('keys')){
      const keys=patch.keys;
      if(!Array.isArray(keys)||keys.length!==item.keys.length||keys.some((k,i)=>{
        const before=item.keys[i];
        return !Number.isSafeInteger(k?.f)||k.f<from||k.f>=to||i>0&&k.f<=keys[i-1].f||
          before.f>=from&&before.f<to&&before.f!==k.f||!isDeepStrictEqual({...k,f:before.f},before);
      }))invalid();
    }
    patches.set(item.id,patch);
  }
  return {...program,objects:program.objects.map(row=>{
    const patch=patches.get(row.id);
    if(!patch)return row;
    return patch.motion?{...row,motion:{...row.motion,steps:checkedSteps(row,patch.motion.steps,settings)}}:{...row,...patch};
  })};
}
