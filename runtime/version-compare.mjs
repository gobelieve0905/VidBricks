import {layerGraph} from '../src/layers.mjs';
import {contentValue} from '../src/content.mjs';
import {same} from '../src/changes.mjs';
import {readVersion} from './version-store.mjs';
import {withVersion} from './version-files.mjs';
import {prepare} from './host.mjs';
import {withStillBatch} from './delivery.mjs';

function changed(a,b){
  return [...new Set([...a.keys(),...b.keys()])].filter(id=>!same(a.get(id),b.get(id)));
}
function snapshot(doc,id,record){
  const scene=doc.manifest.compositions.find(n=>n.id===id);
  const values=doc.values;
  const objects=new Map((scene?.objects??[]).map(n=>[n.id,[n,values.layers?.[id]?.edits?.[n.id],
    values.positions?.[n.id],values.scales?.[n.id],values.content?.[n.id]]]));
  const files=new Map((record.files??[]).filter(f=>f.path.includes('/')).map(f=>[f.path,f.digest]));
  const layers=scene?.layerVersion===1&&record.status!=='document'?
    layerGraph(scene,values).all.filter(n=>!n.removed):scene?.objects??[];
  const rows=new Map(layers.map(n=>[n.id,{
    name:n.name!==n.id?n.name:undefined,text:contentValue(values,n,'text'),
    options:n.content?.asset?.options??[],asset:contentValue(values,n,'asset'),kind:n.content?.asset?.kind,
    color:contentValue(values,n,'color')??n.props?.tint??n.props?.color,
    position:[n.pivot,values.positions?.[n.id]],size:[n.size,values.scales?.[n.id]],
    hidden:!!n.hidden,animation:n.animation,range:[n.from,n.to],typography:n.typography
  }]));
  return {scene,objects,files,rows};
}
// Match against A's catalogue when a file was overwritten in place. B's
// original option label may still describe the old bytes.
function mediaLabel(options,files,digest){
  if(!digest)return;
  const matches=options.filter(o=>files.get('media/'+o.path)===digest);
  const label=matches.length===1?matches[0].name:undefined;
  if(label&&label!==matches[0].path&&!/[\\/]/.test(label))return label;
}

// Only compare resolved properties. An unrelated file changing does not imply a visible edit.
function describeEdits(a,b){
  if(!a.scene||!b.scene||a.missing||b.missing)return [];
  const edits=[];
  for(const id of new Set([...a.rows.keys(),...b.rows.keys()])){
    const left=a.rows.get(id),right=b.rows.get(id);
    const name=right?.name||left?.name;
    if(!left||!right){edits.push({name,type:left?'removed':'added'});continue;}
    for(const type of ['text','name','color','position','size','hidden','animation','range','typography']){
      if(same(left[type],right[type]))continue;
      const row={name,type};
      if(['text','name','hidden'].includes(type)){row.from=left[type];row.to=right[type];}
      edits.push(row);
    }
    const before=a.files.get('media/'+left.asset),after=b.files.get('media/'+right.asset);
    if(left.asset!==right.asset||(right.asset&&before&&after&&before!==after)){
      const from=mediaLabel(left.options,a.files,before);
      const to=left.asset===right.asset?mediaLabel(left.options,a.files,after):mediaLabel(right.options,b.files,after);
      edits.push({name,type:'asset',kind:right.kind??left.kind,from,to});
    }
  }
  return edits;
}

export async function compareVersions(root,{left,right,id,frame,fps},signal){
  if(!Number.isSafeInteger(frame)||frame<0||!Number.isFinite(fps)||fps<=0)throw Error('比较时间无效');
  async function inspect(key,capture){
    signal?.throwIfAborted();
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
      const png=await capture(shot,at);
      signal?.throwIfAborted();
      return {...data,image:{frame:at,fps:scene.fps,width:scene.width,height:scene.height,
        src:'data:image/png;base64,'+png.toString('base64')}};
    });
  }
  const [a,b]=await withStillBatch(async capture=>{
    const first=await inspect(left,capture);
    return [first,left===right?first:await inspect(right,capture)];
  },signal);
  const items=[a,b].map(({image,missing})=>({image,missing}));
  const files=changed(a.files,b.files);
  return {items,edits:describeEdits(a,b),objects:changed(a.objects,b.objects),media:files.filter(k=>k.startsWith('media/')),
    source:files.filter(k=>k.startsWith('src/')),timing:!same(a.scene?.timing,b.scene?.timing),
    identical:!!a.image&&a.image.src===b.image?.src};
}
