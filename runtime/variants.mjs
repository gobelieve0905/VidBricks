import {propertyChanges} from './src/manual-edits.mjs';
import {production,projectView,addEdition,changeEdition,editionTitle} from './src/editions.mjs';
import {selectScene} from './src/scene.mjs';
import {sampleDocument} from './trial.mjs';
import {rebuild} from './src/rebuild.mjs';
import {validateProject} from './src/contract.mjs';
import {lengthOf} from './src/insert.mjs';

export async function previews(ctx,body) {
  const {directory,signal}=ctx;
  const {choices,id,doc,frame}=body;
  if(!Number.isSafeInteger(frame)||frame<0||!Array.isArray(choices)||!choices.length)
    throw Error('请选择版本和有效帧');
  const compare=[];
  for(const choice of choices) {
    signal.throwIfAborted();
    const name=editionTitle(doc,id,choice);
    const view=projectView(doc,id,choice);
    const at=Math.min(frame,lengthOf(selectScene(view.manifest,id))-1);
    const image=await sampleDocument(directory,view,id,at,signal);
    compare.push({...image,name});
  }
  return {compare};
}

export function checkExperiment(before,after,id,variable){
  if(!variable)return;
  // changeEdition records the overlay itself on the master. Compare the
  // resulting fields, excluding that bookkeeping record.
  const changed=propertyChanges(before,after,id).filter(row=>row.layer!==null||row.path[0]!=='production');
  const path=variable.field==='tint'?['props','tint']:[variable.field];
  if(!changed.length||changed.some(row=>!variable.ids.includes(row.layer)||
    row.path.length!==path.length||path.some((key,i)=>row.path[i]!==key)))
    throw Error('创意修改超出所选实验变量或未产生有效变化 '+variable.name);
}

export async function variants(ctx,body,payload,operations) {
  const {ask,state,signal,directory,remember}=ctx;
  const {count,doc,id,scope,prompt}=body;
  if(!Number.isSafeInteger(count)||count<1)throw Error('创意数量需为正整数');
  const variable=body.variable?production(doc,id).variables.find(row=>row.id===body.variable):undefined;
  if(body.variable&&!variable)throw Error('实验变量已变化，请重新选择');
  const brief=[
    operations,'本次以同一母版创建多种创意。输出 {"variants":[{"name":"版本短名","operations":[...]}]}，数量严格为 count，名称简短且不重复。',
    '每个版本从相同母版出发，仅改变用户指定的实验变量。其他图层、属性、时间与声音继续继承母版。遵守属性锁、范围和事实保护要求。'
  ].join('\n');
  if(variable)brief.push('实验变量 experiment 指定可改的图层 ids 和唯一字段 field，禁止调整其他属性。');
  const result=await ask(ctx,brief,{...payload,count,...variable?{experiment:variable}:{}},answer=>{
    if(!Array.isArray(answer.variants)||answer.variants.length!==count)throw Error('创意数量不符');
    let next=doc;
    const choices=[];
    for(const item of answer.variants) {
      const {doc:created,item:option}=addEdition(next,id,'variant',item.name);
      const choice={variant:option.id};
      const proposal=rebuild(state.registry,created,id,payload.frame,scope,{operations:item.operations});
      if(!proposal.next)throw Error('方案存在冲突 '+[...proposal.conflicts,...proposal.outside].join(' / '));
      next=changeEdition(created,id,choice,created,proposal.next);
      const view=projectView(next,id,choice);
      validateProject(state.registry,view.manifest,view.values);
      checkExperiment(created,view,id,variable);
      choices.push(choice);
    }
    return {next,choices};
  });
  signal.throwIfAborted();
  remember(directory,{action:'variants',composition:id,scope:payload.scope.kind,prompt,
    result:result.choices.map(c=>editionTitle(result.next,id,c))});
  return result;
}
