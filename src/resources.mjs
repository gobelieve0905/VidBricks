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
    const {name,hash:id}=t;
    if(t.part)return {id,name,kind:'component',requiresReview:!!t.part.drawing,assets:t.part.assets.length,version:t.part.version??'1.0.0'};
    const {type,version,duration,strength,loop}=t.effect;
    return {id,name,kind:'effect',type,version,duration,strength,loop};
  })};
}
