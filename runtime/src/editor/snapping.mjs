// Inputs are composition coordinates or frames. Keep the tolerance in CSS pixels.
export function nearest(points,targets,delta,tolerance,min=-Infinity,max=Infinity){
  let distance=Infinity,match;
  for(const point of points){
    for(const target of targets){
      const offset=target-point;
      const gap=Math.abs(offset-delta);
      if(offset<min||offset>max||gap>tolerance||gap>=distance)continue;
      distance=gap;
      match={delta:offset,target};
    }
  }
  return match;
}

export function geometry(rects){
  if(!rects.length)return;
  const axis=(start,size)=>{
    const low=Math.min(...rects.map(r=>r[start]));
    const high=Math.max(...rects.map(r=>r[start]+r[size]));
    return [low,(low+high)/2,high];
  };
  return {x:axis('left','width'),y:axis('top','height')};
}

// Freeze reference geometry for the gesture. Never snap to a moving descendant
// or to a containing group that would change bounds during the drag.
export function snapGeometry(graph,rects,selection,scene){
  const roots=graph.roots(selection).filter(n=>!n.disabled);
  const moving=new Set(roots.map(n=>n.id));
  const parents=new Set(roots.flatMap(n=>graph.ancestors(n).map(p=>p.id)));
  const selected=[],targets=[{left:0,top:0,width:scene.width,height:scene.height}];
  for(const [id,rect] of rects){
    const node=graph.nodes.get(id);
    if(moving.has(id)||graph.ancestors(node).some(p=>moving.has(p.id)))selected.push(rect);
    else if(!parents.has(id))targets.push(rect);
  }
  const bounds=geometry(selected);
  if(!bounds)return;
  const guides=targets.map(r=>geometry([r]));
  function axis(key,delta,tolerance){
    const [a,c,b]=bounds[key];
    const center=nearest([c],guides.map(g=>g[key][1]),delta,tolerance);
    const edge=nearest([a,b],guides.flatMap(g=>[g[key][0],g[key][2]]),delta,tolerance);
    if(!center)return edge;
    if(!edge)return center;
    return Math.abs(center.delta-delta)<=Math.abs(edge.delta-delta)?center:edge;
  }
  return {bounds,axis};
}
