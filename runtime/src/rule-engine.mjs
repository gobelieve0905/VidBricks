import {compress} from './bake.mjs';

// Data only. No property paths, calls into project code, or unbounded loops.
const check=(ok,note)=>{if(!ok)throw Error('规则模拟 · '+note);};
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e7;
const integer=(x,lo,hi)=>Number.isSafeInteger(x)&&x>=lo&&x<=hi;
const vector=v=>Array.isArray(v)&&v.length===2&&v.every(number);
const id=k=>typeof k==='string'&&/^[a-zA-Z][\w:-]{0,79}$/.test(k)&&!Object.hasOwn(Object.prototype,k)&&k!=='prototype';
const list=(a,max)=>Array.isArray(a)&&a.length<=max;
function fields(obj,keys){
  check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).every(k=>keys.split(' ').includes(k)),'含未知字段或脚本，请使用声明式数据');
}
function state(obj){
  check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length<=64&&
    Object.entries(obj).every(([k,v])=>id(k)&&number(v)),'状态和参数须为有限数值，最多 64 项');
}
const ops=new Map(Object.entries({
  add:(a,b)=>a+b,sub:(a,b)=>a-b,mul:(a,b)=>a*b,div:(a,b)=>a/b,min:Math.min,max:Math.max,
  lt:(a,b)=>+(a<b),gt:(a,b)=>+(a>b),eq:(a,b)=>+(a===b),and:(a,b)=>+(!!a&&!!b),or:(a,b)=>+(!!a||!!b)
}));
function evaluate(x,env,depth=0){
  check(depth<=12,'表达式嵌套超过 12 层');
  if(number(x))return x;
  if(typeof x==='string'){
    check(id(x)&&Object.hasOwn(env,x),'未知变量 '+x);
    return env[x];
  }
  check(list(x,3)&&x.length===3&&ops.has(x[0]),'仅支持白名单二元表达式');
  const n=ops.get(x[0])(evaluate(x[1],env,depth+1),evaluate(x[2],env,depth+1));
  check(number(n),'表达式溢出或除零');
  return n;
}
function expression(x,keys,depth=0){
  check(depth<=12,'表达式嵌套过深');
  if(number(x)||typeof x==='string'&&keys.has(x))return;
  check(list(x,3)&&x.length===3&&ops.has(x[0]),'请使用白名单表达式');
  expression(x[1],keys,depth+1);expression(x[2],keys,depth+1);
}
export function validatePlayback(data,duration){
  fields(data,'version segments');
  check(data.version===1&&list(data.segments,64)&&data.segments.length,'需要 version 1 和 1–64 个规则片段');
  check(JSON.stringify(data).length<=500000,'规则数据过大，请拆分');
  const ids=new Set(),targets=new Set();
  let samples=0,events=0;
  for(const s of data.segments){
    fields(s,'level from to seed bodies inputs rules state params gravity bounds assertions');
    check(integer(s.level,1,9999)&&integer(s.from,0,duration-1)&&integer(s.to,s.from+1,duration)&&
      integer(s.seed,0,0xffffffff),'关卡、帧范围或种子无效');
    state(s.state??{});state(s.params??{});
    check(!Object.keys(s.state??{}).some(k=>Object.hasOwn(s.params??{},k)),'参数与状态重名');
    check(list(s.bodies,512)&&s.bodies.length&&list(s.inputs??[],4096)&&list(s.rules,128),'对象、操作或规则数量无效');
    check((samples+=s.bodies.length*(s.to-s.from))<=120000&&(events+=s.rules.length)<=256,'超出 120000 个对象帧或 256 条规则');
    check(vector(s.gravity??[0,0])&&(!s.bounds||list(s.bounds,4)&&s.bounds.length===4&&s.bounds.every(number)&&
      s.bounds[0]<s.bounds[2]&&s.bounds[1]<s.bounds[3]),'重力或边界参数无效');
    const variables=new Set(['count','events','frame','elapsed']);
    for(const k of [...Object.keys(s.state??{}),...Object.keys(s.params??{})]){
      check(!variables.has(k),'状态与保留名称冲突 '+k);
      variables.add(k);
    }
    check(list(s.assertions??[],64),'每段最多 64 个断言');
    for(const a of s.assertions??[]){
      fields(a,'f test message');
      expression(a.test,variables);
      check(integer(a.f,s.from,s.to-1)&&typeof a.message==='string'&&a.message.length<=160,'断言帧或提示无效');
    }
    const local=new Set(),outputs=new Set();
    for(const b of s.bodies){
      fields(b,'id position velocity radius team tag dormant jitter solid');
      check(id(b.id)&&!ids.has(b.id)&&vector(b.position)&&vector(b.velocity??[0,0]),'对象 ID 重复或位置、速度无效 '+b.id);
      check((b.team===undefined||typeof b.team==='string'&&b.team.trim()&&b.team.length<=80)&&
        (b.tag===undefined||id(b.tag))&&[b.dormant,b.solid].every(v=>v===undefined||typeof v==='boolean')&&
        [b.radius??1,b.jitter??0].every(v=>number(v)&&v>=0),'对象属性无效 '+b.id);
      ids.add(b.id);local.add(b.id);
    }
    for(const input of s.inputs??[]){
      fields(input,'f id position velocity state');
      check(integer(input.f,s.from,s.to-1)&&(!input.id||local.has(input.id)),'操作帧越界或目标不存在');
      for(const k of ['position','velocity'])if(input[k]!==undefined)check(local.has(input.id)&&vector(input[k]),'操作向量无效');
      state(input.state??{});
      check(Object.keys(input.state??{}).every(k=>Object.hasOwn(s.state??{},k)),'操作写入未知状态');
    }
    for(const r of s.rules){
      fields(r,'id op when ids tag team near distance count sameTeam set velocity outputs targets strength');
      check(id(r.id)&&!ids.has(r.id),'规则 ID 无效或重复 '+r.id);ids.add(r.id);
      check(['set','velocity','hit','force','spawn','merge','split','remove'].includes(r.op),'不支持的操作 '+r.op);
      check(list(r.ids??[],512)&&(r.ids??[]).every(k=>local.has(k))&&integer(r.count??1,1,512),'查询对象或数量无效 '+r.id);
      if(r.near!==undefined)check(local.has(r.near)&&number(r.distance??0)&&(r.distance??0)>=0,'查询中心或距离无效');
      if(r.op==='force')check(r.near&&number(r.strength),'吸引或排斥需要中心及有符号强度');
      expression(r.when??1,variables);
      if(r.set)expression(r.set[1],variables);
      if(r.op==='set')check(r.set,'请提供状态赋值');
      if(r.sameTeam!==undefined)check(typeof r.sameTeam==='boolean','阵营条件必须为布尔值');
      check(list(r.targets??[],32),'反馈目标数量无效');
      for(const k of r.targets??[]){
        check(id(k)&&!targets.has(k)&&!['force','set','velocity'].includes(r.op),'重复或无效反馈目标 '+k);
        targets.add(k);
      }
      const size=r.outputs?.length??0;
      check(list(r.outputs??[],32)&&(r.op==='split'?size>=2:['merge','spawn'].includes(r.op)?size===1:!size),'创建、合并或分裂的结果数无效');
      for(const k of r.outputs??[]){
        check(!outputs.has(k)&&s.bodies.some(b=>b.id===k&&b.dormant),'结果必须是尚未分配的待创建对象 '+k);
        outputs.add(k);
      }
      if(r.set)check(Object.hasOwn(s.state??{},r.set[0])&&list(r.set,2)&&r.set.length===2,'状态写入无效');
      if(r.op==='velocity')check(vector(r.velocity),'请提供速度');
    }
  }
  for(const key of targets)check(!ids.has(key),'反馈与对象或事件共用 ID '+key);
  return data;
}
function begin(s){
  let seed=s.seed;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296-.5)*2;
  const bodies=s.bodies.map(b=>({...b,position:b.position.map(p=>p+random()*(b.jitter??0)),
    velocity:[...b.velocity??[0,0]],from:b.dormant?null:s.from,to:s.to}));
  return {bodies,state:{...s.state},events:[],fired:[]};
}
const live=(b,f)=>b.from!==null&&b.from<=f&&f<b.to;
function move(s,world,f,budget){
  const active=world.bodies.filter(b=>live(b,f));
  for(const b of active)for(let i=0;i<2;i++){
    b.velocity[i]+=s.gravity?.[i]??0;
    b.position[i]+=b.velocity[i];
  }
  const solid=active.filter(b=>b.solid);
  budget(solid.length**2);
  for(const [i,a] of solid.entries())for(let j=i+1;j<solid.length;j++){
    const b=solid[j],dx=b.position[0]-a.position[0],dy=b.position[1]-a.position[1];
    const d=Math.hypot(dx,dy),overlap=(a.radius??1)+(b.radius??1)-d;
    if(overlap<=0)continue;
    const normal=d?[dx/d,dy/d]:[1,0];
    const impulse=Math.max(0,normal.reduce((v,k,t)=>v+k*(a.velocity[t]-b.velocity[t]),0));
    for(let t=0;t<2;t++){
      a.position[t]-=normal[t]*overlap/2;b.position[t]+=normal[t]*overlap/2;
      a.velocity[t]-=normal[t]*impulse;b.velocity[t]+=normal[t]*impulse;
    }
  }
  if(s.bounds)for(const b of active)for(let i=0;i<2;i++){
    const min=s.bounds[i]+(b.radius??1),max=s.bounds[i+2]-(b.radius??1);
    check(min<=max,'对象大于边界 '+b.id);
    const pos=b.position[i];
    if(pos<min||pos>max){
      b.position[i]=Math.min(max,Math.max(min,pos));
      b.velocity[i]=(pos<min?1:-1)*Math.abs(b.velocity[i]);
    }
  }
}
function step(s,world,f,inputs,budget,onAttract){
  const {bodies,state,events,fired}=world;
  const lookup=new Map(bodies.map(b=>[b.id,b]));
  if(f>s.from)move(s,world,f,budget);
  for(const a of inputs){
    const b=lookup.get(a.id);
    if(a.position)b.position=[...a.position];
    if(a.velocity)b.velocity=[...a.velocity];
    Object.assign(state,a.state);
  }
  for(const r of s.rules){
    if(fired.includes(r.id))continue;
    budget(bodies.length+(r.ids?.length??0));
    const center=lookup.get(r.near),filter=r.ids&&new Set(r.ids);
    if(center&&!live(center,f))continue;
    const found=bodies.filter(b=>live(b,f)&&b!==center&&(!filter||filter.has(b.id))&&(!r.tag||r.tag===b.tag)&&
      (!r.team||r.team===b.team)&&(!center||Math.hypot(b.position[0]-center.position[0],b.position[1]-center.position[1])<=
        (r.distance??((b.radius??1)+(center.radius??1)))));
    const env={...s.params,...state,frame:f,elapsed:f-s.from,count:found.length,events:events.length};
    const n=r.count??1;
    if(found.length<n||!evaluate(r.when??1,env))continue;
    let picked=found.slice(0,n);
    if(r.sameTeam){
      const groups=new Map();
      for(const b of found)if(b.team){
        if(!groups.has(b.team))groups.set(b.team,[]);
        groups.get(b.team).push(b);
      }
      const group=[...groups.values()].find(g=>g.length>=n);
      if(!group)continue;
      picked=group.slice(0,n);
    }
    if(r.op==='force'){
      for(const b of picked){
        const diff=center.position.map((v,i)=>v-b.position[i]);
        const d=Math.hypot(...diff);
        if(d&&r.strength>0)onAttract?.(r.id,f,center.id,b.id);
        if(d)for(let i=0;i<2;i++)b.velocity[i]+=r.strength*diff[i]/d;
      }
      continue;
    }
    if(r.set)state[r.set[0]]=evaluate(r.set[1],env);
    if(r.op==='velocity')for(const b of picked)b.velocity=[...r.velocity];
    if(['hit','remove','spawn','merge','split'].includes(r.op)){
      const sources=picked.map(b=>b.id);
      if(['merge','split','remove'].includes(r.op))for(const b of picked){
        check(f>b.from,b.id+' 消失前必须至少可见一帧');
        b.to=f;
      }
      for(const key of r.outputs??[]){
        const b=lookup.get(key);
        b.from=f;
        b.sources=sources;
      }
      for(const [i,result] of (r.outputs?.length?r.outputs:[undefined]).entries()){
        check(events.length<256,'事件数量超出 256 条');
        events.push({id:i?r.id+'-'+i:r.id,f,sources,result,targets:i?[]:r.targets??[]});
      }
    }
    fired.push(r.id);
  }
  for(const a of s.assertions??[])if(a.f===f){
    const env={...s.params,...state,frame:f,elapsed:f-s.from,count:bodies.filter(b=>live(b,f)).length,events:events.length};
    check(evaluate(a.test,env),'第 '+s.level+' 关第 '+f+' 帧断言失败 · '+a.message);
  }
  for(const b of bodies)check(vector(b.position)&&vector(b.velocity),'坐标或速度溢出 '+b.id);
}
// One cache per editing session. Nothing in it is serialized into a project.
export function replay(data,duration,{until=duration-1,cache,stats={},onAttract}={}){
  stats.steps=0;stats.reused=0;
  validatePlayback(data,duration);
  check(integer(until,0,duration-1),'回放帧越界');
  const end=performance.now()+1500;
  let left=5000000;
  const budget=n=>check((left-=n)>=0&&performance.now()<end,'超出计算预算，请减少对象或拆分片段');
  const updated=[];
  const result=data.segments.map((s,i)=>{
    if(s.from>until)return;
    const {inputs:actions,...definition}=s;
    const key=JSON.stringify(definition);
    const prior=cache?.[i];
    const limit=Math.min(s.to,until+1);
    let valid=limit;
    if(key===prior?.key){
      const old=prior.actions;
      for(let j=0;j<Math.max(old.length,actions?.length??0);j++)if(JSON.stringify(old[j])!==JSON.stringify(actions?.[j]))
        valid=Math.min(valid,old[j]?.f??Infinity,actions?.[j]?.f??Infinity);
    }else valid=s.from;
    const checkpoints=prior?.points.filter(p=>p.next<=valid&&p.next>s.from)??[];
    const last=checkpoints.at(-1),start=last?.next??s.from;
    const frames=last?prior.frames.slice(0,start-s.from):[];
    const world=last?structuredClone(last.world):begin(s),inputs=new Map();
    stats.reused+=frames.length;
    for(const a of s.inputs??[]){
      if(!inputs.has(a.f))inputs.set(a.f,[]);
      inputs.get(a.f).push(a);
    }
    for(let f=start;f<limit;f++){
      stats.steps++;
      budget(s.bodies.length);
      step(s,world,f,inputs.get(f)??[],budget,onAttract);
      frames.push(world.bodies.filter(b=>live(b,f)).map(b=>({id:b.id,f,position:[...b.position]})));
      if(cache&&((f+1-s.from)%Math.max(30,Math.ceil((s.to-s.from)/32))===0||f+1===limit))
        checkpoints.push({next:f+1,world:structuredClone(world)});
    }
    if(cache)updated[i]={key,actions:structuredClone(actions??[]),points:checkpoints.slice(-33),frames:structuredClone(frames)};
    return {level:s.level,world,frames};
  }).filter(Boolean);
  if(cache)cache.splice(0,cache.length,...updated);
  return result;
}

// Only the interval and IDs declared in a segment belong to its computation.
// Independent legacy tracks, events and visual declarations remain intact.
export function materialize(program,duration,options){
  if(!program.playback)return program;
  const runs=replay(program.playback,duration,options);
  const shots=new Map(),owned=new Set(),targets=new Map(),events=[],feedback=new Set();
  for(const s of program.playback.segments)for(const r of s.rules)for(const id of r.targets??[])feedback.add(id);
  for(const {world,frames} of runs){
    for(const b of world.bodies){
      owned.add(b.id);
      if(b.from!==null)shots.set(b.id,{id:b.id,team:b.team,from:b.from,to:b.to,states:[]});
    }
    for(const frame of frames)for(const {id,...pose} of frame)shots.get(id).states.push(pose);
    for(const e of world.events){
      events.push(e);
      for(const key of e.targets)targets.set(key,e.f);
    }
  }
  check(Array.isArray(program.objects),'请提供 objects 外观图层');
  const visual=new Set(program.objects.map(n=>n?.id));
  for(const key of [...owned,...feedback])check(visual.has(key),'缺少外观图层 '+key);
  check(!visual.has(undefined),'外观图层缺少有效 ID');
  const objects=program.objects.filter(n=>(!owned.has(n.id)||shots.has(n.id))&&(!feedback.has(n.id)||targets.has(n.id))).map(n=>{
    if(targets.has(n.id)){
      const from=targets.get(n.id),delta=from-(n.from??from);
      return {...n,from,...(n.to!=null?{to:n.to+delta}:{}),
        ...(n.keys?{keys:n.keys.map(k=>({...k,f:k.f+delta}))}:{})};
    }
    const track=shots.get(n.id);
    if(!track)return n;
    const {keys,motion,...row}=n;
    return {...row,from:track.from,to:track.to};
  });
  const pins=new Set(events.flatMap(e=>[e.f-1,e.f,e.f+1]));
  const stats=options?.stats??{};
  stats.raw=0;stats.keys=0;stats.error=0;
  for(const shot of shots.values()){
    const raw=shot.states.map(({f,position:[x,y]})=>({f,x,y,scale:100,opacity:100,ease:'linear'}));
    const {keys,maxError}=compress(raw,pins,.1);
    stats.raw+=raw.length;stats.keys+=keys.length;stats.error=Math.max(stats.error,maxError);
    shot.states=keys.map(({f,x,y})=>({f,position:[x,y]}));
  }
  const prior=program.simulation??{unit:'frame',objects:[],events:[]};
  check(prior.unit==='frame'&&Array.isArray(prior.objects)&&Array.isArray(prior.events),'旧轨道格式无效');
  return {...program,objects,simulation:{unit:'frame',events:[...prior.events,...events],
    objects:[...prior.objects.filter(b=>!owned.has(b.id)),...Array.from(shots.values(),({id,team,states})=>({id,team,states}))]}};
}
