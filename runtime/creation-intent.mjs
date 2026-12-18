import {builtins} from './src/portable-part.mjs';
import {checkEffect} from './src/effects.mjs';
import {hash} from '../src/files.mjs';

const normalize=s=>String(s).normalize('NFKC').replace(/\s/g,'').toLowerCase();
const ban=/^(?:禁止|不要|不得|不能有|不允许|去掉|取消|无(?!需)|no |without )(.+)/i;
const split=s=>s.split(/[。；;！!\n]/).map(s=>s.trim()).filter(Boolean);
export function creationIntent(body,revisions=[]){
  let strategy=body.strategy??'smart';
  // Only affirmative user commands can widen scope. Ignore filenames, quotes and negations.
  for(const message of [body.prompt,...revisions]){
    for(const part of message.replace(/@【[^】]*】|“[^”]*”|「[^」]*」|"[^"]*"/g,'').split(/[，。；！!,;\n]/)){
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
  const prohibited=new Map();
  for(const clause of clauses){
    for(const field of clause.split(/[,，]/)){
      const text=field.trim(),negative=text.match(ban),allow=text.match(/^(?:改为允许|允许|恢复|保留|allow )(.+)/i);
      if(negative||allow)for(const s of (negative??allow)[1].split(/、|以及|和|\s+and\s+/i)){
        const key=normalize(s);
        if(key)negative?prohibited.set(key,s.trim()):prohibited.delete(key);
      }
    }
  }
  const matching=re=>clauses.filter(c=>!ban.test(c)&&re.test(c)).slice(-5).map(c=>c.slice(0,200));
  const inferred={goal:clauses.find(c=>!ban.test(c))?.slice(0,240),operations:matching(/操作|滑|拖|点|移|按|交互|drag|tap|click/i),
    rules:matching(/只|每|如果|当|规则|必须|only|each|when/i),
    subjects:matching(/编辑|替换|独立|主体|\d+\s*[个只颗枚件]|editable/i),
    result:matching(/结果|最后|结束|变|得到|完成|最终|result|final/i)};
  const user={original,revisions:[...revisions],prohibited:[...prohibited.values()]};
  const revision=hash(JSON.stringify([user,strategy,body.files,body.resources])).slice(0,16);
  return {revision,strategy,user,inferred};
}

export function conflict(intent,values){
  const text=normalize(values.filter(Boolean).join(' '));
  return intent.user.prohibited.find(v=>text.includes(normalize(v)));
}

export function resourceScope(doc,intent,files,selected=[]){
  if(!Array.isArray(selected)||selected.some(k=>typeof k!=='string'))throw Error('请按工程资源 ID 指定复用范围');
  const {manifest}=doc,{strategy,user}=intent;
  const entries=manifest.resources?.portable??[];
  const byId=new Map(entries.map(t=>[t.hash,t]));
  const paths=new Set(files.map(f=>f.path));
  const request=normalize([user.original,...user.revisions].join('\n'));
  const explicit=new Set(selected),required=new Set(selected);
  for(const t of entries){
    const name=normalize(t.name);
    if(name.length<2||!request.includes(name)||conflict(intent,[name]))continue;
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
    const generic=['component','algorithm','effect','generic'].includes(kind)||(!kind&&!!t.effect);
    const named=requested&&(kind!=='gameplay'||selected.includes(t.hash));
    let valid=!conflict(intent,[t.name,t.effect?.name,kind])&&(broad||named||strategy==='smart'&&generic);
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
  const portable=entries.filter(safe);
  for(const key of required)if(!safe(byId.get(key)))throw Error('指定资源不存在、依赖不完整或与当前策略冲突，请核对复用范围 · '+key);
  const resources={version:1,portable};
  // Discovery, read, grep, video_check and host compilation see the same capability.
  // Keep the real editor document outside the model workspace.
  let workspace;
  if(strategy==='project')workspace={...doc,manifest:{...manifest,resources:{...manifest.resources,portable}}};
  else{
    const {positionVersion,timingVersion,contentVersion,runtimeVersion,entry,publicDir}=manifest;
    workspace={manifest:{positionVersion,timingVersion,contentVersion,runtimeVersion,entry,publicDir,resources,
      compositions:manifest.compositions.map(({id,width,height,fps,timing})=>({id,width,height,fps,layerVersion:1,
        animationVersion:1,layerEntry:'src/Stage.tsx',objects:[],timing:{duration:timing?.duration,events:[]}}))},
      values:{positions:{},scales:{},landings:{},timing:{}}};
  }
  return {workspace,portable,explicit,required};
}

export function reviewChoices(program,scene,intent,scope,assets){
  const used=new Set();
  const parts=new Set(program.objects.map(n=>n.part).filter(Boolean));
  for(const row of [...program.objects,...[...parts].flatMap(k=>program.parts?.[k]??[])]){
    if(row.resourceId)used.add(row.resourceId);
    for(const fx of row.effects??[])used.add(fx.id);
  }
  for(const row of scene.objects){
    const term=conflict(intent,[row.name,row.component,row.content?.text,...(row.effects??[]).map(f=>f.name)]);
    if(term)throw Error('图层 '+row.id+' 与要求「禁止'+term+'」冲突，请只修改该对象及关联动作');
  }
  for(const id of scope.required??[])if(!used.has(id))
    throw Error('未使用用户指定的工程资源 '+id+'，请绑定到对应轨道并保留其他对象');
  const choices=scope.portable.filter(t=>used.has(t.hash)).map(t=>({id:t.hash,name:t.name,
    reason:scope.explicit.has(t.hash)?'用户点名复用':'符合复用范围，已绑定'+(t.effect?'效果':'组件')}));
  for(const path of assets)choices.push({path,reason:'工程素材已绑定到可见或音频轨道'});
  if(!choices.some(t=>t.id))choices.push({reason:'未使用已有组件或效果，采用工程内自定义方案'});
  return choices;
}
