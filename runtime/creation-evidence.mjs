import {layerFrame,layerGraph} from '../src/layers.mjs';

// Preserve the original contact sheet anchors and event triplets. Add up to
// six observations of otherwise hidden lifetimes and real trajectory extrema.
export function supplementFrames(scene,frames){
  const last=scene.timing.duration-1;
  const missing=new Set(),peaks=new Map();
  for(const o of scene.objects){
    if(o.audio)continue;
    if(![...frames].some(f=>o.from<=f&&f<o.to))missing.add(Math.floor((o.from+o.to-1)/2));
    const keys=o.keys??[];
    for(let i=1;i<keys.length-1;i++){
      const k=keys[i],a=keys[i-1],b=keys[i+1];
      for(const field of ['x','y','scale','opacity']){
        const before=k[field]-a[field],after=b[field]-k[field];
        if(before*after<0||field==='opacity'&&before>0&&after===0){
          peaks.set(k.f,(peaks.get(k.f)??0)+1);
        }
      }
    }
  }
  let extra=0;
  const add=f=>{
    if(extra<6&&Number.isSafeInteger(f)&&f>=0&&f<=last&&!frames.has(f)){frames.add(f);extra++;}
  };
  for(const f of missing)add(f);
  const spacing=Math.max(1,Math.round(last/24));
  for(const [f] of [...peaks].sort((a,b)=>b[1]-a[1]||a[0]-b[0])){
    if([...frames].every(t=>Math.abs(t-f)>=spacing))add(f);
    if(extra===6)break;
  }
}

// Geometry is supporting evidence only. It cannot establish pixel visibility.
export function trackEvidence(scene,values,frames){
  const graph=layerGraph(scene,values);
  const selected=graph.all.filter(n=>!n.audio&&!n.invisible&&
    (n.keys?.length||n.cutIn>0||n.cutOut<scene.timing.duration)).slice(0,16);
  if(!selected.length)return;
  const tracks=selected.map(n=>[n.id,[]]);
  for(const f of frames){
    const {nodes}=layerFrame(graph,values,f);
    selected.forEach(({id},i)=>{
      const n=nodes.get(id);
      tracks[i][1].push(n.visible?[...n.tr.pivot.map(Math.round),Math.round(n.tr.scale*100),Math.round(n.alpha*100)]:null);
    });
  }
  return tracks;
}
