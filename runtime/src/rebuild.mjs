import {layerGraph,layerData} from '../../src/layers.mjs';
import {contentValue,record} from '../../src/content.mjs';
import {same} from '../../src/changes.mjs';
import {selectScene} from './scene.mjs';
import {freshId,layerFor} from './insert.mjs';
import {scopeFor,proposal,inspectChanges,rangeValues} from './guard.mjs';
import {validateProject} from './contract.mjs';

export function identity(row) {
  if(['price','product','brand'].includes(row.role))return true;
  const name=row.name+' '+row.id;
  return /品牌|价格|商标|logo|brand|price|商品图|产品图/i.test(name)||
    row.content?.asset?.kind==='image'||
    (typeof row.content?.text==='string'&&/[¥￥$€£]\s?\d/.test(row.content.text));
}
const intrinsic=['text','asset','hidden','order','opacity','in','out','shift','keys'];
const supported=new Set(['layer','position','move','scale','color','text','asset','component']);

function affectedKeys({op,value}) {
  if(op==='layer')return Object.keys(value);
  if(op==='move')return ['position'];
  return [op];
}

function warnManual(graph,scene,values,ops,replaced) {
  const losses=new Set(),data=layerData(scene,values);
  for(const op of ops) {
    const rows=op.op==='component'?graph.all.filter(n=>n.family===op.id):[graph.nodes.get(op.id)];
    for(const row of rows) {
      if(!row)continue;
      const id=row.id,edits=data.edits[id]??{};
      const manual={...edits,...values.content?.[id],position:values.positions[id],scale:values.scales?.[id],scaleX:values.scalesX?.[id],scaleY:values.scalesY?.[id]};
      const keys=replaced.has(id)?Object.keys(manual):affectedKeys(op);
      for(const key of keys)if(manual[key]!==undefined&&key!=='protect')losses.add(row.name+' · '+key);
      if(replaced.has(id)) {
        if(row.font||row.typography)losses.add(row.name+' · 字体与局部排版');
        if(row.keys||row.animation)losses.add(row.name+' · 原动效');
        if(graph.all.some(n=>n.anchorId===id))losses.add(row.name+' · 绑定音效');
      }
    }
  }
  return [...losses];
}

function layerFrom(scene,graph,scope,spec,anchor,index) {
  const {kind,color,name,text}=spec;
  if(!['rectangle','ellipse','text'].includes(kind)||!/^#[a-f0-9]{6}$/i.test(color)||
    typeof name!=='string'||!name.trim()||name.length>80)throw Error('新组件需要类型、名称和颜色');
  if(!['x','y','width','height'].every(key=>Number.isFinite(spec[key])&&spec[key]>=0&&spec[key]<=100)||
      !spec.width||!spec.height)throw Error('坐标和尺寸使用 0–100 百分比');
  const from=Math.max(anchor.cutIn,scope.from,spec.from??0),to=Math.min(anchor.cutOut,scope.to,spec.to??Infinity);
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to<=from)throw Error('组件时间与所属层无交集 '+name);
  const pivot=[Math.round(spec.x*scene.width/100),Math.round(spec.y*scene.height/100)];
  const node=layerFor(scene,{id:freshId('art'),kind,name,text,pivot,frame:from,to});
  node.size=[Math.max(1,Math.round(scene.width*spec.width/100)),Math.max(1,Math.round(scene.height*spec.height/100))];
  if(kind==='text') {
    if(typeof text!=='string'||!text.trim()||text.length>500)throw Error('新文字需提供文案');
    node.content.color=color;
    const fontSize=spec.fontSize??Math.max(6,Math.floor(node.size[1]*.68));
    node.typography={basis:text,style:{fontSize,fontWeight:spec.weight??700,textAlign:spec.align??'center'},runs:[]};
  }else node.props={tint:color,radius:kind==='ellipse'?50:spec.radius??0};
  const parent=graph.nodes.get(anchor.parentId);
  if(parent) {
    node.parentId=parent.id;
    // Layer times are authored in source space. Parent offsets must not leak
    // a partial reconstruction past its half-open frame range.
    node.from-=parent.offset;node.to-=parent.offset;
  }
  node.order=anchor.order+(spec.behind?-.001:.001)*(index+1);
  if(spec.animation)node.animation=spec.animation;
  return node;
}

export function rebuild(registry,doc,id,at,options,answer,{preserve=true,instanceId}={}) {
  const scene=selectScene(doc.manifest,id);
  const scope=scopeFor(scene,doc.values,options,at);
  const current=rangeValues(scene,doc.values,at),graph=layerGraph(scene,current);
  const given=answer.operations??[],layers=answer.layers??[];
  if(!Array.isArray(given)||!Array.isArray(layers)||layers.length>30||given.length>30||
    given.some(op=>!record(op)||!supported.has(op.op)||op.op==='layer'&&(!record(op.value)||'locked' in op.value)))
    throw Error('请只使用开放的图层修改和新增组件，各不超过 30 项');
  if(!given.length&&!layers.length)throw Error(answer.reason||'方案未提供修改');
  const ops=structuredClone(given),replaced=new Set(),added=[],conflicts=new Set(),outside=new Set();
  for(const [i,spec] of layers.entries()) {
    const target=graph.nodes.get(spec?.anchor);
    if(!target||target.removed||!scope.ids.includes(spec.anchor)){outside.add(spec?.anchor??'未提供关联层');continue;}
    if(target.disabled||target.protect?.includes('structure')||graph.ancestors(target).some(p=>p.protect?.includes('structure')))
      conflicts.add(target.name+' · 结构已保护');
    if(target.audio)throw Error('请为新组件选择画面层');
    if(spec.replace) {
      if(target.group||target.protect?.length||graph.all.some(n=>n.anchorId===target.id&&n.protect?.length))
        conflicts.add(target.name+' · 不能直接替换组或受保护的组件');
      if(!replaced.has(target.id))ops.push({op:'layer',id:target.id,value:{hidden:true}});
      replaced.add(target.id);
    }
    const addedRow=layerFrom(scene,graph,scope,spec,target,i);
    if(instanceId)addedRow.id=instanceId(i);
    added.push(addedRow);
  }
  for(const op of ops) {
    const keys=affectedKeys(op);
    const affected=inspectChanges(scene,current,scope,[op]).affected;
    for(const key of affected) {
      const n=graph.nodes.get(key);
      if(preserve&&identity(n)&&keys.some(k=>intrinsic.includes(k)))conflicts.add(n.name+' · 正在保留商品、价格或品牌');
      if(keys.includes('hidden')&&n.protect?.length)conflicts.add(n.name+' · 受保护对象不能隐藏');
    }
  }
  if(conflicts.size||outside.size)return {scope,conflicts:[...conflicts],outside:[...outside]};
  const result=ops.length?proposal(registry,doc,id,at,options,ops):{scope,next:doc,changes:[],affected:[],outside:[],conflicts:[]};
  if(!result.next)return result;
  const {manifest,values}=result.next;
  const nextScene=selectScene(manifest,id);
  const part={...nextScene,objects:[...nextScene.objects,...added]};
  const plan={...manifest,compositions:manifest.compositions.map(s=>s===nextScene?part:s)};
  if(plan.componentVersions) {
    plan.componentVersions={...plan.componentVersions};
    for(const row of added)plan.componentVersions[row.component]=1;
  }
  const checked=validateProject(registry,plan,values).get(id);
  for(const node of added) {
    const n=checked.graph.nodes.get(node.id);
    if(n.cutIn<scope.from||n.cutOut>scope.to||n.cutIn>=n.cutOut)throw Error('新增图层越过所选区间 '+n.name);
  }
  if(preserve)for(const row of graph.all.filter(identity)) {
    const next=checked.graph.nodes.get(row.id);
    for(const field of ['text','asset'])if(!same(contentValue(current,row,field),contentValue(rangeValues(part,values,at),next,field)))
      throw Error('无法继承 '+row.name+' 的 '+field);
  }
  return {...result,next:{manifest:plan,values},losses:warnManual(graph,scene,current,ops,replaced),
    changes:[...result.changes,...added.map(n=>({label:'新建 · '+n.name,after:[n.component,n.from,n.to,n.content?.text??n.props?.tint]}))],
    affected:[...result.affected,...added.map(n=>n.id)]};
}
