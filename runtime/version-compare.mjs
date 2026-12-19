import {same} from '../src/changes.mjs';
import {readVersion} from './version-store.mjs';
import {withVersion} from './version-files.mjs';
import {prepare,still} from './host.mjs';

function changed(a,b){
  return [...new Set([...a.keys(),...b.keys()])].filter(id=>!same(a.get(id),b.get(id)));
}
function snapshot(doc,id,record){
  const scene=doc.manifest.compositions.find(n=>n.id===id);
  const values=doc.values;
  const objects=new Map((scene?.objects??[]).map(n=>[n.id,[n,values.layers?.[id]?.edits?.[n.id],
    values.positions?.[n.id],values.scales?.[n.id],values.content?.[n.id]]]));
  const files=new Map((record.files??[]).filter(f=>f.path.includes('/')).map(f=>[f.path,f.digest]));
  return {scene,objects,files};
}
export async function compareVersions(root,{left,right,id,frame,fps},signal){
  if(!Number.isSafeInteger(frame)||frame<0||!Number.isFinite(fps)||fps<=0)throw Error('比较时间无效');
  async function inspect(key){
    const record=readVersion(root,key);
    if(record.status==='document')return {...snapshot(record.doc,id,record),missing:['仅文档']};
    if(record.status!=='complete')return {objects:new Map(),files:new Map(),missing:record.missing};
    return withVersion(root,key,async(folder,doc)=>{
      signal?.throwIfAborted();
      const data=snapshot(doc,id,record),{scene}=data;
      if(!scene)return {...data,missing:['无对应合成']};
      const at=Math.round(frame*scene.fps/fps);
      if(at>=(scene.duration??scene.timing.duration))return {...data,missing:['已超出版本时长']};
      const shot=await prepare({directory:folder,id,mode:'preview'});
      const png=await still(shot,at);
      signal?.throwIfAborted();
      return {...data,image:{frame:at,fps:scene.fps,width:scene.width,height:scene.height,
        src:'data:image/png;base64,'+png.toString('base64')}};
    });
  }
  const a=await inspect(left),b=left===right?a:await inspect(right);
  const items=[a,b].map(({image,missing})=>({image,missing}));
  const files=changed(a.files,b.files);
  return {items,objects:changed(a.objects,b.objects),media:files.filter(k=>k.startsWith('media/')),
    source:files.filter(k=>k.startsWith('src/')),timing:!same(a.scene?.timing,b.scene?.timing),
    identical:!!a.image&&a.image.src===b.image?.src};
}
