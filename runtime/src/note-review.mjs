import {same} from '../../src/changes.mjs';
import {parameter} from './effect-detail.mjs';
import {effectKey,localDetails,adjustDetails} from './note-detail.mjs';
import {eventFrame} from '../../src/timing.mjs';
import {scopeFor} from './guard.mjs';
import {shotAt} from './insert.mjs';
import {propertyChanges} from './manual-edits.mjs';

export function eventAt(scene,values,id){
  const event=scene.timing?.events?.find(e=>e.id===id);
  return event?eventFrame(values,event,event.legacyKey?values.landings?.[event.legacyKey]:0):undefined;
}
export function groupNotes(rows,{scene,values,edition,baseline,graph,selection=[],references=[]}){
  const groups=new Map(),seen=new Set(),fields=[];
  for(const n of rows){
    if(seen.has(n.id))continue;
    seen.add(n.id);
    const fail=why=>{throw Error('#'+n.number+' · '+why);};
    if(n.deleted||!['open','draft'].includes(n.status))fail('请先复核状态');
    if(n.event&&eventAt(scene,values,n.event)+n.offset!==n.from)fail('事件已移动或删除，请重新定位');
    if(n.composition!==scene.id||n.edition!==edition||n.baseline!==baseline||n.width!==scene.width||n.height!==scene.height||
      n.fps!==scene.fps||n.to>graph.duration)fail('版本或时序已变化，请重新定位');
    const targets=n.targets.filter(id=>(!selection.length||selection.includes(id))&&(!references.length||references.includes(id)));
    if(!targets.length)fail('请指定与选区和引用相符的目标');
    for(const id of targets){
      const row=graph.nodes.get(id);
      if(!row||row.removed||row.disabled||[row,...graph.ancestors(row)].some(r=>r.disabled||r.protect?.length&&(!n.property||r.protect.includes(effectKey(n.property)?'animation':n.property))))
        fail('目标已删除、锁定或受保护 '+id);
    }
    let at=n.from;
    while(at<n.to){
      const shot=shotAt(scene,values,at);
      const end=Math.min(shot.to,n.to);
      if(end<=at)fail('镜头区间无效');
      const from=n.limit?at:shot.from,to=n.limit?end:shot.to;
      const scope={kind:'range',from,to,targets:[...targets].sort()};
      scopeFor(scene,values,scope,at);
      for(const id of targets){
        const property=effectKey(n.property)??n.property;
        if(fields.some(x=>x.id===id&&(!property||!x.property||x.property===property)&&x.message!==n.message&&x.from<to&&x.to>from))
          fail('同一属性意见重叠，请先合并或分别提交');
        fields.push({id,property,from,to,message:n.message});
      }
      const key=JSON.stringify([scope,localDetails({notes:[n]})]);
      if(!groups.has(key))groups.set(key,{scope,frame:at,notes:[]});
      groups.get(key).notes.push({id:n.id,number:n.number,targets,property:n.property,event:n.event,box:n.box,
        from:at,to:end,limit:n.limit,message:n.message});
      at=end;
    }
  }
  if(!groups.size)throw Error('请勾选待处理意见');
  return [...groups.values()];
}
export function notePrompt(group){
  return JSON.stringify(group.notes.map(({id,...item})=>item));
}
function fieldValue(n,c,value){
  const key=effectKey(n.property);
  if(!key||c.path[0]!=='effects')return value;
  return (value??[]).filter(f=>parameter(f)?.key===key).map(f=>f.detail);
}
function relevantChange(n,c){
  if(!n.targets.includes(c.layer))return false;
  if(!effectKey(n.property)||c.path[0]!=='effects')return !n.property||c.path.includes(n.property);
  return !same(fieldValue(n,c,c.before),fieldValue(n,c,c.value));
}

export function noteDiff(group,before,after,id){
  const changes=propertyChanges(before,after,id);
  const {from,to,targets}=group.scope;
  if(changes.some(c=>!targets.includes(c.layer)||c.from<from||c.to>to))throw Error('候选超出批注范围，已保留原稿');
  return group.notes.map(n=>{
    const relevant=changes.filter(c=>relevantChange(n,c));
    return {id:n.id,number:n.number,complete:n.targets.every(id=>relevant.some(c=>c.layer===id)),changes:relevant};
  });
}

export async function reviewGroups(groups,state,attached,send){
  let next=state.current;
  const frames=new Set(),results=[];
  for(const group of groups){
    const {scope,frame}=group;
    const attachment=attached&&!frames.has(frame)?{at:frame,doc:state.current}:undefined;
    const local=localDetails(group);
    if(!local)frames.add(frame);
    const result=local?{next:adjustDetails(next,state.composition,group)}:await send({action:'refine',privateNotes:true,id:state.composition,frame,scope,doc:next,
      version:state.version,revision:state.revision,prompt:notePrompt(group),attachment});
    if(result.previewOnly)throw Error(result.summary||'未完成候选不能用于批注应用');
    if(!result.next)throw Error([...(result.conflicts??[]),...(result.outside??[])].join(' / ')||'没有可用的修改');
    const diff=noteDiff(group,next,result.next,state.composition);
    results.push({group,diff,compare:result.compare});
    next=result.next;
  }
  // A later group can revert an earlier edit inside its own permitted range.
  if(results.length>1){
    const final=propertyChanges(state.current,next,state.composition);
    for(const {group,diff} of results)for(const row of diff){
      const note=group.notes.find(n=>n.id===row.id);
      row.complete&&=row.changes.every(change=>{
        let covered=0;
        for(const c of final){
          if(c.layer!==change.layer||!same(c.path,change.path)||!relevantChange(note,c))continue;
          if(same(fieldValue(note,c,c.value),fieldValue(note,change,change.value)))
            covered+=Math.max(0,Math.min(c.to,change.to)-Math.max(c.from,change.from));
        }
        return covered===change.to-change.from;
      });
    }
  }
  return {next,results};
}

export function statusOf(n,digest,phase){
  if(n.status==='closed')return 'closed';
  if(n.result===digest&&digest)return 'applied';
  if(n.baseline!==digest)return 'stale';
  return phase??n.status;
}
export function associations(results,baseline,candidate,result){
  const byId=new Map();
  for(const {diff} of results)for(const d of diff){
    if(!d.complete||!d.changes.length)throw Error('#'+d.number+' 未全部落实，保留原稿，请单独重试');
    if(!byId.has(d.id))byId.set(d.id,{id:d.id,baseline,candidate,result,paths:[]});
    const link=byId.get(d.id);
    link.paths.push(...d.changes.map(c=>c.layer+' · '+c.path.join('.')+' ['+c.from+','+c.to+')'));
    link.paths=[...new Set(link.paths)].slice(0,100);
  }
  return [...byId.values()];
}
