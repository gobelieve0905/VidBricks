// Mentions widen reads. Only a direct, unambiguous imperative
// obliges the model to write every ID. References and exclusions remain read-only.
export function editCoverage(payload){
  const {objects,instruction=''}=payload;
  const tokens=instruction.match(/[A-Za-z_][\w.:-]*/g)??[];
  const names=new Set(tokens);
  const mentioned=objects.filter(o=>names.has(o.id)).map(o=>o.id);
  const relative=/哪个|挑选|比较|相比|对齐|参考|模仿|一样|跟随|同步|除了|除外|以.+为准|之间|避开|最[大小亮暗]|根据|整体构图|所有.{0,12}(?:向|改为|替换|缩放)|全部.{0,8}(?:移动|改为|替换)|instead|except|match|align|without/i.test(instruction);
  // A protection clause can require broader reads without cancelling
  // unrelated positive directives. Never infer writes from protected IDs.
  const contextual=relative||/不要改|不修改|保持.+不变/.test(instruction);
  const required=[];
  if(!relative&&!payload.references?.length&&!payload.conversation?.length&&!/作为|是否|如果|能否|[？?]|当作|假设|能不能|例如|“|「/.test(instruction)){
    for(const clause of instruction.split(/[，。；,;\n]/)){
      if(/不要|保持|不动|不变|无需|不改|禁止|暂缓|取消|不能|不需要/.test(clause))continue;
      const m=/^(?:请)?(?:再|同时|另外|以及|然后|另)?(?:把|将)?\s*([A-Za-z_][\w.:-]*(?:\s*(?:和|与|、|及)\s*[A-Za-z_][\w.:-]*)*)\s*(?:都|一起|分别|各)?\s*(?:的)?(?:(?:不透明度|缩放|位置)(?:改|调|设)|向[上下左右]|往[上下左右]|移动|[上下左右]移|放大|缩小|旋转|调淡|淡化)/.exec(clause.trim());
      if(!m)continue;
      const ids=m[1].split(/\s*(?:和|与|、|及)\s*/);
      if(ids.every(id=>mentioned.includes(id)&&!objects.some(o=>o.id!==id&&o.name===id)))required.push(...ids);
    }
  }
  // A later veto of a previously named object makes that directive
  // ambiguous. Route the whole request to the model for reconciliation.
  for(const clause of instruction.split(/[，。；,;\n]/)){
    if(!/不要|保持|不动|不变|无需|不改|禁止|取消/.test(clause))continue;
    const veto=new Set(clause.match(/[A-Za-z_][\w.:-]*/g));
    if(required.some(id=>veto.has(id)))return {mentioned,required:[],contextual:true};
  }
  return {mentioned,required,contextual};
}

// An optional planning step must not consume the full-context path. Do not
// catch transport, cancellation, permission or application failures.
export async function optionalRead(request){
  try{return await request();}
  catch(error){if(error.invalidModelAnswer)return null;throw error;}
}
