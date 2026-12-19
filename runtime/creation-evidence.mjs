import {layerFrame,layerGraph,sourceToFrame} from '../src/layers.mjs';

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
  // A long sequence may keep the same objects alive across many cuts.
  // Keep existing anchors and spread additional observations across gaps.
  const existing=[...frames];
  const gaps=scene.shots?.filter(s=>!existing.some(f=>s.from<=f&&f<s.to))??[];
  const count=Math.min(8,gaps.length);
  for(let i=0;i<count;i++){
    const shot=gaps[Math.floor((i+.5)*gaps.length/count)];
    frames.add(Math.floor((shot.from+shot.to-1)/2));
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

// Only retry a failed motion/contrast sample. Preserve the original evidence
// and seek actual source keys, jumps and intermediate positions, even when
// they are too close to a normal anchor for the first contact sheet.
export function motionProbes(scene,values,frames){
  const graph=layerGraph(scene,values),times=new Set(frames),candidates=new Set();
  const add=f=>{
    if(Number.isSafeInteger(f)&&f>=0&&f<graph.duration&&!times.has(f))candidates.add(f);
  };
  for(const n of graph.all){
    if(n.audio||n.invisible)continue;
    for(const f of trajectoryFrames(n))add(f);
    if(n.cutIn>0)add(n.cutIn);
    if(n.cutOut<graph.duration)add(n.cutOut-1);
  }
  // A dense first track must not consume every probe at the start of the film.
  const ordered=[...candidates].sort((a,b)=>a-b);
  const count=Math.min(8,ordered.length);
  for(let i=0;i<count;i++)times.add(ordered[count===1?0:Math.round(i*(ordered.length-1)/(count-1))]);
  // Custom renderers can animate using the frame clock alone.
  for(let i=1;i<frames.length&&times.size<frames.length+8;i++)times.add(Math.floor((frames[i-1]+frames[i])/2));
  return [...times].sort((a,b)=>a-b);
}

export function* trajectoryFrames(node){
  const keys=node.keys??[];
  for(let i=1;i<keys.length;i++){
    const a=keys[i-1],b=keys[i];
    if(a.x===b.x&&a.y===b.y&&a.scale===b.scale&&a.opacity===b.opacity)continue;
    const start=sourceToFrame(node,a.f),end=sourceToFrame(node,b.f);
    yield end;
    if(a.ease!=='hold')yield Math.floor((start+end)/2);
    yield start;
  }
}

// Downsample every source pixel on the recovery pass. Point sampling alone
// can erase thin outlines and make a valid animation look like a blank sheet.
export function areaPreview({data,width,height},w,h){
  const preview=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const left=Math.floor(x*width/w),right=Math.floor((x+1)*width/w);
    const top=Math.floor(y*height/h),bottom=Math.floor((y+1)*height/h);
    const count=(right-left)*(bottom-top);
    let r=0,g=0,b=0;
    for(let j=top;j<bottom;j++)for(let i=left;i<right;i++){
      const p=4*(width*j+i);
      r+=data[p];g+=data[p+1];b+=data[p+2];
    }
    const index=4*(y*w+x);
    preview[index]=Math.round(r/count);
    preview[index+1]=Math.round(g/count);
    preview[index+2]=Math.round(b/count);
    preview[index+3]=255;
  }
  return preview;
}
