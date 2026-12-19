// The generator has a fixed draw order. Its state, not the current DOM index,
// identifies each star throughout its life.
export function stars(f){
  let seed=f.seed;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  return Array.from({length:f.count},()=>{
    const angle=random()*Math.PI*2,radius=30+random()*60;
    return {key:'star-'+seed.toString(16),angle,radius};
  });
}
export function verifyMembers(f){
  if(f.type!=='stars'){
    if(f.members!==undefined)throw Error('当前效果不支持独立成员');
    return;
  }
  if(f.program||!Array.isArray(f.members)||f.members.length>f.count)throw Error('无法核对装饰来源');
  const keys=new Set(stars(f).map(s=>s.key));
  for(const m of f.members){
    if(!m||!keys.delete(m.source)||m.id!=='member-'+m.source||m.seed!==f.seed||
      !Number.isFinite(m.x)||Math.abs(m.x)>8192||!Number.isFinite(m.y)||Math.abs(m.y)>8192||
      !Number.isFinite(m.from)||!Number.isFinite(m.to)||m.from<0||m.from>=m.to||m.to>86400||
      Object.keys(m).some(k=>!['id','source','seed','x','y','from','to'].includes(k)))
      throw Error('装饰成员身份或范围已变化，请保留原组并重新拆分');
  }
}
export function separate(f,key,row){
  if(row.disabled||row.protect?.some(k=>['structure','style'].includes(k))||row.keepMerged||f.keepMerged)throw Error('已锁定或指定合层，不能拆分');
  if(row.group||row.link||f.shared?.seed||f.shared?.count||f.program||f.order!==undefined||
    !['stars','burst'].includes(f.type)||!stars(f).some(s=>s.key===key))
    return {previewOnly:true,reason:'身份或遮挡顺序无法保证，请保留原组，只能独立预览'};
  if(f.members?.some(m=>m.source===key))throw Error('成员已独立，请直接调整原控制');
  const member={id:'member-'+key,source:key,seed:f.seed,x:0,y:0,from:0,to:86400};
  const next={...f,type:'stars',members:[...f.members??[],member]};
  verifyMembers(next);
  return {next,member};
}
export function drawStars(f,p,time,overlays){
  const fade=1-p;
  const members=new Map(f.members?.map(m=>[m.source,m]));
  for(const {key,angle,radius} of stars(f)){
    const r=radius*f.strength*(1-fade**3);
    const style={left:50+Math.cos(angle)*r+'%',top:50+Math.sin(angle)*r+'%',width:'6%',aspectRatio:'1',background:f.color,
      transform:'rotate('+360*p+'deg)',opacity:fade,clipPath:'polygon(50% 0,64% 36%,100% 50%,64% 64%,50% 100%,36% 64%,0 50%,36% 36%)'};
    const member=members.get(key);
    if(!member){overlays.push(style);continue;}
    // Replace the original draw slot in place, retaining the parent's effects,
    // clipping and stacking order even when stars overlap.
    if(time>=member.from&&time<member.to&&(member.x||member.y))
      style.transform='translate('+member.x+'px,'+member.y+'px) '+style.transform;
    overlays.push(style);
  }
}

// This path can only change local decorative offsets. Structural edits, motion,
// audio and bindings never enter the patch.
export function refineStar(f,key,row,offset,ancestors=[]){
  if([row,...ancestors].some(n=>n.disabled||n.locked||n.keepMerged||n.protect?.some(k=>['structure','style'].includes(k))))
    throw Error('图层或父组受保护，请保留原组');
  if(f.disabled||row.link||f.shared?.seed||f.shared?.count||f.order!==undefined||f.program)
    throw Error('身份或绘制次序不稳定，仅可预览，请在原效果重新选择');
  const existing=f.members?.find(m=>m.source===key);
  const result=existing?{next:structuredClone(f)}:separate(f,key,row);
  if(result.previewOnly)throw Error(result.reason);
  const {next}=result;
  const member=next.members.find(m=>m.source===key);
  if(!member)throw Error('成员已变化，请重新选择');
  const index=stars(f).findIndex(s=>s.key===key);
  const sample=(effect,p,t)=>{
    const styles=[];drawStars(effect,p,t,styles);return styles;
  };
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const phases=[0,.25,.5,.75,1];
  for(const p of phases){
    const t=p*f.duration;
    if(!same(sample(f,p,t),sample(next,p,t)))throw Error('拆分改变了原画面，保留原组');
  }
  if(!offset)return next;
  const {x,y,from,to}=offset;
  Object.assign(member,{x,y,from,to});
  verifyMembers(next);
  for(const p of phases){
    const t=from+(to-from)*p;
    const a=sample(f,p,t),b=sample(next,p,t);
    a.splice(index,1);b.splice(index,1);
    if(!same(a,b))throw Error('相邻成员发生变化，保留原组');
  }
  return next;
}
