import {applyLocale,collectText,mergeTranslation,textRows} from './localization.mjs';
import {adaptSize} from './reframe.mjs';
import {differences,patch,same,atPath} from '../../src/changes.mjs';
import {layerData,layerGraph,editLayers} from '../../src/layers.mjs';
import {contentValue,setContentValue,record} from '../../src/content.mjs';
import {isPositionId} from '../../src/position.mjs';
import {selectScene} from './scene.mjs';
import {freshId} from './insert.mjs';

// Keep edits on the entity which owns them. A combination of two or more
// dimensions has its own optional overlay, with no copies of inherited data.
export const axes=['variant','size','locale'];
const list=key=>key+'s';
const cleanName=value=>{
  if(typeof value!=='string'||!value.trim()||value.trim().length>100)throw Error('请输入 1–100 字的名称');
  return value.trim();
};
const leafTypes=['positions','scales','scalesX','scalesY','timing','landings','content','layers','objects','regions'];
export const editionKey=choice=>axes.map(k=>choice?.[k]??'').join('|');
export const isMaster=choice=>!axes.some(k=>choice?.[k]);
export const targetOf=choice=>{
  const picked=axes.filter(k=>choice?.[k]);
  return !picked.length?'master':picked.length===1?picked[0]:'mix';
};
export function production(doc,id) {
  const data=selectScene(doc.manifest,id).production;
  if(data===undefined)return {version:1,variables:[],variants:[],sizes:[],locales:[],mixes:{}};
  if(!record(data)||data.version!==1||!record(data.mixes)||!Array.isArray(data.variables)||
    !axes.every(k=>Array.isArray(data[list(k)])&&data[list(k)].every(item=>isPositionId(item.id)&&
      typeof item.name==='string'&&Array.isArray(item.changes))))throw Error('版本记录无效 '+id);
  return data;
}
export function withScene(doc,scene) {
  const manifest={...doc.manifest,compositions:doc.manifest.compositions.map(s=>s.id===scene.id?scene:s)};
  if(manifest.componentVersions) {
    manifest.componentVersions={...manifest.componentVersions};
    for(const row of scene.objects)manifest.componentVersions[row.component]??=1;
  }
  return {...doc,manifest};
}
export function setProduction(doc,id,data) {
  return withScene(doc,{...selectScene(doc.manifest,id),production:data});
}
export function sanitizeChoice(doc,id,choice) {
  const data=production(doc,id),result={};
  for(const axis of axes)if(choice?.[axis]&&data[list(axis)].some(v=>v.id===choice[axis]))result[axis]=choice[axis];
  return result;
}
export function selection(data,choice) {
  const items=[];
  for(const k of axes)if(choice?.[k]) {
    const item=data[list(k)].find(v=>v.id===choice[k]);
    if(!item)throw Error('版本尚未保存或已删除 '+choice[k]);
    items.push({axis:k,item});
  }
  return items;
}
export function editionTitle(doc,id,choice,base='母版') {
  return selection(production(doc,id),choice).map(({item})=>item.name).join(' · ')||base;
}
export function addEdition(doc,id,axis,name,extra={}) {
  if(!axes.includes(axis))throw Error('版本类型无效');
  const data=production(doc,id),items=data[list(axis)];
  name=cleanName(name);
  if(items.some(v=>v.name===name))throw Error('同名版本已存在 '+name);
  const item={id:freshId(axis),name,changes:[],...extra};
  return {doc:setProduction(doc,id,{...data,[list(axis)]:[...items,item]}),item};
}
export function updateEdition(doc,id,choice,update) {
  const axis=targetOf(choice),data=production(doc,id);
  if(axis==='master')throw Error('请先选择一个版本');
  if(axis==='mix') {
    const key=editionKey(choice),mixes={...data.mixes};
    const item=update(mixes[key]??{changes:[]});
    if(item?.changes.length)mixes[key]=item;else delete mixes[key];
    return setProduction(doc,id,{...data,mixes});
  }
  const item=selection(data,choice)[0].item;
  const next=update(item);
  const items=data[list(axis)].flatMap(v=>v!==item?[v]:next?[next]:[]);
  if(next&&items.some(v=>v!==next&&v.name===cleanName(next.name)))throw Error('名称重复');
  const mixes=next?data.mixes:Object.fromEntries(Object.entries(data.mixes).filter(([key])=>!key.split('|').includes(item.id)));
  return setProduction(doc,id,{...data,mixes,[list(axis)]:items});
}

function parts(doc,id) {
  const scene=selectScene(doc.manifest,id),values=doc.values;
  return {objects:Object.fromEntries(scene.objects.map(n=>[n.id,n])),regions:scene.regions??[],
    positions:values.positions,scales:values.scales??{},scalesX:values.scalesX??{},scalesY:values.scalesY??{},timing:values.timing??{},landings:values.landings,
    content:values.content??{},layers:layerData(scene,values)};
}
function unpack(doc,id,state) {
  const source=selectScene(doc.manifest,id);
  const {objects,regions,layers,...fields}=state;
  // Object keys can be numeric IDs. Preserve the exact original stacking order.
  const seen=new Set(source.objects.map(n=>n.id));
  const ordered=[...source.objects.map(n=>objects[n.id]).filter(Boolean),...Object.values(objects).filter(n=>!seen.has(n.id))];
  const scene={...source,objects:ordered};
  if(regions.length)scene.regions=regions;else delete scene.regions;
  const values={...doc.values,...fields,layers:{...doc.values.layers,[id]:layers}};
  return withScene({...doc,values},scene);
}
function effective(state,path) {
  const value=atPath(state,path);
  if(value!==undefined)return value;
  const [kind,id,key,prop,field]=path;
  if(kind==='content'&&Object.hasOwn(state.objects,id))return contentValue({},state.objects[id],key);
  if(kind==='layers'&&id==='edits'&&Object.hasOwn(state.objects,key)) {
    const obj=state.objects[key];
    return prop==='props'?obj.props?.[field]:obj[prop];
  }
}
const pathKey=path=>JSON.stringify(path);
function delta(before,after) {
  const changes=differences(before,after).filter(c=>c.path.length&&!(c.path[0]==='objects'&&
    (!Object.hasOwn(before.objects,c.path[1])||!Object.hasOwn(after.objects,c.path[1]))));
  for(const [id,row] of Object.entries(after.objects))if(!Object.hasOwn(before.objects,id))
    changes.push({path:['objects',id],value:row});
  for(const id of Object.keys(before.objects))if(!Object.hasOwn(after.objects,id))
    changes.push({path:['objects',id],remove:true,before:before.objects[id]});
  return changes;
}
function overlay(doc,id,entry,issues) {
  const {changes}=entry;
  if(!changes?.length)return doc;
  const state=parts(doc,id);
  for(const [index,c] of changes.entries()) {
    if(!leafTypes.includes(c.path?.[0]))throw Error('不支持的版本改动');
    const current=effective(state,c.path);
    if(!same(current,c.before)&&!same(current,c.value))issues.push({entry,index,path:c.path,base:current,kept:c.value});
  }
  return unpack(doc,id,patch(state,changes));
}
export function projectView(doc,id,choice={},issues=[],skipLast=false) {
  if(isMaster(choice))return doc;
  const data=production(doc,id);
  let view=doc;
  const target=targetOf(choice);
  for(const {axis,item} of selection(data,choice)) {
    if(axis==='size')view=adaptSize(view,id,item);
    if(axis==='locale')view=applyLocale(view,doc,id,choice,item);
    if(!skipLast||axis!==target)view=overlay(view,id,item,issues);
  }
  const mix=data.mixes[editionKey(choice)];
  if(mix&&!skipLast)view=overlay(view,id,mix,issues);
  return view;
}
export function changeEdition(doc,id,choice,previous,next) {
  const edited=syncBindings(previous,next,id);
  if(isMaster(choice))return edited;
  const before=selectScene(previous.manifest,id),after=selectScene(edited.manifest,id);
  for(const key of ['width','height','fps','shots','timing','duration','production'])
    if(!same(before[key],after[key]))throw Error('请在母版中修改合成结构或时长');
  if(targetOf(choice)==='locale') {
    const old=new Map(textRows(previous,id).map(r=>[r.id,r.text]));
    const source=new Map(textRows(doc,id).map(r=>[r.id,r]));
    const touched=textRows(edited,id).filter(r=>source.has(r.id)&&old.has(r.id)&&r.text!==old.get(r.id));
    if(touched.length)doc=updateEdition(doc,id,choice,item=>{
      const translations={...item.translations};
      for(const row of touched)translations[row.id]=mergeTranslation(translations[row.id],source.get(row.id),row.text);
      return {...item,translations};
    });
  }
  const source=parts(projectView(doc,id,choice,[],true),id);
  const saved=parts(edited,id);
  const touched=new Set(delta(parts(previous,id),saved).map(c=>pathKey(c.path)));
  return updateEdition(doc,id,choice,item=>{
    const old=new Map(item.changes.map(c=>[pathKey(c.path),c]));
    // Auto-fitting a new translation may change the derived type scale and
    // run anchors. Only store explicit edits, never the previous fitted style.
    const changes=delta(source,saved).filter(c=>touched.has(pathKey(c.path))||old.has(pathKey(c.path))).map(c=>{
      const key=pathKey(c.path),prior=old.get(key);
      if(prior&&!touched.has(key))return prior;
      const before=effective(source,c.path);
      return {...c,before};
    });
    return {...item,changes};
  });
}
export function ownChanges(doc,id,choice) {
  const data=production(doc,id);
  return (targetOf(choice)==='mix'?data.mixes[editionKey(choice)]:selection(data,choice)[0]?.item)?.changes??[];
}
export function resetEdit(doc,id,choice,index,accept=false) {
  const base=parts(projectView(doc,id,choice,[],true),id);
  return updateEdition(doc,id,choice,item=>{
    if(index===undefined)return {...item,changes:[]};
    const change=item.changes[index];
    if(!change)throw Error('请重新读取版本');
    if(accept)return {...item,changes:item.changes.map(c=>c===change?{...c,before:effective(base,c.path)}:c)};
    const layer=change.path[0]==='objects'&&change.path.length===2&&change.path[1];
    const belongs=c=>layer&&(c.path[1]===layer||c.path[2]===layer||c.value?.parentId===layer);
    return {...item,changes:item.changes.filter(c=>c!==change&&!belongs(c))};
  });
}

export function variableFields(n) {
  return [...['text','color','asset'].filter(k=>Object.hasOwn(n.content??{},k)),
    ...(typeof n.props?.tint==='string'?['tint']:[])];
}
export function variableValue(doc,id,binding,layer=binding.ids[0]) {
  const row=layerGraph(selectScene(doc.manifest,id),doc.values).nodes.get(layer);
  if(!row||row.removed)return;
  return binding.field==='tint'?row.props.tint:contentValue(doc.values,row,binding.field);
}
export function setVariable(doc,id,binding,value) {
  let scene=selectScene(doc.manifest,id),values=doc.values;
  const graph=layerGraph(scene,values);
  for(const key of binding.ids) {
    const row=graph.nodes.get(key);
    if(!row||row.removed)continue;
    if(row.disabled||!variableFields(row).includes(binding.field))throw Error('变量绑定图层不可编辑 '+key);
    if(binding.field==='tint')values=editLayers(scene,values,{[key]:{props:{...layerData(scene,values).edits[key]?.props,tint:value}}});
    else {
      if(binding.field==='asset'&&!row.content.asset.options.some(item=>item.path===value)) {
        const asset={...row.content.asset,options:[...row.content.asset.options,{path:value,name:value.split('/').at(-1)}]};
        scene={...scene,objects:scene.objects.map(n=>n.id===row.source?{...n,content:{...n.content,asset}}:n)};
      }
      values=setContentValue(values,row,binding.field,value);
    }
  }
  return withScene({...doc,values},scene);
}
// Project each choice independently. Never mutate the master or an
// existing edition while preparing a batch that may still fail.
export function setVariantValues(doc,id,variableId,ids,value){
  const data=production(doc,id),binding=data.variables.find(v=>v.id===variableId);
  if(!binding||!Array.isArray(ids)||!ids.length)throw Error('请选择变量和创意版本');
  let next=doc;
  for(const variant of new Set(ids)){
    const item=data.variants.find(v=>v.id===variant);
    if(!item)throw Error('版本已变化，请重新选择');
    const choice={variant},issues=[];
    const view=projectView(next,id,choice,issues);
    if(issues.length)throw Error('请先处理版本冲突 '+item.name);
    const scene=selectScene(view.manifest,id),graph=layerGraph(scene,view.values);
    for(const key of binding.ids){
      const row=graph.nodes.get(key);
      const locked=['color','tint'].includes(binding.field)?'style':binding.field;
      if(!row||row.removed||row.disabled||[row,...graph.ancestors(row)].some(n=>n.protect?.includes(locked))||
        binding.field==='text'&&scene.translationLocks?.includes(key))
        throw Error('存在锁定或缺失的变量目标 '+item.name+' · '+key);
    }
    const edited=setVariable(view,id,binding,value);
    next=changeEdition(next,id,choice,view,edited);
    const check=projectView(next,id,choice);
    if(binding.ids.some(key=>variableValue(check,id,binding,key)!==value))
      throw Error('变量未生效 '+item.name);
  }
  return next;
}
export function bind(doc,id,name,field,ids) {
  const data=production(doc,id);
  name=cleanName(name);
  if(!ids.length||data.variables.some(v=>v.name===name||v.field===field&&v.ids.some(key=>ids.includes(key))))
    throw Error('请检查变量名称、绑定对象或已有的重复绑定');
  const item={id:freshId('var'),name,field,ids:[...new Set(ids)]};
  const value=variableValue(doc,id,item);
  if(value===undefined)throw Error('请选择有此属性的有效图层');
  const next=setVariable(setProduction(doc,id,{...data,variables:[...data.variables,item]}),id,item,value);
  return next;
}
function syncBindings(before,after,id) {
  for(const link of production(after,id).variables) {
    if(link.ids.length<2)continue;
    const changed=new Set();
    for(const key of link.ids) {
      const value=variableValue(after,id,link,key);
      if(value!==undefined&&value!==variableValue(before,id,link,key))changed.add(value);
    }
    if(changed.size>1)throw Error('同一变量有不同的修改，请先解除绑定 '+link.name);
    if(changed.size)after=setVariable(after,id,link,[...changed][0]);
  }
  return after;
}

// Expand bound peers before the AI scope/lock checks and before rendering its
// preview. Never propagate an unseen edit after the user accepts the proposal.
export function linkedOperations(scene,operations) {
  const variables=scene.production?.variables;
  if(!variables?.length||!Array.isArray(operations))return operations;
  const result=structuredClone(operations);
  for(const {ids,field,name} of variables) {
    const tint=field==='tint',op=tint?'layer':field;
    const targets=result.filter(o=>o?.op===op&&ids.includes(o.id));
    const values=new Set(targets.map(o=>tint?o.value?.props?.tint:o.value).filter(v=>v!==undefined));
    if(!values.size)continue;
    if(values.size>1)throw Error('同一变量有多种修改 '+name);
    const value=[...values][0];
    for(const id of ids) {
      const existing=targets.find(o=>o.id===id);
      if(!existing)result.push({op,id,value:tint?{props:{tint:value}}:value});
      else if(tint)existing.value.props={...existing.value.props,tint:value};
    }
  }
  return result;
}

export function translationTable(doc,id) {
  const {variants}=production(doc,id);
  return collectText(doc,id,variants.map(v=>[v,projectView(doc,id,{variant:v.id})]));
}
