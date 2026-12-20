import {isPositionId} from '../src/position.mjs';

const valid=id=>isPositionId(id)&&!Object.hasOwn(Object.prototype,id);
const audio=row=>row?.kind==='audio'||row?.audio||['Music','AgentSfx'].includes(row?.component);
const sound=row=>audio(row)&&(row.anchor!=null||row.component==='AgentSfx'||row.related);
const plain=row=>row&&valid(row.id)&&!row.repeat&&!row.part&&!row.resourceId;

// Only complete an unambiguous declared relationship. A matching time,
// similar name or nearby position cannot establish ownership.
export function repairLinks(program){
  if(!Array.isArray(program?.objects)||!program.objects.some(sound))return program;
  const objects=program.objects.slice(),index=new Map(),links=new Map();
  for(const [i,row] of objects.entries()){
    if(!plain(row))continue;
    index.set(row.id,index.has(row.id)?-1:i);
    if(valid(row.link)&&!audio(row))links.set(row.link,links.has(row.link)?-1:i);
  }
  let changed=false;
  for(const [i,row] of objects.entries()){
    if(!plain(row)||!sound(row)||index.get(row.id)!==i||row.related===false)continue;
    const k=row.anchor===undefined?links.get(row.link):index.get(row.anchor);
    const owner=objects[k];
    if(!owner||audio(owner)||index.get(owner.id)!==k)continue;
    if(owner.link!==undefined&&!valid(owner.link)||row.link!==undefined&&!valid(row.link))continue;
    const link=owner.link??row.link??owner.id;
    if(row.link&&row.link!==link||!owner.link&&links.has(link))continue;
    if(!owner.link){
      objects[k]={...owner,link};
      links.set(link,k);
      changed=true;
    }
    if(row.anchor!==owner.id||row.link!==link||!row.related){
      objects[i]={...row,anchor:owner.id,link,related:true};
      changed=true;
    }
  }
  return changed?{...program,objects}:program;
}

export function soundIssue(reason,objects){
  const match=reason.match(/音效 (\S+) 需要关联同一 link/);
  if(!match)return;
  const object=match[1],row=objects.find(n=>n?.id===object);
  const owner=objects.find(n=>n?.id&&n.id===row?.anchor);
  const frame=row?.from??0;
  const candidates=objects.filter(n=>plain(n)&&!audio(n)&&(n===owner||n.link&&n.link===row?.link||
    n.from===frame||Array.isArray(n.keys)&&n.keys.some(k=>k?.f===frame))).slice(0,6).map(({id,link})=>[id,link]);
  return {object,code:'SFX_LINK',field:'anchor/link',frame,reason,anchor:row?.anchor,link:row?.link,candidates,
    fix:'核对音效 anchor 指向的真实动作或画面 ID，双方 link 必须一致，音效 related:true。候选为 [id,link]，同帧不代表有关联。只修关联，保留声音、时序和画面。'};
}
