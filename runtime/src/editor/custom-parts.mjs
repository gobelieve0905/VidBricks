import {partBindings} from '../portable-part.mjs';
import {mediaOffset} from '../contract.mjs';
import {attachModule} from '../rule-module.mjs';
import {groupLayers,editLayers,layerData,layerGraph} from '../../../src/layers.mjs';
import {setContentValue} from '../../../src/content.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,field,input,dropdown,modal} from './forms.mjs';

const family=kind=>'vb-'+kind+'-'+crypto.randomUUID();
export const custom=n=>n?.component==='Group'&&n.family.startsWith('vb-part-');
export const partKey=n=>custom(n)||/^vb-(free|slot)-/.test(n?.family)?n.family:n?.component;
const subtree=(graph,root)=>graph.all.filter(n=>!n.removed&&(n===root||graph.ancestors(n).includes(root)));

// Give each child slot a stable family. A full copy keeps these keys even when
// the user reorders or renames children. Detached copies inherit current defaults.
function isolate(scene,values,roots,creating){
  const graph=layerGraph(scene,values),changes={},defaults={...layerData(scene,values).components};
  for(const id of roots){
    const root=graph.nodes.get(id);
    for(const n of subtree(graph,root)){
      if(n.disabled)throw Error(ui('组件中含锁定图层','Component contains locked layers'));
      const key=family(n===root?(creating?'part':'free'):'slot');
      changes[n.id]={family:key};
      if(defaults[n.family])defaults[key]={...defaults[n.family]};
    }
  }
  const keep=new Set(graph.all.map(n=>changes[n.id]?.family??n.family));
  for(const key of Object.keys(defaults))if(!keep.has(key))delete defaults[key];
  return editLayers(scene,values,changes,defaults);
}
export function createPart(scene,values,ids,name){
  const graph=layerGraph(scene,values),roots=graph.roots(ids);
  if(!name?.trim()||name.length>160||!roots.length)throw Error(ui('请选择图层并填写组件名','Select layers and enter a name'));
  const {ids:[id],values:grouped}=groupLayers(scene,values,roots.map(n=>n.id));
  const offset=graph.nodes.get(roots[0].parentId)?.offset??0;
  const named=editLayers(scene,grouped,{[id]:{name:name.trim(),in:Math.min(...roots.map(n=>n.cutIn))-offset,
    out:Math.max(...roots.map(n=>n.cutOut))-offset}});
  return {id,values:isolate(scene,named,[id],true)};
}
export function detachParts(scene,values,ids){
  const roots=layerGraph(scene,values).roots(ids);
  if(!roots.length)throw Error(ui('请选择要解除关联的实例','Select instances to detach'));
  return isolate(scene,values,roots.map(n=>n.id),false);
}
function editable(graph,n,key){
  if(!n||n.disabled||n.removed)return false;
  const lock=['text','asset'].includes(key)?key:'style';
  return ![n,...graph.ancestors(n)].some(row=>row.protect?.includes(lock))&&
    !(key==='opacity'&&(n.keys?.length||n.group&&subtree(graph,n).some(row=>row.disabled||row.protect?.includes('style'))));
}
export function sharedFields(bound,rows){
  const columns=rows.map(row=>{
    const slots=new Map();
    if(custom(row))for(const n of subtree(bound.graph,row))slots.set(n.family,slots.has(n.family)?null:n);
    return slots;
  });
  const result=[];
  if(!columns.length)return result;
  for(const source of custom(rows[0])?subtree(bound.graph,rows[0]):[rows[0]]){
    const targets=source===rows[0]?rows:columns.map(slots=>slots.get(source.family));
    if(targets.some(n=>!n))continue;
    const add=field=>{
      const eligible=[],owners=[];
      targets.forEach((n,i)=>{
        if(!editable(bound.graph,n,field.key))return;
        eligible.push(n);owners.push(rows[i].id);
      });
      if(eligible.length)result.push({...field,source,targets:eligible,owners});
    };
    add({key:'opacity',slot:'layer',label:ui('不透明度','Opacity'),control:'number',value:source.opacity??100});
    const controls=targets.filter(n=>!n.disabled).map(n=>bound.describe(n.id).controls);
    for(const c of controls[0]??[]){
      if(!controls.every(list=>list.some(f=>f.slot===c.slot&&f.key===c.key&&f.type===c.type)))continue;
      const options=c.options?.filter(v=>controls.every(list=>list.find(f=>f.key===c.key)?.options?.includes(v)));
      if(options&&!options.length)continue;
      add({...c,options});
    }
  }
  return result;
}
export function applyShared(scene,values,control,value){
  const {key,slot,targets}=control,edits={},data=layerData(scene,values);
  if(slot==='layer'&&(!Number.isFinite(value)||value<0||value>100))throw Error(ui('请输入 0 至 100','Enter 0 to 100'));
  const graph=layerGraph(scene,values);
  if(!targets.length)throw Error(ui('没有可编辑的关联实例','No unlocked instances'));
  for(const target of targets){
    const n=graph.nodes.get(target.id);
    if(!editable(graph,n,key)||key==='text'&&scene.translationLocks?.includes(n.id))throw Error(ui('图层已锁定或受保护','Locked or protected layer'));
    if(slot==='content')values=setContentValue(values,n,key,value);
    else edits[n.id]=slot==='props'?{props:{...data.edits[n.id]?.props,[key]:value}}:{[key]:value};
  }
  return slot==='content'?values:editLayers(scene,values,edits);
}
export function editShared({scene,read,commit},item,selection){
  const {bound,draft,generation}=read();
  const rows=item.rows.filter(n=>!n.disabled);
  if(!rows.length)throw Error(ui('没有可编辑的关联实例','No unlocked instances'));
  const fields=sharedFields(bound,rows);
  if(!fields.length)throw Error(ui('没有可同步的属性，关键帧请在时间轴编辑','No shared fields. Edit keyframes on the timeline.'));
  const chosen=new Set(selection);
  const edits=layerData(scene,draft).edits;
  const overridden=(f,n)=>Object.hasOwn((f.slot==='content'?draft.content?.[n.id]:f.slot==='props'?edits[n.id]?.props:edits[n.id])??{},f.key);
  const scope=dropdown([['inherited',ui('保留已有独立值','Keep instance overrides')],['all',ui('所有可编辑实例','All editable instances')],['selection',ui('仅选中实例','Selected instances')]]);
  const targets=f=>f.targets.filter((n,i)=>!(f.key==='text'&&scene.translationLocks?.includes(n.id))&&
    (scope.value==='selection'?chosen.has(f.owners[i]):scope.value==='all'||!overridden(f,n)));
  const box=modal('sharedEditor',ui('编辑共享组件','Edit linked instances'),'component');
  const picker=dropdown(fields.map((f,i)=>[String(i),f.source.name+' · '+(f.label||f.key)]));
  const holder=el('div'),summary=el('p');
  let entry;
  picker.onchange=()=>{
    const f=fields[picker.selectedIndex];
    entry=f.options?dropdown(f.options.map(String),String(f.value)):input(f.value,
      typeof f.value==='number'?'number':typeof f.value==='boolean'?'checkbox':f.control==='color'?'color':'text');
    entry.id='sharedValue';
    holder.replaceChildren(field('shared',ui('新值','New value'),entry));
    scope.options[2].disabled=!f.owners.some(id=>chosen.has(id));
    scope.onchange=()=>{
      const affected=targets(f);
      summary.textContent=item.name+' · '+ui('将修改','Will change')+' '+affected.length+' / '+item.rows.length+' · '+
        affected.map(n=>n.name+' ('+n.id+')').join('、');
      apply.disabled=!affected.length;
    };
    scope.onchange();
  };
  box.main.append(field('scope',ui('同步范围','Scope'),scope),field('property',ui('属性','Property'),picker),holder,summary);
  const apply=button(ui('同步修改','Apply changes'),box.safe(()=>{
    if(read().generation!==generation||read().conflict)throw Error(ui('工程已变化，请重新打开','Project changed, reopen'));
    const f=fields[picker.selectedIndex];
    const value=typeof f.value==='number'?Number(entry.value):entry.type==='checkbox'?entry.checked:entry.value;
    commit(applyShared(scene,draft,{...f,targets:targets(f)},value));box.dialog.close();
  }),'primary');
  box.footer.append(apply);picker.onchange();
  box.show();
}

export function anchorTarget(n){
  return !!n&&!n.removed&&!n.audio&&!!n.link&&!n.batch&&n.source===n.id;
}
// Only mutate newly expanded layers. Keep the inserted playhead and follow
// subsequent owner edits, without adding the new owner's existing shift twice.
export function resolveAnchors(scene,values,pending){
  if(!pending.length)return;
  const before=layerGraph(scene,values);
  for(const {layer,id} of pending){
    const target=before.nodes.get(id);
    if(!anchorTarget(target))throw Error('外部锚点目标已失效或没有可复用的关联轨道');
    layer.anchor=target.id;layer.link=target.link;layer.related=true;
    delete layer.anchorSlot;delete layer.anchorName;
  }
  const linked=layerGraph(scene,values);
  for(const {layer} of pending){
    const original=before.nodes.get(layer.id),actual=linked.nodes.get(layer.id);
    const owner=linked.nodes.get(layer.anchor);
    if(actual.anchorId!==owner.id||Math.max(original.cutIn,owner.cutIn)>=Math.min(original.cutOut,owner.cutOut))
      throw Error(ui('声音与目标没有重叠时段，请调整插入位置或保持独立','No overlap. Change insertion time or keep the sound independent.'));
    layer.shift=(layer.shift??0)+original.offset-actual.offset;
  }
}
export function importPart(doc,scene,frame,{part,files,name,bindings},makeId=family,deferred){
  if(part.logic)frame=0;
  const {manifest}=doc,values=structuredClone(doc.values),partId=makeId('part');
  const slots=partBindings(part);
  if((slots.size||bindings!==undefined)&&(!bindings||typeof bindings!=='object'||Array.isArray(bindings)||
    [...slots.keys()].some(slot=>!Object.hasOwn(bindings,slot))||Object.keys(bindings).some(slot=>!slots.has(slot))))
    throw Error('请明确绑定或保留每个外部锚点');
  const pending=deferred?.pending??[];
  const reserved=deferred?.reserved??new Set(scene.objects.map(n=>n.anchorSlot)),loose=new Map();
  let serial=0;
  for(const slot of slots.keys())if(bindings[slot]===null){
    do{serial++;}while(reserved.has('anchor-'+serial));
    loose.set(slot,'anchor-'+serial);
    reserved.add('anchor-'+serial);
  }
  const ids=new Map(part.layers.map(({layer})=>[layer.id,makeId('node')]));
  const paths=new Map(files.map(file=>[file.path,file])),links=new Map();
  // Direct single-slot imports may supply a renamed replacement file.
  if(!part.logic&&part.assets.length===files.length)
    part.assets.forEach((key,i)=>{if(!paths.has(key))paths.set(key,files[i]);});
  const resolve=key=>{
    const file=paths.get(key);
    if(!file)throw Error('找不到组件依赖素材 '+key);
    return file;
  };
  const root=ids.get(part.root);
  const objects=part.layers.map(({layer,position,scale,scaleX,scaleY,effects})=>{
    if(manifest.components?.some(c=>c.name===layer.component)&&!(part.drawing&&/^Portable[a-f0-9]{16}_\d+$/.test(layer.component)))throw Error('目标工程使用同名自绘组件 · '+layer.component);
    const n=structuredClone(layer);
    n.id=ids.get(layer.id);
    if(effects?.length)n.effects=effects;
    if(part.fps!==scene.fps){
      const convert=f=>Math.round(f*scene.fps/part.fps);
      for(const key of ['from','to','in','out','shift'])if(n[key]!==undefined)n[key]=convert(n[key]);
      for(const [start,end] of [['from','to'],['in','out']])if(n[end]<=n[start])n[end]=n[start]+1;
      if(n.props?.trimBefore&&mediaOffset(n))n.props.trimBefore=convert(n.props.trimBefore);
      for(const fx of Object.values(n.animation??{}))fx.duration=Math.max(1,convert(fx.duration));
      if(n.keys)n.keys=[...new Map(n.keys.map(k=>[convert(k.f),{...k,f:convert(k.f)}])).values()];
    }
    if(n.parentId)n.parentId=ids.get(n.parentId);
    if(n.anchor)n.anchor=ids.get(n.anchor);
    if(n.link){
      if(!links.has(n.link))links.set(n.link,makeId('link'));
      n.link=links.get(n.link);
    }
    if(n.anchorSlot){
      if(loose.has(n.anchorSlot))n.anchorSlot=loose.get(n.anchorSlot);
      else pending.push({layer:n,id:bindings[n.anchorSlot]});
    }
    if(n.content?.asset){
      const asset=n.content.asset,file=resolve(asset.default);
      const options=(asset.options??[{path:asset.default}]).map(option=>{
        const source=resolve(option.path);
        return {...option,path:source.path,name:option.name??source.name??source.path};
      });
      n.content.asset={...asset,kind:file.kind,default:file.path,options};
    }
    n.family=n.id===root?partId:makeId('slot');
    if(n.id===root){
      n.order=1+Math.max(0,...scene.objects.map(o=>o.order??0));
      n.name=name;n.shift=(n.shift??0)+frame-Math.round(part.start*scene.fps/part.fps);
    }
    n.pivot=[n.pivot[0]+(scene.width-part.width)/2,n.pivot[1]+(scene.height-part.height)/2];
    if(position)(values.positions??={})[n.id]=position;
    if(scale)(values.scales??={})[n.id]=scale;
    if(scaleX)(values.scalesX??={})[n.id]=scaleX;
    if(scaleY)(values.scalesY??={})[n.id]=scaleY;
    return n;
  });
  const inserted=part.logic?attachModule(scene,part,ids,objects):{...scene,objects:[...scene.objects,...objects]};
  if(!deferred)resolveAnchors(inserted,values,pending);
  const next={...manifest,compositions:manifest.compositions.map(s=>s.id===scene.id?inserted:s)};
  if(manifest.componentVersions)next.componentVersions={...manifest.componentVersions,...Object.fromEntries(objects.map(n=>[n.component,1]))};
  return {doc:{manifest:next,values},root};
}
