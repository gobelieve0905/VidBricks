import {listVersions} from './version-store.mjs';
import {withVersion} from './version-files.mjs';
import {editionSnapshot,prepare} from './host.mjs';
import {filename} from './src/matrix.mjs';
import {holdVersions} from './version-usage.mjs';

export {holdVersions};

export function historyRows(directory,id,points){
  if(!Array.isArray(points)||!points.length||points.length>5000||new Set(points).size!==points.length)
    throw Error('请选择 1–5000 个不同版本');
  const items=new Map(listVersions(directory).map(item=>[item.id,item]));
  return points.map((point,i)=>{
    const item=items.get(point);
    if(item?.status!=='complete')throw Error('版本不存在或依赖不完整');
    const seq=String(i+1).padStart(3,'0');
    return {point,key:'history:'+point,params:{id,seq,name:item.name},file:filename(seq+'_'+item.name)+'.mp4'};
  });
}

// Load only the item about to render. prepare captures script and asset bytes
// before the private temporary directory is removed.
export function historySnapshot(root,id,point){
  return withVersion(root,point,async(directory,doc,manual,record)=>{
    const base=await prepare({directory,id,mode:'export'});
    const choice=record.view?.id===id?record.view.choice:{};
    return editionSnapshot(directory,base,choice);
  });
}
