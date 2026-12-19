// Separate designs for compound instructions with both actions and constraints.
// Expected edits are inputs to the offline scorer only.
export const designs=[
  {split:'dev',id:'mixer',labels:['低频','人声','高频','监听'],
    prompt:'bass 右移 8 像素，voice 缩放改为 115%，不要改动监听。',
    ids:['bass','voice','high','monitor'],ops:[['bass','move',[8,0]],['voice','scale',115]]},
  {split:'validation',id:'library',labels:['书架','书脊','索引','题签'],
    prompt:'将 spine 和 tab 一起往左移动四像素；书架及其余内容保持不变。',
    ids:['shelf','spine','index','tab'],ops:[['spine','move',[-4,0]],['tab','move',[-4,0]]]},
  {split:'holdout',id:'clock',labels:['时针','分针','秒针','刻度'],
    prompt:'dial 上移 7px，second 不透明度设为 72%，hour 与 minute 保持原样。',
    ids:['hour','minute','second','dial'],ops:[['dial','move',[0,-7]],['second','layer',{opacity:72}]]}
];
export function project(d){
  const objects=d.ids.map((id,i)=>({id,name:d.labels[i],kind:'rectangle',size:[70,50],pivot:[80+140*i,180]}));
  return {...d,objects,brief:'四个独立的标记'};
}
