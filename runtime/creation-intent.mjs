import {requirements,hypothetical,cleanBrief,requirementAt} from './src/creation-requirements.mjs';
import {extractReuse} from './creation-reuse.mjs';
import {resourceFacts} from '../src/resources.mjs';
import {validateLayerScene,layerGraph,layerFrame,frameSubset} from '../src/layers.mjs';
import {builtins} from './src/portable-part.mjs';
import {rangeValues} from './src/guard.mjs';
import {checkEffect,sampleEffects} from './src/effects.mjs';
import {hash} from '../src/files.mjs';

const normalize=s=>String(s).normalize('NFKC').replace(/\s/g,'').toLowerCase();
const ban=/^(?:禁止|不要|不得|不能有|不允许|去掉|取消|无(?!需)|no |without )(.+)/i;
const split=s=>s.split(/[。；;！!\n]/).map(s=>s.trim()).filter(Boolean);
export function creationIntent(body,revisions=[]){
  let strategy=body.strategy??'smart';
  // Only affirmative user commands can widen scope. Ignore filenames, quotes and negations.
  for(const message of [body.prompt,...revisions]){
    if(hypothetical(message))continue;
    for(const part of cleanBrief(message).split(/[，。；！!,;\n]/)){
      const text=part.trim().replace(/^(?:请|这次|现在|切换为|改成|改为|我要|请你)\s*/,'');
      if(/(?:吗|么)$|[?？]/.test(text))continue;
      if(/^(?:自由创作|从零创作|不复用|free creation|from scratch)/i.test(text))strategy='free';
      if(/^(?:智能复用|smart reuse)/i.test(text))strategy='smart';
      const use=text.match(/^(?:基于|沿用|复用|使用|继续用|reuse |use |based on )(?:已有的?|现有的?|原有的?|当前的?|旧的?|the existing |existing |current )(玩法|工程|项目|gameplay|project)/i);
      if(use)strategy=/玩法|gameplay/i.test(use[1])?'gameplay':'project';
    }
  }
  if(!['free','smart','gameplay','project'].includes(strategy))throw Error('请选择自由创作、智能复用、基于已有玩法或基于已有工程');
  const original=body.prompt;
  const clauses=split([original,...revisions].join('\n'));
  const records=requirements(body,revisions);
  const prohibited=new Map();
  for(const r of records){
    if(r.field!=='presence')continue;
    const key=normalize(r.object);
    if(r.value==='exclude'&&!r.shot&&!r.afterShot&&!r.range&&!r.event)prohibited.set(key,r.object);
    else if(r.value!=='exclude')prohibited.delete(key);
  }
  const matching=re=>clauses.filter(c=>!ban.test(c)&&re.test(c)).slice(-5).map(c=>c.slice(0,200));
  const inferred={goal:clauses.find(c=>!ban.test(c))?.slice(0,240),operations:matching(/操作|滑|拖|点|移|按|交互|drag|tap|click/i),
    rules:matching(/只|每|如果|当|规则|必须|only|each|when/i),
    subjects:matching(/编辑|替换|独立|主体|\d+\s*[个只颗枚件]|editable/i),
    result:matching(/结果|最后|结束|变|得到|完成|最终|result|final/i)};
  const user={original,records,previewOnly:hypothetical(revisions.at(-1)??original),revisions:[...revisions],prohibited:[...prohibited.values()]};
  const revision=hash(JSON.stringify([user,strategy,body.files,body.resources])).slice(0,16);
  return {revision,strategy,user,inferred};
}

export function conflict(intent,values,where){
  const text=normalize(values.filter(Boolean).join(' '));
  if(where&&intent.user.records){
    for(const {object,field} of intent.user.records){
      if(field==='presence'&&text.includes(normalize(object))&&requirementAt(intent.user.records,field,where,object)?.value==='exclude')return object;
    }
    return;
  }
  return intent.user.prohibited.find(v=>text.includes(normalize(v)));
}

function demand(user){
  const text=cleanBrief([user.original,...user.revisions].join('\n'));
  return {effect:/特效|效果|弹|反馈|动效|effect|bounce/i.test(text),motion:/轨迹|动作|运动|motion|movement/i.test(text),
    appearance:/外观|样式|造型|形象|appearance|style/i.test(text),gameplay:/玩法|规则|gameplay/i.test(text)};
}
function ordinary(part){
  if(!Array.isArray(part?.layers)||!part.layers.length||part.layers.length>2000||!part.root||![part.width,part.height,part.fps].every(n=>Number.isFinite(n)&&n>0))return false;
  if(part.layers.some(t=>!t?.layer?.id))return false;
  const rows=part.layers.map(t=>t.layer),byId=new Map(rows.map(n=>[n.id,n]));
  if(!byId.has(part.root)||byId.size!==rows.length||byId.get(part.root).parentId)return false;
  try{validateLayerScene({id:'Discovery',animationVersion:1,objects:rows});}catch{return false;}
  return rows.every(row=>{
    if(row.anchor&&!byId.has(row.anchor))return false;
    let n=row;
    for(let i=0;n&&i<100;i++,n=byId.get(n.parentId))if(n.id===part.root)return true;
    return false;
  });
}
export function resourceScope(doc,intent,files,selected=[],previous){
  if(!Array.isArray(selected)||selected.some(k=>typeof k!=='string'))throw Error('请按工程资源 ID 指定复用范围');
  const {manifest}=doc,{strategy,user}=intent;
  const needs=demand(user);
  const all=manifest.resources?.portable??[];
  const extraction=extractReuse(doc,user,all,previous);
  const entries=extraction?[extraction.item]:all;
  const facts=new Map(entries.map(t=>[t.hash,resourceFacts(t)]));
  const byId=new Map(entries.map(t=>[t.hash,t]));
  const paths=new Set(files.map(f=>f.path));
  const request=normalize(cleanBrief([user.original,...user.revisions].join('\n')));
  const explicit=new Set(selected),required=new Set(selected);
  if(extraction){explicit.add(extraction.item.hash);required.add(extraction.item.hash);}
  for(const t of entries){
    const name=normalize(t.name);
    if(['旧玩法','已有玩法','当前工程','旧工程'].includes(name)||name.length<2||!request.includes(name)||conflict(intent,[name]))continue;
    const field=split([user.original,...user.revisions].join('\n')).flatMap(s=>s.split(/[,，]/)).map(normalize)
      .findLast(s=>s.includes(name));
    if(!field||/不复用|不要|禁止|不用|别用|不得/.test(field))continue;
    explicit.add(t.hash);
    if(/复用|使用|沿用|reuse/.test(field))required.add(t.hash);
  }
  const allowed=new Map(),visiting=new Set();
  const broad=strategy==='gameplay'||strategy==='project';
  function safe(t){
    if(!t||visiting.has(t)||visiting.size>32)return false;
    if(allowed.has(t))return allowed.get(t);
    visiting.add(t);
    const requested=explicit.has(t.hash);
    const kind=t.category??t.part?.category??t.effect?.category;
    const info=facts.get(t.hash);
    const generic=['component','algorithm','effect','generic'].includes(kind)||(!kind&&(!!t.effect||ordinary(t.part)));
    const named=requested&&(kind!=='gameplay'||selected.includes(t.hash));
    let valid=!info.invalid&&!info.requiresReview&&!info.createsEvents&&
      info.dependencies.media.every(k=>paths.has(k)&&Array.isArray(t.part?.assets)&&t.part.assets.includes(k))&&
      info.dependencies.resources.every(k=>safe(byId.get(k)))&&!conflict(intent,[t.name,t.effect?.name,kind])&&(broad||named||strategy==='smart'&&generic);
    function dependencies(row){
      if(!row)return false;
      if(!broad&&row!==t&&row!==t.part&&['gameplay','template'].includes(row.category))return false;
      const deps=row.dependencies??[];
      return Array.isArray(deps)&&deps.every(k=>typeof k==='string'&&safe(byId.get(k)))&&
        (!row.resourceId||safe(byId.get(row.resourceId)));
    }
    function effect(fx){
      if(!fx||conflict(intent,[fx.name,fx.id])||!dependencies(fx))return false;
      try{checkEffect(fx);return true;}catch{return false;}
    }
    valid=valid&&dependencies(t)&&(t.effect?effect(t.effect):
      t.part&&!t.part.drawing&&dependencies(t.part)&&Array.isArray(t.part.assets)&&t.part.assets.every(k=>paths.has(k)&&!conflict(intent,[k]))&&
      Array.isArray(t.part.layers)&&t.part.layers.length>0&&t.part.layers.every(entry=>{
        const {layer,effects=[]}=entry??{};
        return layer&&builtins.has(layer.component)&&!conflict(intent,[layer.name,layer.id,layer.content?.text])&&
        dependencies(layer)&&(!layer.content?.asset||t.part.assets.includes(layer.content.asset.default))&&
        [effects,layer.effects??[]].every(stack=>Array.isArray(stack)&&stack.every(effect));
      }));
    visiting.delete(t);allowed.set(t,!!valid);return valid;
  }
  const rank=t=>Number(needs.effect&&!!t.effect)*4+
    Number(needs.motion&&facts.get(t.hash).fields.includes('keys'))*2+Number(needs.appearance&&!!t.part);
  const portable=entries.filter(safe).sort((a,b)=>rank(b)-rank(a));
  for(const key of required)if(!safe(byId.get(key)))throw Error('指定资源不存在、依赖不完整或与当前策略冲突，请核对复用范围 · '+key);
  const resources={version:1,portable};
  // Discovery, read, grep, video_check and host compilation see the same capability.
  // Keep the real editor document outside the model workspace.
  let workspace;
  if(strategy==='project'&&!extraction&&!user.records.some(r=>r.value==='exclude'))workspace={...doc,manifest:{...manifest,resources:{version:1,...manifest.resources,portable}}};
  else{
    const {positionVersion,timingVersion,contentVersion,runtimeVersion,entry,publicDir}=manifest;
    workspace={manifest:{positionVersion,timingVersion:timingVersion??1,contentVersion,runtimeVersion,entry,publicDir,resources,
      compositions:manifest.compositions.map(({id,width,height,fps,timing,duration})=>({id,width,height,fps,layerVersion:1,
        animationVersion:1,layerEntry:'src/Stage.tsx',objects:[],timing:{duration:duration??timing?.duration,events:[]}}))},
      values:{positions:{},scales:{},landings:{},timing:{}}};
  }
  const catalog=entries.map(t=>({id:t.hash,...facts.get(t.hash),discoverable:true,usable:!!allowed.get(t.hash),
    writeBack:false}));
  return {workspace,portable,explicit,required,catalog,needs,extraction};
}

function effectEvidence(scene,values,effect){
  const matches=f=>f.id===effect.id&&f.type===effect.type&&JSON.stringify(f.program)===JSON.stringify(effect.program)&&
    JSON.stringify(f.keys)===JSON.stringify(effect.keys);
  if(!scene.fps||!scene.timing?.duration)return {effectStatus:'unknown'};
  const cuts=[...new Set([0,scene.timing.duration,...(scene.regions??[]).flatMap(r=>[r.from,r.to])])].sort((a,b)=>a-b);
  let budget=400000;
  for(let i=1;i<cuts.length;i++){
    const active=rangeValues(scene,values,cuts[i-1]),graph=layerGraph(scene,active);
    const targets=graph.all.filter(n=>!n.audio&&(!n.group||n.size)&&
      [n,...graph.ancestors(n)].some(a=>a.effects?.some(matches)));
    if(!targets.length)continue;
    const scope=frameSubset(graph,targets.map(n=>n.id));
    for(let frame=cuts[i-1];frame<cuts[i];frame++){
      if((budget-=scope.all.length)<0)return {effectStatus:'unknown'};
      const nodes=layerFrame(scope,active,frame).nodes;
      for(const target of targets){
        const row=nodes.get(target.id);
        if(!row.visible)continue;
        const [w,h]=row.size??[scene.width,scene.height];
        const [x,y]=row.tr.pivot;
        if(x+w*row.tr.scale/2<=0||x-w*row.tr.scale/2>=scene.width||
          y+h*row.tr.scale/2<=0||y-h*row.tr.scale/2>=scene.height)continue;
        for(const owner of [row,...graph.ancestors(row)])for(const f of owner.effects??[])if(matches(f)){
          let changed=false;
          sampleEffects([{...f,delay:f.delay+owner.cutIn/scene.fps}],frame/scene.fps,w,h,()=>{changed=true;});
          if(changed)return {effectStatus:'active',target:row.id,frame};
        }
      }
    }
  }
  return {effectStatus:'referenced'};
}

export function reviewChoices(program,scene,intent,scope,assets,values={}){
  const used=new Set();
  const parts=new Set(program.objects.map(n=>n.part).filter(Boolean));
  for(const row of [...program.objects,...[...parts].flatMap(k=>program.parts?.[k]??[])]){
    if(row.resourceId)used.add(row.resourceId);
    for(const fx of row.effects??[])used.add(fx.id);
  }
  if(scope.retainedTracks){
    const present=new Set(scene.objects.map(n=>n.id));
    for(const id of scope.retainedTracks)if(!present.has(id))throw Error('成片缺少要求保留的轨道 '+id);
  }
  reviewPresence(scene,intent,scope);
  for(const row of [...program.objects,...[...parts].flatMap(k=>program.parts?.[k]??[]),...program.effectDefinitions??[]]){
    const info=resourceFacts({effect:row});
    if(info.invalid||info.requiresReview||info.createsEvents||info.dependencies.resources.some(id=>!scope.portable.some(t=>t.hash===id)))
      throw Error('候选 '+row.id+' 存在未授权的资源依赖或隐藏行为，请移除并只绑定允许的资源');
  }
  const evidence=new Map();
  for(const t of scope.portable)if(used.has(t.hash)&&t.effect){
    const bound=scene.objects.some(n=>n.effects?.some(f=>f.id===t.effect.id&&f.type===t.effect.type&&
      JSON.stringify(f.program)===JSON.stringify(t.effect.program)&&JSON.stringify(f.keys)===JSON.stringify(t.effect.keys)));
    const proof=effectEvidence(scene,values,t.effect);
    evidence.set(t.hash,proof);
    if(!scope.required?.has(t.hash)||proof.effectStatus==='active')continue;
    if(!bound)throw Error('未实际绑定指定效果原件 '+t.hash);
    if(proof.effectStatus==='unknown')throw Error('指定效果证据不足 '+t.hash);
    throw Error('指定效果未生效 '+t.hash+'，请核对延迟、裁剪和目标图层可见性');
  }
  for(const t of scope.portable)if(t.part&&scope.required?.has(t.hash)&&!scene.objects.some(n=>n.resourceId===t.hash&&
    scene.objects.some(child=>child.parentId===n.id&&child.from<n.to&&child.to>n.from)))
    throw Error('未实际绑定指定组件原件 '+t.hash);
  for(const id of scope.required??[])if(!used.has(id))
    throw Error('未使用用户指定的工程资源 '+id+'，请绑定到对应轨道并保留其他对象');
  const choices=scope.portable.filter(t=>used.has(t.hash)).map(t=>({id:t.hash,name:t.name,...evidence.get(t.hash),
    reason:evidence.get(t.hash)?.effectStatus==='referenced'?'仅引用，未生效':evidence.get(t.hash)?.effectStatus==='unknown'?'效果证据不足':scope.explicit.has(t.hash)?'用户点名复用':'符合复用范围，已绑定'+(t.effect?'效果':'组件')}));
  for(const path of assets)choices.push({path,reason:'工程素材已绑定到可见或音频轨道'});
  if(!choices.some(t=>t.id))choices.push({reason:'未使用已有组件或效果，采用工程内自定义方案'});
  return choices;
}

function reviewPresence(scene,intent,scope){
  const records=intent.user.records?.filter(r=>r.field==='presence')??[];
  if(!records.length)return;
  const duration=scene.timing?.duration??scene.duration??1;
  const shots=scene.shots?.length?scene.shots:[{from:0,to:duration}];
  // Retain the original ledger. Only bind relative references to the reviewed cut.
  const rows=records.map(r=>{
    if(r.shot||r.afterShot){
      const start=scene.shots?.[r.shot?r.shot-1:r.afterShot];
      if(!start)throw Error('缺少指定镜头，请用 shots 声明实际分镜起止帧');
      return {...r,range:{from:start.from,to:r.shot?start.to:duration}};
    }
    if(r.event){
      const events=scene.timing?.events?.filter(e=>e.id===r.event);
      if(events?.length!==1||!Number.isSafeInteger(events[0].base))throw Error('缺少唯一事件 '+r.event);
      return {...r,range:{from:events[0].base,to:events[0].base+1}};
    }
    if(r.range&&r.range.to>duration)throw Error('指定帧超出成片范围，请核对 '+r.raw);
    return r;
  });
  const resolved={user:{records:rows}};
  const objects=new Map(scene.objects.map(n=>[n.id,n]));
  const byId=new Map(scope.portable.map(t=>[t.hash,t]));
  const seen=new Set();
  const events=(scene.timing?.events??[]).map(e=>({
    id:e.id,name:e.name,from:e.base,to:e.base+1,participants:[...e.sources??[],e.result,...e.targets??[]]
  }));
  for(const row of [...scene.objects,...events]){
    const values=[],visited=new Set();
    function add(n){
      if(!n||visited.has(n))return;
      visited.add(n);
      values.push(n.id,n.role,n.name,n.component,n.content?.text,n.content?.asset?.default,n.font);
      for(const option of n.content?.asset?.options??[])values.push(option.path);
      for(const entry of n.layers??[])for(const fx of entry.effects??[])values.push(fx.id,fx.name);
      for(const fx of n.effects??[])values.push(fx.id,fx.name);
      for(const ref of [n.parentId,n.anchor,n.anchorId,n.source,...n.participants??[]])if(ref)add(objects.get(ref));
      for(const ref of [n.resourceId,...Array.isArray(n.dependencies)?n.dependencies:[]]){
        const t=byId.get(ref);
        if(t&&!visited.has(t)){values.push(t.name);add(t);add(t.part);add(t.effect);for(const entry of t.part?.layers??[])add(entry.layer);}
      }
    }
    add(row);
    const text=normalize(values.filter(Boolean).join(' '));
    for(const [index,shot] of shots.entries()){
      const from=Math.max(row.from??0,shot.from),to=Math.min(row.to??duration,shot.to);
      if(from>=to)continue;
      const edges=new Set([from,...rows.flatMap(r=>r.range?[r.range.from,r.range.to]:[]).filter(f=>f>from&&f<to)]);
      for(const frame of edges){
        const where={frame,shot:index+1},term=conflict(resolved,values,where);
        if(term)throw Error('图层 '+row.id+' 第 '+frame+' 帧与要求「禁止'+term+'」冲突，请只修改该对象及关联动作');
        for(const r of rows)if(!row.participants&&r.value==='keep'&&text.includes(normalize(r.object))&&
          requirementAt(rows,'presence',where,r.object)===r)seen.add(r.id);
      }
    }
  }
  const edges=new Set([0,...rows.flatMap(r=>r.range?[r.range.from,r.range.to]:[])]);
  for(const r of rows)if(r.value==='keep'&&!seen.has(r.id)){
    for(const frame of edges)if(frame<duration&&requirementAt(rows,'presence',{frame},r.object)===r)
      throw Error((r.shot?'第 '+r.shot+' 镜':'成片')+'缺少要求保留的 '+r.object+'，请恢复原对象');
  }
}
