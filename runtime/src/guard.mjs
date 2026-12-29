import {linkedOperations} from './editions.mjs';
import {layerFrame,layerGraph,editLayers,sampleLayer} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
import {differences,patch,same} from '../../src/changes.mjs';
import {selectScene} from './scene.mjs';
import {shotAt} from './insert.mjs';
import {editProject} from './edit.mjs';
import {validateProject} from './contract.mjs';

export const properties={
  position:'位置',scale:'大小',scaleX:'宽度',scaleY:'高度',style:'样式',text:'文字',asset:'素材',timing:'时序',animation:'动画',structure:'结构'
};
const all=Object.keys(properties);
const classes={
  move:['position'],position:['position'],scale:['scale'],scaleX:['scaleX'],scaleY:['scaleY'],color:['style'],text:['text'],asset:['asset'],
  component:['style','scale','scaleX','scaleY'],frame:['timing'],duplicate:['structure'],arrange:['structure','position','timing'],
  hidden:['style','structure'],locked:['structure'],opacity:['style'],effects:['animation'],effect:['animation'],animation:['animation'],
  keys:['animation','position','scale','scaleX','scaleY','style'],props:['style'],typography:['style'],
  shift:['timing'],in:['timing'],out:['timing'],timeMode:['timing','animation'],sync:['timing'],order:['structure'],name:['structure']
};
export function protection(scene,values,ids,fields,enabled) {
  const graph=layerGraph(scene,values);
  if(!ids.length||fields.some(k=>!Object.hasOwn(properties,k)))throw Error('请先选择图层和保护属性');
  const edits={};
  for(const id of ids) {
    const row=graph.nodes.get(id);
    if(!row||row.removed||row.disabled)throw Error('图层不可编辑 '+id);
    const locks=new Set(row.protect);
    for(const key of fields)if(enabled)locks.add(key);else locks.delete(key);
    edits[id]={protect:[...locks]};
  }
  return editLayers(scene,values,edits);
}
export function scopeFor(scene,values,options={},frame=0) {
  const graph=layerGraph(scene,values);
  const kind=options.kind??'all';
  const {duration}=graph;
  let from=0,to=duration;
  if(kind==='shot')({from,to}=shotAt(scene,values,frame));
  else if(kind==='range')({from,to}=options);
  else if(!['selection','all'].includes(kind))throw Error('未知操作范围');
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to>duration)throw Error('区间须在合成内，出点应晚于入点');
  const restrict=kind==='selection'||options.targets!==undefined;
  const selected=new Set(kind==='selection'?options.ids:options.targets);
  if(restrict&&(!selected.size||[...selected].some(id=>!graph.nodes.has(id)||graph.nodes.get(id).removed)))
    throw Error('请选择当前合成中的有效图层');
  const ids=graph.all.filter(n=>!n.removed&&
    (!restrict||selected.has(n.id)||graph.ancestors(n).some(p=>selected.has(p.id)))&&
    (!['shot','range'].includes(kind)||n.cutIn<to&&n.cutOut>from)).map(n=>n.id);
  if(restrict&&[...selected].some(id=>!ids.includes(id)))throw Error('引用的图层不在所选时段内');
  return {kind,ids,from,to,...(kind==='all'&&restrict?{targeted:true}:{})};
}

export function inspectChanges(scene,values,scope,operations) {
  if (!Array.isArray(operations)||!operations.length)throw Error('请提供修改操作');
  const graph=layerGraph(scene,values),allowed=new Set(scope.ids);
  const affected=new Set(),conflicts=new Set(),outside=new Set();
  const blocks=(protectedKey,key)=>protectedKey===key||
    protectedKey==='scale'&&['scaleX','scaleY'].includes(key)||
    key==='scale'&&['scaleX','scaleY'].includes(protectedKey);
  const visit=(row,keys)=>{
    if(!row||row.removed)return;
    affected.add(row.id);
    if(!allowed.has(row.id))outside.add(row.id);
    if(keys.includes('text')&&scene.translationLocks?.includes(row.id))conflicts.add(row.name+' · 译文已锁定');
    for(const parent of graph.ancestors(row)){
      if(parent.disabled||parent.protect?.some(lock=>keys.some(key=>blocks(lock,key))))
        conflicts.add(parent.name+' · 父组已保护');
    }
    if(row.disabled)conflicts.add(row.name+' · 图层已锁定');
    for(const key of keys) if(row.protect?.some(lock=>blocks(lock,key)))conflicts.add(row.name+' · '+properties[key]+'已保护');
  };
  for (const {op,id,value} of operations) {
    const fields=k=>{
      if(k!=='keyEdits'||!Array.isArray(value.keyEdits))return classes[k]??all;
      return ['animation',...value.keyEdits.flatMap(p=>Object.keys(p??{}).flatMap(key=>
        key==='f'?[]:key==='opacity'?['style']:key==='scale'?['scale']:
        key==='x'||key==='y'?['position']:key==='scaleX'?['scaleX']:key==='scaleY'?['scaleY']:classes.keys))];
    };
    const keys=op==='layer'?[...new Set(Object.keys(value??{}).flatMap(fields))]:[...(classes[op]??all)];
    const writesPose=['move','position','scale'].includes(op)||op==='component'&&(['scale','scaleX','scaleY','opacity'].some(key=>value?.[key]!==undefined))||op==='layer'&&(['opacity','scaleX','scaleY'].some(key=>value?.[key]!==undefined));
    const poseTargets=op==='component'?graph.all.filter(row=>row.family===id):[graph.nodes.get(id)];
    if(writesPose&&poseTargets.some(row=>row?.keys?.length)&&!keys.includes('animation'))keys.push('animation');
    let targets=[graph.nodes.get(id)];
    if(op==='component')targets=graph.all.filter(n=>n.family===id);
    if(op==='arrange')targets=(value?.ids??[id]).map(id=>graph.nodes.get(id));
    if(op==='frame') {
      // A full time span can still be restricted to particular layers.
      // Resolve layer aliases exactly as applyRefineOperations does.
      const event=scene.timing?.events?.some(e=>e.id===id)?id:graph.nodes.get(id)?.link??id;
      targets=graph.all.filter(n=>n.eventId===event||n.link===event);
      if(!targets.length&&(scope.kind!=='all'||scope.targeted))outside.add(event);
    }
    if(op==='layer'&&Object.hasOwn(value??{},'locked'))conflicts.add('AI 不能更改图层锁');
    for(const n of targets) {
      if(!n)continue;
      visit(n,keys);
      const inherited=keys.filter(key=>!['text','asset'].includes(key));
      if(inherited.length&&n.group)for(const child of graph.all)
        if(graph.ancestors(child).some(parent=>parent.id===n.id))visit(child,inherited);
      // Pose keys do not retime a linked cue. Entry/exit animation can.
      if(keys.includes('timing')||keys.includes('structure')||op==='layer'&&value?.animation!==undefined)
        for(const cue of graph.all)if(cue.anchorId===n.id)visit(cue,['timing']);
    }
    if(op==='arrange'&&value?.target)visit(graph.nodes.get(value.target),['structure']);
    if(['duplicate','arrange'].includes(op)&&['range','shot'].includes(scope.kind))
      conflicts.add('区间内的结构性改动请使用重构');
  }
  return {affected:[...affected],conflicts:[...conflicts],outside:[...outside]};
}

export function rangeValues(scene,values,frame) {
  for(const window of scene.regions??[]) {
    if(frame>=window.from&&frame<window.to)values=patch(values,window.changes);
  }
  return values;
}

export function describeScope(scene,values,scope,frame) {
  const active=rangeValues(scene,values,frame);
  const graph=layerGraph(scene,active),{nodes}=layerFrame(graph,active,frame);
  return scope.ids.map(id=>{
    const n=nodes.get(id),pose=sampleLayer(n,active,frame,n.time);
    return {id,name:n.name,component:n.component,parent:n.parentId,group:n.group,family:n.family,
      locked:n.disabled,protect:scene.translationLocks?.includes(id)?[...new Set([...(n.protect??[]),'text'])]:n.protect,from:n.cutIn,to:n.cutOut,shift:n.shift??0,pivot:n.tr.pivot,size:n.size,
      scale:n.scalable?pose.scale:undefined,offset:[pose.x,pose.y],opacity:pose.opacity,
      effects:n.effects?.map(({id,name})=>({id,name})),animation:n.animation,keys:n.keys,props:n.props,anchor:n.anchorId,mode:n.timeMode,
      typography:n.typography,content:Object.fromEntries(Object.keys(n.content??{}).map(k=>[k,contentValue(active,n,k)])),
      assets:n.content?.asset?.options?.map(option=>option.path)};
  });
}

export function proposal(registry,doc,id,at,options,operations) {
  const {manifest,values}=doc;
  const scene=selectScene(manifest,id);
  const scope=scopeFor(scene,values,options,at);
  const frame=Math.max(scope.from,Math.min(scope.to-1,at));
  operations=linkedOperations(scene,operations);
  const result=inspectChanges(scene,values,scope,operations);
  if(result.conflicts.length||result.outside.length)return {scope,...result,operations};
  const partial=['range','shot'].includes(scope.kind)&&(scope.from>0||scope.to<(scene.duration??scene.timing.duration));
  const graph=layerGraph(scene,values);
  // A whole clip edited in its own time span should stay directly editable.
  // Crossing a cut or changing timing needs a scoped overlay instead.
  const limited=partial&&(scene.regions?.length||operations.some(op=>op.op==='frame'||op.op==='layer'&&
    ['shift','in','out','timeMode'].some(key=>Object.hasOwn(op.value,key)))||result.affected.some(id=>{
    const row=graph.nodes.get(id);
    return row.cutIn<scope.from||row.cutOut>scope.to;
  }));
  const base=limited?rangeValues(scene,values,frame):values;
  const edited=limited?{changes:[],values:base}:editProject(registry,manifest,base,id,frame,operations,true);
  let next={manifest,values:edited.values};
  if(limited) {
    const edges=new Set([scope.from,scope.to]);
    for(const region of scene.regions??[])for(const t of [region.from,region.to])
      if(t>scope.from&&t<scope.to)edges.add(t);
    const cuts=[...edges].sort((a,b)=>a-b),regions=[...scene.regions??[]];
    for(let i=1;i<cuts.length;i++){
      const from=cuts[i-1],to=cuts[i],active=rangeValues(scene,values,from);
      const check=inspectChanges(scene,active,scope,operations);
      if(check.conflicts.length||check.outside.length)return {scope,...check,operations};
      const actual=editProject(registry,manifest,active,id,Math.max(from,Math.min(frame,to-1)),operations,true,true);
      if(!actual.changes.length)continue;
      edited.changes.push(...actual.changes.map(change=>({...change,from,to})));
      const changes=differences(active,actual.values);
      if(changes.length)regions.push({from,to,changes});
    }
    if(!edited.changes.length)throw Error('AI 提议未改变当前草稿');
    const part={...scene,regions};
    next={manifest:{...manifest,compositions:manifest.compositions.map(s=>s===scene?part:s)},values};
  }
  validateProject(registry,next.manifest,next.values);
  return {scope,...result,operations,changes:edited.changes,next};
}

export function assertFresh(proposal,now) {
  if(!proposal||proposal.generation!==now.generation||proposal.version!==now.version||
     proposal.revision!==now.revision||!same(proposal.choice,now.choice))
    throw Error('草稿已变化，请读取最新草稿并重新预览');
}
