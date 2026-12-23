import {isAssetPath,record} from './content.mjs';

// Paths and component keys are identities. All captions and folders are editorial.
const title=value=>typeof value==='string'&&!!value.trim()&&value.length<=160&&!/[\x00-\x1f]/.test(value);
const list=(v,check)=>Array.isArray(v)&&v.every(check)&&new Set(v).size===v.length;
export function validateResources(data){
  const files=new Set();
  if(data===undefined)return files;
  if(!record(data)||data.version!==1||!list(data.folders??[],isAssetPath))throw Error('资源目录版本或文件夹无效');
  if(data.portable!==undefined){
    if(!Array.isArray(data.portable)||data.portable.length>2048)throw Error('工程资源数量无效');
    const ids=new Set();
    for(const item of data.portable){
      if(!record(item)||!title(item.name)||!title(item.hash)||ids.has(item.hash)||!!record(item.effect)===!!record(item.part))throw Error('工程资源无效或重复');
      ids.add(item.hash);
      if(item.part){
        if(!list(item.part.assets,isAssetPath)||!Array.isArray(item.part.layers))throw Error('组件依赖无效');
        for(const key of item.part.assets)files.add(key);
      }
    }
  }
  for(const kind of ['assets','components']){
    const group=data[kind]??{};
    if(!record(group))throw Error('资源目录无效 '+kind);
    for(const [key,item] of Object.entries(group)){
      const media=kind==='assets';
      if(!(media?isAssetPath(key):title(key))||!record(item)||
        [item.name,item.usage,item.category].some(v=>v!==undefined&&!title(v))||
        item.folder!==undefined&&item.folder!==''&&!isAssetPath(item.folder)||
        item.removed!==undefined&&(!media||typeof item.removed!=='boolean')||
        item.favorite!==undefined&&typeof item.favorite!=='boolean'||
        !list(item.tags??[],title)||!list(item.assets??[],isAssetPath)||
        !list(item.layers??[],title)||item.preview!==undefined&&(!isAssetPath(item.preview)||!/[.](avif|gif|jpe?g|png|svg|webp)$/i.test(item.preview)))
        throw Error('资源描述无效 '+key);
      if(media)files.add(key);
      if(item.preview)files.add(item.preview);
      for(const path of item.assets??[])files.add(path);
    }
  }
  return files;
}

export function editResources(doc,update){
  const data=structuredClone(doc.manifest.resources??{version:1});
  data.assets??={};data.components??={};data.folders??=[];
  update(data);
  validateResources(data);
  return {...doc,manifest:{...doc.manifest,resources:data}};
}

// Keep code and media out of discovery responses, even for large projects.
export function searchResources(manifest,{query='',kind,offset=0,limit=20}={}){
  const needle=query.trim().toLowerCase();
  const matches=(manifest?.resources?.portable??[]).filter(t=>{
    const type=t.part?'component':'effect';
    return (!kind||type===kind)&&[t.hash,t.name,t.effect?.name,t.effect?.type].some(v=>v?.toLowerCase().includes(needle));
  });
  return {total:matches.length,items:matches.slice(offset,offset+Math.min(80,limit)).map(t=>{
    const {name,hash:id}=t,facts=resourceFacts(t);
    if(t.part)return {id,name,kind:'component',...facts,assets:t.part.assets.length,version:t.part.version??'1.0.0'};
    const {type,version,duration,strength,loop}=t.effect;
    return {id,name,kind:'effect',...facts,type,version,duration,strength,loop};
  })};
}

// Derive the summary from executable data every time. Imported summaries and
// editor labels are never evidence of isolation or of a missing dependency.
export function resourceFacts(item){
  const {part,effect}=item;
  let createsEvents=!!part?.logic,invalid=false,code=false;
  function list(items){
    if(items===undefined)return [];
    if(Array.isArray(items))return items;
    invalid=true;
    return [];
  }
  const refs=new Set(),media=new Set(list(part?.assets)),effects=new Set(),fields=new Set(),slots=new Set(),objects=[];
  function inspect(row){
    if(!row)return;
    if(row.events?.length||row.eventId||row.simulation||row.rules||row.createsEvents)createsEvents=true;
    if(row.drawing||row.script||row.code||row.sourceCode)code=true;
    if(row.dependencies!==undefined&&!Array.isArray(row.dependencies))invalid=true;
    for(const ref of [...Array.isArray(row.dependencies)?row.dependencies:[],...row.resourceId?[row.resourceId]:[]]){
      if(!title(ref))invalid=true;else refs.add(ref);
    }
  }
  function inspectEffect(fx){
    inspect(fx);
    if(fx?.id)effects.add(fx.id);
    fields.add('effects');
    for(const key of Object.keys(fx?.program??{}))fields.add(key);
  }
  inspect(item);inspect(part);
  if(effect)inspectEffect(effect);
  for(const entry of list(part?.layers)){
    const row=entry?.layer;
    if(!row){invalid=true;continue;}
    inspect(entry);inspect(row);
    objects.push(row.id);
    if(row.font)media.add(row.font);
    if(row.content?.asset){
      media.add(row.content.asset.default);
      for(const option of list(row.content.asset.options))media.add(option?.path);
    }
    for(const k of Object.keys(row.content??{}))slots.add(row.id+'.'+k);
    for(const k of Object.keys(row.props??{}))slots.add(row.id+'.props.'+k);
    for(const k of ['keys','props','content','animation','size','pivot','audio'])if(row[k]!=null)fields.add(k);
    for(const fx of [...list(entry.effects),...list(row.effects)])inspectEffect(fx);
  }
  const category=item.category??part?.category??effect?.category??(effect?'effect':createsEvents?'gameplay':'component');
  return {category,preview:part?{width:part.width,height:part.height,root:part.root,asset:[...media][0]}:
    {type:effect?.type,duration:effect?.duration},slots:[...slots],objects,fields:[...fields],createsEvents,
    ...(part?.bindings?.length?{anchors:list(part.bindings).map(({slot,name,requiresLink})=>({slot,name,requiresLink}))}:{}),
    dependencies:{resources:[...refs],media:[...media],effects:[...effects]},requiresReview:code,invalid};
}
