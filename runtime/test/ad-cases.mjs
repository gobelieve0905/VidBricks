// Offline controls only. Synthetic review vectors are never human acceptance data.
import {chime} from '../../test/legacy/runtime/creation.mjs';

const balls=Array.from({length:40},(_,i)=>'ball-'+(i+1));
const definitions=[
  ['gesture','拖动圆点避开障碍，触达终点后闪光','Drag past the gate',
    ['finger','obstacle','goal','flash'],['drag','pass','flash'],'操作顺序','仅后半段加速','手势是否跟手'],
  ['merge','同色磁铁吸引五个球并融合，保留四十个独立球','Merge five matching dots',
    [...balls,'magnet','merged'],['attract','merge','hit'],'其余关卡','只把本次融合改为四球','来源与反馈能否辨认'],
  ['shop','展示青柚杯、保温卖点、价格、品牌和购买入口','Citrus cup · Shop now',
    ['cup','price','benefit','brand','cta'],['reveal','price','cta'],'首镜和品牌','仅第二镜换图，改价 69 元，退场延后 15 帧','价格停留和商品完整性'],
  ['app','先点新增，再点收藏，显示收藏结果','Add then save',
    ['screen','add','tap1','save','tap2','result'],['tap1','tap2','result'],'首次动作和界面比例','只改第二次点击说明','触点和结果是否对应'],
  ['brand','双环标识随三拍亮起并定格','Twin rings',
    ['ringA','ringB','glow','wordmark'],['beat','glow','hold'],'标识比例、配色和音乐节拍','仅调整光晕和收尾缓动','运动连续性和品牌一致性']
];

function reference(id){
  const shapes={
    gesture:'<path d="M70 250 Q300 0 560 230" fill="none" stroke="#74ddcb" stroke-width="10" stroke-dasharray="14 8"/><rect x="290" y="190" width="60" height="170"/><circle cx="70" cy="250" r="32"/>',
    merge:balls.map((name,i)=>'<circle id="'+name+'" cx="'+(68+i%8*72)+'" cy="'+(48+Math.floor(i/8)*66)+'" r="23" fill="'+(i%3?'#74ddcb':'#ff8bac')+'"/>').join(''),
    shop:'<path d="M210 62H430L405 308H235Z"/><rect x="202" y="44" width="236" height="32" rx="10" fill="#74ddcb"/><circle cx="320" cy="183" r="52" fill="#162346"/>',
    app:'<rect x="218" y="16" width="204" height="328" rx="24"/><path stroke="#162346" stroke-width="12" d="M280 100H360M320 60V140M270 200H370V280H270Z"/>',
    brand:'<g fill="none" stroke-width="26"><circle cx="268" cy="180" r="94" stroke="#74ddcb"/><circle cx="372" cy="180" r="94" stroke="#ff8bac"/></g>'
  };
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#162346"/><g fill="#ffcd85">'+shapes[id]+'</g></svg>';
}

export const adCases=definitions.map(([id,brief,english,objects,events,keep,revision,question])=>({
  id,brief,english,objects,keep,revision,question,fps:30,duration:450,sizes:[[640,360],[360,640]],
  source:'仓库自制图形 ad-cases.mjs 和 creation.mjs 合成音，无外部音乐或参考图',
  reference:reference(id),sound:chime(id==='merge'?'pop':id==='brand'?'bell':'rise'),
  cues:events.map((event,i)=>({event,frame:[30,210,390][i]})),
  prohibited:id==='merge'?['launcher','board']:['watermark']
}));

export function controls(spec){
  const good={
    objects:spec.objects.map(id=>({id,editable:true})),cues:structuredClone(spec.cues),
    ...(spec.id==='merge'?{sources:[1,4,7,10,13].map(i=>'ball-'+i)}:{}),
    foreground:'#ffffff',background:'#162346'
  };
  const broken=structuredClone(good);
  broken.objects.pop();
  return [good,broken,{...structuredClone(good),foreground:'#182449'}];
}

// Five axes: hierarchy, pacing, opening, CTA, category-specific question.
export function evaluateAd(spec,candidate,ratings){
  const ids=new Set(candidate.objects.filter(o=>o.editable).map(o=>o.id));
  const failures=spec.objects.filter(id=>!ids.has(id));
  if(ids.size!==candidate.objects.length)failures.push('独立对象');
  for(const id of spec.prohibited)if(ids.has(id))failures.push(id);
  for(const {event,frame} of spec.cues)
    if(!candidate.cues.some(c=>c.event===event&&c.frame===frame))failures.push(event);
  if(spec.id==='merge'){
    const sources=new Set(candidate.sources);
    if(sources.size!==5||[...sources].some(id=>!balls.includes(id)||balls.indexOf(id)%3!==0))failures.push('同色五球');
  }
  if(ratings&&(!Array.isArray(ratings)||ratings.length!==5||ratings.some(v=>!Number.isInteger(v)||v<1||v>5)))
    throw Error('需要五项 1–5 分评分');
  return {failures,technical:failures.length?'失败':'通过',ratings:ratings??null,
    review:!ratings?'未评':ratings.some(v=>v<3)?'有低分项':'已评分'};
}
