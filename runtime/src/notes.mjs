const text=(s,max=160)=>typeof s==='string'&&!!s.trim()&&s.length<=max&&!s.includes('\0');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export const statuses=['draft','open','running','review','applied','closed'];
const allowed=new Set(['id','number','created','modified','composition','edition','baseline','width','height','fps','from','to','limit',
  'box','targets','property','event','offset','message','status','deleted','candidate','result','reason','previous','paths','sourceVersion']);
export function validateNote(n){
  if(!n||Object.keys(n).some(k=>!allowed.has(k))||!text(n.composition)||!text(n.edition,512)||!digest(n.baseline)||
    ![n.width,n.height,n.fps].every(x=>Number.isFinite(x)&&x>0)||!integer(n.from)||!integer(n.to)||n.from>=n.to||
    typeof n.limit!=='boolean'||!Array.isArray(n.targets)||n.targets.length>200||new Set(n.targets).size!==n.targets.length||
    !n.targets.every(x=>text(x))||!statuses.includes(n.status)||!text(n.message,4000)||
    (n.property!==undefined&&(!text(n.property)||n.targets.length!==1))||
    (n.event!==undefined&&(!text(n.event)||!Number.isSafeInteger(n.offset)))||
    (n.offset!==undefined&&!n.event)||(n.deleted!==undefined&&typeof n.deleted!=='boolean')||
    (n.reason!==undefined&&!text(n.reason,512))||(n.previous!==undefined&&!statuses.includes(n.previous))||
    (n.paths!==undefined&&(!Array.isArray(n.paths)||n.paths.length>100||!n.paths.every(p=>text(p,400))))||
    [n.result,n.candidate,n.sourceVersion].some(k=>k!==undefined&&!digest(k)))throw Error('批注字段无效');
  if(n.box!==undefined){
    const b=n.box;
    if(!Array.isArray(b)||b.length!==4||!b.every(x=>Number.isFinite(x)&&x>=0)||
      b[0]+b[2]>n.width||b[1]+b[3]>n.height)throw Error('标记越界');
  }
  return n;
}
export function validateNotes(data){
  if(data?.version!==1||!integer(data.revision)||!Array.isArray(data.items)||data.items.length>5000)throw Error('批注版本无效或数量超限');
  const ids=new Set();
  for(const [i,n] of data.items.entries()){
    validateNote(n);
    if(!text(n.id)||ids.has(n.id)||n.number!==i+1||!integer(n.created)||!integer(n.modified)||n.created>n.modified||n.modified>data.revision)
      throw Error('批注编号或修订损坏');
    ids.add(n.id);
  }
  return data;
}
export function noteChange(state,{action,id,note,links},makeId){
  const data=structuredClone(state),revision=++data.revision;
  if(action==='associate'){
    if(!Array.isArray(links)||!links.length)throw Error('缺少批注差异');
    for(const {id,baseline,candidate,result,paths} of links){
      const n=data.items.find(item=>item.id===id);
      if(!n||n.deleted||n.baseline!==baseline||!digest(candidate)||!digest(result)||!paths?.length||
        !['open','draft'].includes(n.status))throw Error('批注已变化，请重新预览');
      Object.assign(n,{candidate,result,paths,modified:revision,status:'open'});
    }
  }else if(action==='create'){
    data.items.push({...note,id:makeId(),number:data.items.length+1,created:revision,modified:revision});
  }else{
    const n=data.items.find(row=>row.id===id);
    if(!n)throw Error('批注不存在');
    if(action==='update'&&!n.deleted){
      if((note.composition!==undefined&&note.composition!==n.composition)||(note.edition!==undefined&&note.edition!==n.edition))
        throw Error('不能跨合成或版本改绑批注');
      for(const k of ['result','paths','candidate',...(note.baseline?['box','event','offset','property']:[])])delete n[k];
      Object.assign(n,{...note,id:n.id,number:n.number,created:n.created});
    }
    else if(action==='close'&&!n.deleted)n.status='closed';
    else if(action==='delete')n.deleted=true;
    else if(action==='restore')n.deleted=false;
    else throw Error('批注操作无效');
    n.modified=revision;
  }
  return validateNotes(data);
}

export function pointAt(rect,scene,x,y){
  const scale=(value,start,size,limit)=>Math.max(0,Math.min(limit,Math.round((value-start)*limit/size)));
  return [scale(x,rect.left,rect.width,scene.width),scale(y,rect.top,rect.height,scene.height)];
}
export function noteFrame(rect,start,end,x){
  return Math.max(start,Math.min(end-1,start+Math.round((x-rect.left)*(end-start)/rect.width)));
}
export async function noteDigest(doc){
  const value=new TextEncoder().encode(JSON.stringify(doc));
  const sum=await crypto.subtle.digest('SHA-256',value);
  return Array.from(new Uint8Array(sum),n=>n.toString(16).padStart(2,'0')).join('');
}
