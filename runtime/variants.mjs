import {projectView,addEdition,changeEdition,editionTitle} from './src/editions.mjs';
import {selectScene} from './src/scene.mjs';
import {sampleDocument} from './trial.mjs';
import {rebuild} from './src/rebuild.mjs';
import {validateProject} from './src/contract.mjs';
import {lengthOf} from './src/insert.mjs';

export async function previews(ctx,body) {
  const {directory,signal}=ctx;
  const {choices,id,doc,frame}=body;
  if(!Number.isSafeInteger(frame)||frame<0||!Array.isArray(choices)||!choices.length||choices.length>8)
    throw Error('请选择 1–8 个版本和有效帧');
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

export async function variants(ctx,body,payload,operations) {
  const {ask,state,signal,directory,remember}=ctx;
  const {count,doc,id,scope,prompt}=body;
  if(!Number.isSafeInteger(count)||count<1||count>20)throw Error('每次可生成 1–20 个创意');
  const brief=[
    operations,'本次以同一母版创建多种创意。输出 {"variants":[{"name":"版本短名","operations":[...]}]}，数量严格为 count，名称简短且不重复。',
    '每个版本从原始 objects 单独出发，只调整需求指定的可见文案、标题、按钮、构图、颜色或动画，不改商品、品牌、价格及属性锁。不要改音乐与时长。各版本创意需要有明显差异。'
  ].join('\n');
  const result=await ask(ctx,brief,{...payload,count},answer=>{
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
      choices.push(choice);
    }
    return {next,choices};
  });
  signal.throwIfAborted();
  remember(directory,{action:'variants',composition:id,scope:payload.scope.kind,prompt,
    result:result.choices.map(c=>editionTitle(result.next,id,c))});
  return result;
}
