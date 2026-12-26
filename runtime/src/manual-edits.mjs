import {layerData,layerGraph} from '../../src/layers.mjs';
import {differences,same} from '../../src/changes.mjs';
import {contentValue} from '../../src/content.mjs';
import {rangeValues} from './guard.mjs';
import {selectScene} from './scene.mjs';
import {lengthOf} from './insert.mjs';

// Compare editable values, not operation names. Resolve shared props and region
// overlays first so a full keyframe array or a family edit is not a blanket lock.
function snapshot(scene,values,frame){
  if(frame>=lengthOf(scene))return new Map();
  const active=rangeValues(scene,values,frame);
  const rows=new Map();
  for(const n of layerGraph(scene,active).all){
    if(n.removed)continue;
    const [x,y]=active.positions?.[n.id]??[0,0];
    const fields={x,y,scale:active.scales?.[n.id]??100,scaleX:active.scalesX?.[n.id]??active.scales?.[n.id]??100,scaleY:active.scalesY?.[n.id]??active.scales?.[n.id]??100,opacity:n.opacity??100,
      size:n.size,pivot:n.pivot,crop:n.crop,effects:n.effects,role:n.role,family:n.family,blendMode:n.blendMode,
      shift:n.shift??0,in:n.in,out:n.out,from:n.from,to:n.to,order:n.order,parent:n.parentId,
      hidden:!!n.hidden,name:n.name,props:n.props,animation:n.animation,typography:n.typography,
      mode:n.timeMode,sync:n.sync,editGroup:n.editGroup,link:n.link,anchor:n.anchorId,component:n.component,
      keys:Object.fromEntries((n.keys??[]).map(({f,...key})=>[f,key]))};
    for(const key of Object.keys(n.content??{}))fields[key]=contentValue(active,n,key);
    rows.set(n.id,fields);
  }
  rows.set(null,{production:scene.production,timing:active.timing,landings:active.landings});
  return rows;
}

export function propertyChanges(before,after,id){
  const a=selectScene(before.manifest,id),b=selectScene(after.manifest,id);
  const edges=new Set([0,lengthOf(a),lengthOf(b)]);
  for(const region of [...a.regions??[],...b.regions??[]]){edges.add(region.from);edges.add(region.to);}
  const points=[...edges].sort((a,b)=>a-b),changes=[];
  for(let i=1;i<points.length;i++){
    const from=points[i-1],to=points[i];
    const left=snapshot(a,before.values,from),right=snapshot(b,after.values,from);
    for(const layer of new Set([...left.keys(),...right.keys()])){
      const old=left.get(layer),next=right.get(layer);
      if(same(old,next))continue;
      const diff=old&&next?differences(old,next):[{path:['exists'],before:!!old,value:!!next}];
      for(const {path,before,value} of diff){
        changes.push({layer,name:old?.name??next?.name??id,from,to,path,before,value});
      }
    }
  }
  return changes;
}
function overlaps(mark,change){
  return mark.layer===change.layer&&mark.from<change.to&&change.from<mark.to&&
    (same(mark.path,change.path)||change.path[0]==='exists'||change.path[0]==='component'||
      (change.path[0]==='hidden'&&change.value===true));
}

export function conflictsWith(marks,changes){
  const hits=new Map();
  for(const c of changes){
    for(const m of marks){
      if(!overlaps(m,c))continue;
      const from=Math.max(m.from,c.from),to=Math.min(m.to,c.to);
      hits.set(JSON.stringify([c.layer,m.path,from,to]),{...c,from,to,manualPath:m.path});
    }
  }
  return [...hits.values()];
}

// Imported projects and old saves can have overrides without ownership marks.
// Only whole-scene replacement drops those overrides. A deleted template layer
// that stays absent has no effective change and must not trigger a warning.
export function replacementConflicts(before,after,id,marks,changes=propertyChanges(before,after,id)){
  const hits=conflictsWith(marks,changes);
  // A recently edited field may share a layer with unrelated older overrides.
  // Only subtract the intervals already reported for the same change.
  const covered=new Map();
  const keyOf=c=>JSON.stringify([c.layer,c.path]);
  for(const hit of hits){
    const key=keyOf(hit);
    if(!covered.has(key))covered.set(key,[]);
    covered.get(key).push(hit);
  }
  for(const spans of covered.values())spans.sort((a,b)=>a.from-b.from);
  const scene=selectScene(before.manifest,id);
  let frame,values,nodes;
  for(const change of changes){
    const {layer,path:[field,key],from}=change;
    // Changes are ordered by region. Resolve each active overlay once.
    if(frame!==from){
      frame=from;
      values=rangeValues(scene,before.values,from);
      nodes=layerGraph(scene,values).nodes;
    }
    if(layer===null){
      if(field!=='production'&&(!['timing','landings'].includes(field)||!Object.hasOwn(values[field]??{},key)))continue;
    }else{
      const node=nodes.get(layer);
      if(!node)continue;
      const {edits,components}=layerData(scene,values);
      const edit=edits[layer]??{},shared=components[node.family]??{},content=values.content?.[layer]??{};
      const moved=Object.hasOwn(values.positions??{},layer),scaled=Object.hasOwn(values.scales??{},layer),scaledX=Object.hasOwn(values.scalesX??{},layer),scaledY=Object.hasOwn(values.scalesY??{},layer);
      const affected=field==='exists'
        ? moved||scaled||scaledX||scaledY||Object.keys(edit).length||Object.keys(shared).length||Object.keys(content).length
        : field==='props'?Object.hasOwn(shared,key)||Object.hasOwn(edit.props??{},key)
        : field==='x'||field==='y'?moved
        : field==='scaleX'?scaled||scaledX
        : field==='scaleY'?scaled||scaledY
        : field==='scale'?scaled
        : Object.hasOwn(content,field)||Object.hasOwn(edit,({parent:'parentId',mode:'timeMode'})[field]??field);
      if(!affected)continue;
    }
    let cursor=from;
    for(const span of covered.get(keyOf(change))??[]){
      if(span.from>=change.to)break;
      if(span.from>cursor)hits.push({...change,from:cursor,to:span.from,override:true});
      cursor=Math.max(cursor,span.to);
      if(cursor>=change.to)break;
    }
    if(cursor<change.to)hits.push({...change,from:cursor,override:true});
  }
  return hits;
}

const transform=new Set(['x','y','scale','scaleX','scaleY','pivot','opacity','keys','hidden','parent','animation']);
const timing=new Set(['shift','from','to','in','out','mode','sync','anchor','link','animation','timing','parent']);
// Keep derived effects separate from authored fields. A moved group changes
// the view of its children without transferring ownership of their positions.
export function handoffReview(before,after,id,marks=[],replace=false){
  const a=selectScene(before.manifest,id),b=selectScene(after.manifest,id);
  const all=propertyChanges(before,after,id);
  const duration=[lengthOf(a),lengthOf(b)],end=Math.min(...duration);
  // Outside the common duration every snapshot row disappears at once.
  // Show that cut once instead of calling it a layer deletion.
  const changes=all.filter(c=>c.from<end);
  const hits=replace?replacementConflicts(before,after,id,marks,changes):conflictsWith(marks,changes);
  if(duration[0]>end)for(const mark of marks){
    if(mark.to<=end)continue;
    hits.push({layer:mark.layer,name:a.objects.find(n=>n.id===mark.layer)?.name??mark.layer??id,
      from:Math.max(mark.from,end),to:mark.to,path:['duration'],manualPath:mark.path,
      before:duration[0],value:end});
  }
  const effects=[],byStart=new Map();
  for(const c of changes){
    if(!byStart.has(c.from))byStart.set(c.from,[]);
    byStart.get(c.from).push(c);
  }
  if(duration[0]!==duration[1]&&!byStart.has(0))byStart.set(0,[]);
  for(const [from,rows] of byStart){
    const left=layerGraph(a,rangeValues(a,before.values,from));
    const right=layerGraph(b,rangeValues(b,after.values,from));
    const to=rows[0]?.to??end;
    const index=new Map();
    for(const c of rows){
      if(!index.has(c.layer))index.set(c.layer,[]);
      index.get(c.layer).push(c);
    }
    for(const n of left.all){
      const next=right.nodes.get(n.id);
      if(n.removed||!next||next.removed)continue;
      const parents=new Set([...left.ancestors(n),...right.ancestors(next)].map(p=>p.id));
      const span=row=>[row.cutIn,row.cutOut];
      const moved=!same(span(n),span(next))||n.offset!==next.offset;
      const sources=new Set(parents);
      if(moved){
        sources.add(null);
        for(const [graph,row] of [[left,n],[right,next]]){
          const anchor=graph.nodes.get(row.anchorId);
          if(!anchor)continue;
          sources.add(anchor.id);
          for(const parent of graph.ancestors(anchor))sources.add(parent.id);
        }
      }
      const causes=[...sources].flatMap(source=>index.get(source)??[]).filter(c=>
        parents.has(c.layer)&&transform.has(c.path[0])||moved&&timing.has(c.path[0]));
      if(!moved&&!causes.length)continue;
      effects.push({layer:n.id,name:n.name,from,to,audio:n.audio,anchor:next.anchorId,
        before:span(n),value:span(next),moved,causes});
      for(const c of causes)for(const m of marks){
        if(m.layer!==n.id||m.from>=to||m.to<=from)continue;
        if(!moved&&!transform.has(m.path[0]))continue;
        hits.push({...c,from:Math.max(from,m.from),to:Math.min(to,m.to),
          dependent:n.id,dependentName:n.name,manualPath:m.path});
      }
    }
  }
  // Report remaining intervals even when the middle of a manual edit changes.
  const retained=trackEdits(marks,hits.filter(h=>h.manualPath).map(h=>({
    layer:h.dependent??h.layer,path:h.manualPath,from:h.from,to:h.to
  })),false);
  const shots=s=>s.shots?.map(({name,from,to})=>({name,from,to}))??[];
  const affected=new Set([...changes,...effects].map(c=>c.layer));
  affected.delete(null);
  return {changes,effects,hits,retained,duration,affected:[...affected],
    shots:same(shots(a),shots(b))?null:[shots(a),shots(b)],
    removed:changes.some(c=>c.path[0]==='exists'&&!c.value)};
}

// A confirmed AI overwrite retires only the overlapping slice. History keeps
// the previous immutable list so undo also restores manual ownership.
export function trackEdits(marks,changes,manual){
  let result=marks;
  for(const c of changes){
    const next=[];
    let baseline=c.before;
    for(const m of result){
      if(!overlaps(m,c)||manual&&!same(m.path,c.path)){next.push(m);continue;}
      if(m.from<c.from)next.push({...m,to:c.from});
      if(m.to>c.to)next.push({...m,from:c.to});
      if(same(m.path,c.path))baseline=m.baseline;
    }
    if(manual&&!same(baseline,c.value)){
      const {layer,path,from,to}=c;
      next.push({layer,path,from,to,baseline});
    }
    result=next;
  }
  return result;
}
