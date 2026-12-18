import {isAssetPath,record} from './content.mjs';

// Paths and component keys are identities. All captions and folders are editorial.
const title=value=>typeof value==='string'&&!!value.trim()&&value.length<=160&&!/[\x00-\x1f]/.test(value);
const list=(v,check)=>Array.isArray(v)&&v.every(check)&&new Set(v).size===v.length;
export function validateResources(data){
  const files=new Set();
  if(data===undefined)return files;
  if(!record(data)||data.version!==1||!list(data.folders??[],isAssetPath))throw Error('资源目录版本或文件夹无效');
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
