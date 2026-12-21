import {backUp} from '../../../runtime/trial.mjs';
import {identity} from '../../../runtime/src/rebuild.mjs';
import {layerGraph} from '../../../src/layers.mjs';

// Reconstruction owns the additional preservation contract. It uses the
// same working copy, candidate compiler and observations as a refinement.
export async function reconstruct(ctx,body,inputs,authorSelection){
  const {scene,payload}=inputs;
  const {id,doc,prompt,preserve=true}=body;
  const snapshot=backUp(ctx.directory,doc,'重构前 · '+id+' · '+prompt);
  const graph=layerGraph(scene,doc.values);
  const keepIds=preserve?payload.objects.filter(n=>identity(graph.nodes.get(n.id))).map(n=>n.id):[];
  const operations=[inputs.operations,
    '本次是结构重构。按要求自主设计布局、绘制及动作。保留 keepIds 中的商品或品牌身份、内容与时序。替换时保留原始层和已有保护。'
  ].join('\n');
  const result=await authorSelection(ctx,body,{...inputs,operations,payload:{...payload,keepIds}});
  return {...result,snapshot};
}
