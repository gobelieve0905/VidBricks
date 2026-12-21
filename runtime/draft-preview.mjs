import {hash} from '../src/files.mjs';

// Use only visual inputs. Neither a new test value nor an unfinished audio
// track changes the picture. Keep the actual draft and its checks untouched.
export function visualProgram(program){
  const {checks,editableSets,soundtrack,references,...picture}=program;
  return {...picture,objects:picture.objects.filter(o=>o.kind!=='audio'&&!o.audio)};
}

export function draftFrames(scene,changed,focus){
  const last=scene.timing.duration-1;
  const valid=f=>Number.isSafeInteger(f)&&f>=0&&f<=last;
  const frames=new Set();
  if(valid(focus))frames.add(focus);
  // Keep a short-lived change from being crowded out by later title layers.
  const span=row=>(row.to??last+1)-(row.from??0);
  const active=scene.objects.filter(o=>!o.audio&&!o.group&&changed.has(o.id));
  for(const row of active.reverse().sort((a,b)=>span(a)-span(b))){
    const start=row.from??0,end=row.to??last+1;
    if(end-start<last+1)frames.add(Math.floor((start+end-1)/2));
    if(row.keys?.length)frames.add(row.keys[Math.floor(row.keys.length/2)].f);
    if(frames.size>=3)break;
  }
  for(const event of scene.timing.events.slice(-2))frames.add(event.base);
  for(const f of [0,Math.floor(last/2),last])frames.add(f);
  return [...frames].filter(valid).slice(0,6);
}

// A single renderer owns the copy until it settles. Coalesce edits, abort
// obsolete probes between frames and never promote a preview to a receipt.
export function draftPreview({signal,render,report,delay=450}){
  let timer,running,controller,latest,previous,checkedKey,closed=false;
  function cancel(){
    clearTimeout(timer);
    controller?.abort();
    latest=undefined;
  }
  function start(){
    if(running||!latest||closed||signal.aborted)return;
    const task=latest;
    controller=new AbortController();
    const stop=AbortSignal.any([signal,controller.signal]);
    running=Promise.resolve().then(()=>render(task,stop)).then(({image,report:{frames}})=>{
      if(!stop.aborted&&task===latest){
        task.frames=frames;
        previous=task;
        report({phase:'stagePreview',draft:true,image,frames,revision:task.key.slice(0,8),
          updated:Date.now(),problem:task.problem});
      }
    }).catch(error=>{
      if(stop.aborted||task!==latest)return;
      const reason=String(error?.message??'').replace(/Bearer\s+\S+|sk-[\w-]+/gi,'[redacted]')
        .replaceAll(process.cwd(),'工程副本').split('\n')[0].slice(0,180);
      report({phase:'draftStatus',status:'incomplete',reason,revision:task.key.slice(0,8)});
    }).finally(()=>{
      running=controller=undefined;
      if(latest&&latest!==task)schedule();
    });
  }
  function schedule(){
    clearTimeout(timer);
    timer=setTimeout(start,delay);
  }
  return {
    update(program,files,problem){
      if(closed||signal.aborted||!Array.isArray(program?.objects))return;
      const picture=visualProgram(program);
      const key=hash(JSON.stringify([picture,files]));
      if(key===checkedKey&&!problem)return;
      checkedKey=undefined;
      if(latest?.key===key){
        if(!Number.isSafeInteger(problem?.frame)||latest.problem?.frame===problem.frame)return;
        if(previous===latest&&previous.frames?.includes(problem.frame))return;
      }
      cancel();
      const old=new Map(previous?.program.objects.map(o=>[o.id,JSON.stringify(o)]));
      const changed=new Set(picture.objects.filter(o=>old.get(o.id)!==JSON.stringify(o)).map(o=>o.id));
      if(!changed.size)for(const o of picture.objects)if(o.component||o.part)changed.add(o.id);
      latest={key,program:picture,files,changed,problem:problem&&{code:problem.code,object:problem.object,frame:problem.frame}};
      report({phase:'draftStatus',status:'updating'});
      schedule();
    },
    checked(event){
      // Inspecting an asset, crop or solo layer is independent of a pending
      // composition render. Only a full draft view supersedes that render.
      if(event?.source)return;
      if(latest)checkedKey=latest.key;
      cancel();
    },
    incomplete(){
      checkedKey=undefined;
      cancel();
      if(!closed&&!signal.aborted)report({phase:'draftStatus',status:'incomplete'});
    },
    async close(){
      closed=true;
      cancel();
      await running;
    }
  };
}
