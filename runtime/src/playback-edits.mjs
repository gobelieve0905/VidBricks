import {compress} from './bake.mjs';
import {materialize} from './rule-engine.mjs';
import {sampleLayer} from '../../src/layers.mjs';
import {same} from '../../src/changes.mjs';

function conflict(reason){
  throw Object.assign(Error('已保留原稿。'+reason),{scopeConflict:true});
}

// Compare the accepted native tracks to a fresh replay, including frames
// between compressed keys. Never take a candidate's declared checks on trust.
export function verifyReplayTracks(scene,simulation){
  const rows=new Map(scene.objects.map(n=>[n.id,n]));
  for(const track of simulation.objects){
    const row=rows.get(track.id);
    if(!row||row.from!==track.states[0].f||row.to!==track.states.at(-1).f+1)conflict(track.id+' 生存区间与规则回放冲突');
    const expected={keys:track.states.map(({f,position:[x,y]})=>({f,x,y,scale:100,opacity:100,ease:'linear'}))};
    const edit=scene.inputEdits?.[row.id];
    const offsets=edit?.source==='display'?new Map(edit.offsets):new Map();
    if([...offsets.keys()].some(f=>f<row.from||f>=row.to))conflict(row.id+' 显示偏移超出新规则的生存区间');
    for(let f=row.from;f<row.to;f++){
      const a=sampleLayer(row,{},f,f),b=sampleLayer(expected,{},f,f);
      const [dx,dy]=offsets.get(f)??[0,0];
      if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.abs(row.pivot[0]+a.x-b.x-dx)>1e-6||Math.abs(row.pivot[1]+a.y-b.y-dy)>1e-6||
         a.scale!==b.scale||a.opacity!==b.opacity)conflict(track.id+' 第 '+f+' 帧存在未归类的局部轨迹，不能用规则重算覆盖');
    }
  }
}

export function applyDisplay(row,edit){
  if(edit?.source!=='display')return row;
  const offsets=new Map(edit.offsets),samples=[];
  for(let f=row.from;f<row.to;f++){
    const [dx,dy]=offsets.get(f)??[0,0],p=sampleLayer(row,{},f,f);
    samples.push({f,x:p.x+dx,y:p.y+dy,scale:p.scale,opacity:p.opacity,ease:'linear'});
  }
  return {...row,keys:compress(samples,new Set(),1e-8).keys};
}

export function acceptInputs(scene,next,candidate,impact,request){
  if(!scene.playback)return next;
  const targets=new Set(impact.entries.filter(e=>e.kind==='direct'&&e.path[0]==='keys').map(e=>e.id));
  const segments=scene.playback.segments.filter(s=>s.bodies.some(b=>targets.has(b.id)));
  if(!segments.length)return next;
  if((scene.trackState?.speed??1)!==1||impact.scope.window||impact.scope.edits||scene.trackState?.origin)
    conflict('规则轨迹需要在原速下单独核对，请保留原稿');
  const baseline=materialize({playback:scene.playback,objects:scene.objects},scene.timing.duration).simulation;
  verifyReplayTracks(scene,baseline);
  const history={...scene.inputEdits};
  if(!/操作输入|玩法输入|逻辑轨迹/.test(request.prompt)){
    for(const track of baseline.objects)if(targets.has(track.id)){
      const row=next.objects.find(n=>n.id===track.id);
      const origin={keys:track.states.map(({f,position:[x,y]})=>({f,x,y,scale:100,opacity:100,ease:'linear'}))};
      const offsets=[];
      for(let f=row.from;f<row.to;f++){
        const a=sampleLayer(row,{},f,f),b=sampleLayer(origin,{},f,f);
        const dx=row.pivot[0]+a.x-b.x,dy=row.pivot[1]+a.y-b.y;
        if(dx||dy)offsets.push([f,[dx,dy]]);
      }
      history[row.id]={source:'display',offsets};
    }
    const result={...next,inputEdits:history};
    verifyReplayTracks(result,baseline);
    impact.motion='仅改变画面轨迹，玩法输入保持不变。';
    return result;
  }
  if(!candidate.playback)
    conflict('运动缺少原速操作输入，请单独预览或改用显示偏移');
  const playback=structuredClone(scene.playback);
  for(const segment of segments){
    const index=scene.playback.segments.indexOf(segment),fresh=candidate.playback.segments[index];
    if(!fresh)conflict('缺少原规则片段');
    const allowed=a=>targets.has(a.id)&&!a.state&&(a.position||a.velocity);
    const fixed=s=>({...s,inputs:(s.inputs??[]).filter(a=>!allowed(a))});
    if(!same(fixed(segment),fixed(fresh)))conflict('局部运动不能改动其他操作或规则');
    playback.segments[index].inputs=structuredClone(fresh.inputs??[]);
    for(const body of segment.bodies)if(targets.has(body.id)){
      const inputs=playback.segments[index].inputs.filter(a=>allowed(a)&&a.id===body.id);
      history[body.id]={source:'local',level:segment.level,inputs};
    }
  }
  const {simulation}=materialize({playback,objects:scene.objects},scene.timing.duration);
  if(!same(simulation.events,baseline.events))conflict('局部操作输入改变了规则事件，请单独预览');
  verifyReplayTracks({...next,inputEdits:history},simulation);
  impact.motion='同步更新玩法操作输入。';
  return {...next,playback,inputEdits:history};
}
