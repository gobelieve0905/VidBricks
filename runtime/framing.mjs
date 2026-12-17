import {checkRule} from './src/reframe.mjs';
import {projectView,updateEdition,targetOf,production} from './src/editions.mjs';
import {selectScene} from './src/scene.mjs';
import {layerGraph} from '../src/layers.mjs';
import {describeScope,scopeFor} from './src/guard.mjs';
import {sampleDocument} from './trial.mjs';

export async function framing(ctx,body) {
  const {directory,signal,ask}=ctx;
  const {doc,id,frame,choice,prompt,scope}=body;
  if(targetOf(choice)!=='size')throw Error('请先选择一个画幅');
  const initial=projectView(doc,id,choice);
  const scene=selectScene(initial.manifest,id);
  const graph=layerGraph(scene,initial.values);
  const region=scopeFor(scene,initial.values,scope,frame);
  const objects=describeScope(scene,initial.values,region,frame).filter(o=>!o.group&&!graph.nodes.get(o.id).audio);
  const size=production(doc,id).sizes.find(v=>v.id===choice.size);
  const instructions=[
    '你是视频构图设计师。只调整给定图层的画幅布局，遵循 brief 指示和 safe 安全边距。模型不可改文字、素材或动画。返回 {"rules":[{"id":"图层ID","rule":{"x":25,"y":60,"scale":95}}]}。',
    '每一项只给需要变更的属性。x、y 是画布中心点位置百分比 0–100，scale 是相对自动尺寸的百分比 10–400。自动边距会将对象限制在安全区内。wrap 允许文字换行。图片焦点 focusX、focusY 范围 0–100，zoom 100–400。禁止修改已锁定和 protect 声明的内容。'
  ].join('\n');
  const edits=await ask(ctx,instructions,{brief:prompt,width:scene.width,height:scene.height,safe:size.safe,objects,rules:size.rules},answer=>{
    if(!Array.isArray(answer.rules)||!answer.rules.length||answer.rules.length>60)throw Error('需要 1–60 个构图建议');
    const result={};
    for(const {id,rule} of answer.rules) {
      if(!objects.some(o=>o.id===id)||Object.hasOwn(result,id))throw Error('构图 ID 重复或越界 '+id);
      checkRule(rule);
      if(Object.keys(rule).some(k=>!['x','y','scale','wrap','focusX','focusY','zoom'].includes(k)))throw Error('未知构图属性');
      const row=graph.nodes.get(id);
      const locks=new Set([row,...graph.ancestors(row)].flatMap(n=>n.protect??[]));
      if(row.disabled||('x'in rule||'y'in rule)&&locks.has('position')||
        'scale'in rule&&locks.has('scale')||'wrap'in rule&&locks.has('style')||
        ['focusX','focusY','zoom'].some(k=>k in rule)&&(locks.has('asset')||locks.has('style')))
        throw Error('构图涉及保护属性 '+row.name);
      result[id]={...size.rules?.[id],...rule};
      if('x'in rule){delete result[id].anchorX;delete result[id].offsetX;}
      if('y'in rule){delete result[id].anchorY;delete result[id].offsetY;}
    }
    return result;
  });
  const next=updateEdition(doc,id,choice,item=>({...item,rules:{...item.rules,...edits}}));
  const view=projectView(next,id,choice);
  const compare=await Promise.all([initial,view].map(v=>sampleDocument(directory,v,id,frame,signal)));
  return {next,compare,changes:Object.keys(edits).map(id=>graph.nodes.get(id).name)};
}
