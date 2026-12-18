import {backUp,checkDocument,sampleDocument} from './trial.mjs';
import {rebuild,identity} from './src/rebuild.mjs';
import {layerGraph} from '../src/layers.mjs';
import {selectScene} from './src/scene.mjs';

export async function reconstruct(ctx,body,payload,operations) {
  const {directory,state,signal,ask,remember}=ctx;
  const {id,doc,scope:options,prompt,preserve=true}=body;
  const {frame:at}=payload;
  const snapshot=backUp(directory,doc,'重构前 · '+id+' · '+prompt);
  const graph=layerGraph(selectScene(doc.manifest,id),doc.values);
  const keep=preserve?payload.objects.filter(n=>identity(graph.nodes.get(n.id))).map(n=>n.id):[];
  const brief=[
    operations,
    '本次是结构重构，输出 {"operations":[],"layers":[]}。可组合修改和新增，各不超过 30 项，至少有一种。按要求重构视觉层级、布局和动作，不改声音。keepIds 中的图层保留身份、文字、素材、时序、透明度和结构。禁止隐藏组或更改锁。不要改有关键帧商品的位置、大小或关键帧，除非明确要求。',
    'layers 可以按需创建完全独立的可编辑组件，例如 {"anchor":"关联的画面图层ID","kind":"rectangle","name":"金色短线","color":"#FFB344","x":50,"y":35,"width":20,"height":1,"radius":0,"behind":false,"replace":false}。组件与关联层同属一组，默认从属它的时段。x y 是相对画布的中心坐标，宽高同为 0–100 的百分比，radius 0–50。kind 只用 rectangle、ellipse、text。文字必填 text，可选 fontSize 像素、weight、align。可选 animation 格式同 layer。replace 为 true 时在范围内隐藏原关联层，由新组件代替。只在用户希望替换目标且允许放弃原属性时使用。插入背景装饰请放在背景之上，避免遮挡文字商品。'
  ].join('\n');
  const result=await ask(ctx,brief,{...payload,keepIds:keep},answer=>rebuild(state.registry,ctx.withMedia(answer.operations),id,at,options,answer,{preserve}));
  if(result.next) {
    checkDocument(directory,state,result.next,id);
    result.compare=await Promise.all([sampleDocument(directory,doc,id,at,signal),
      sampleDocument(directory,result.next,id,at,signal,{check:true})]);
    signal.throwIfAborted();
  }
  remember(directory,{action:'rebuild',prompt,composition:id,scope:payload.scope.kind,result:result.changes?.map(v=>v.label)??result.conflicts});
  return {...result,snapshot};
}
