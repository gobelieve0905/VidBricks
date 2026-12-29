import {expandKeyEdits} from './key-edits.mjs';
import {contentValue, record, setContentValue, validateContentOverrides} from './content.mjs';
import {positionOffset} from './position.mjs';
import {changePose,componentRoot,duplicateLayers,editLayers,groupLayers,arrangeLayers,layerData,layerGraph,layerFrame,sampleLayer,scaleComponentFamily,scaleComponentFamilyAxis} from './layers.mjs';
import {eventFrame} from './timing.mjs';
import {parentDelta, resolveTransforms, scaleMin, scaleMax, scalePercent} from './transform.mjs';

const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const bounded = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;

export function setEventFrame(values, event, frame) {
  if (frame === eventFrame(values, event, event.legacyKey ? values.landings[event.legacyKey] : undefined)) return values;
  const timing = {...values.timing};
  const landings = {...values.landings};
  if (event.legacyKey) delete landings[event.legacyKey];
  if (frame === event.base) delete timing[event.id];
  else timing[event.id] = frame - event.base;
  return {...values, timing, landings};
}

function mergeProps(previous, patch, allowReset) {
  const next = {...previous,...patch};
  if (allowReset) for (const [key,value] of Object.entries(patch)) {
    if (value===null) delete next[key];
  }
  return next;
}

// Each batch is atomic. The caller publishes only the final, validated draft.
export function applyRefineOperations(draft, operations, {objects, events, positionVersion, scene, frame=0, directTarget=false, allowUnchanged=false, allowPropReset=false, validateOperation}) {
  if (!Array.isArray(operations) || !operations.length) throw Error('请提供编辑操作');
  const byId = new Map(objects.map(object => [object.id, object]));
  const eventById = new Map(events.map(event => [event.id, event]));
  const seen = new Set();
  let values = draft;
  const changes = [];
  for (const operation of operations) {
    const {op, id, value} = operation ?? {};
    if (!record(operation) || typeof op !== 'string' || typeof id !== 'string' || Object.keys(operation).some(key => !['op','id','value'].includes(key))) throw Error('AI 操作格式无效');
    const keyId=op==='arrange'&&Array.isArray(value?.ids)?[...value.ids].sort().join(','):id;
    const key = `${op === 'move' ? 'position' : op}/${keyId}`;
    if (seen.has(key)) throw Error(`AI 提议重复编辑同一属性：${id}`);
    seen.add(key);
    validateOperation?.(operation,values);
    const object = scene?layerGraph(scene,values).nodes.get(id):byId.get(id);
    let before, after, label;
    if (scene && op==='arrange') {
      const allowed=['up','down','front','back','above','below','inside','out','group','delete'];
      if(!record(value)||Object.keys(value).some(k=>!['action','ids','target','inheritTime'].includes(k))||!allowed.includes(value.action))throw Error('图层排列指令无效');
      const ids=value.ids??[id];
      if(!Array.isArray(ids)||!ids.length||!ids.every(x=>typeof x==='string')||!ids.includes(id))throw Error('图层排列目标无效');
      const graph=layerGraph(scene,values);
      if(ids.some(x=>!graph.nodes.has(x)||graph.nodes.get(x).removed||graph.nodes.get(x).disabled))throw Error('排列图层不存在、已锁定或已删除');
      const beforeState=ids.map(x=>({id:x,parentId:graph.nodes.get(x).parentId,order:graph.nodes.get(x).order}));
      if(value.action==='delete')values=editLayers(scene,values,Object.fromEntries(graph.roots(ids).map(n=>[n.id,{deleted:true}])));
      else if(value.action==='group')values=groupLayers(scene,values,ids).values;
      else values=arrangeLayers(scene,values,ids,value.action,value.target,{frame,inheritTime:value.inheritTime===true});
      layerGraph(scene,values);before=JSON.stringify(beforeState);after=JSON.stringify({action:value.action,ids,target:value.target});label=`图层排列 · ${value.action}`;
    } else if (scene && op==='component') {
      if(!record(value)||Object.keys(value).length===0)throw Error('组件属性补丁无效');
      const graph=layerGraph(scene,values),members=graph.all.filter(n=>n.family===id&&!n.disabled&&!n.removed);
      if(!members.length)throw Error(`找不到可编辑的共享组件 ${id}`);
      const {scale,scaleX,scaleY,opacity,...props}=value;
      if(Object.hasOwn(value,'scale')){
        const reference=members.find(n=>n.scalable);
        const previous=reference?sampleLayer(reference,values,frame).scale:undefined;
        values=scaleComponentFamily(values,scene,id,frame,scale,reference?.id);
        if(previous!==scale){
          changes.push({label:`${id} · 整体缩放 (%)`,before:previous,after:scale});
        }
      }
      for(const [axis,target] of [['x',scaleX],['y',scaleY]]) if(Object.hasOwn(value,axis==='x'?'scaleX':'scaleY')) {
        const reference=members.find(n=>n.scalable),key=axis==='x'?'scaleX':'scaleY';
        const previous=reference?sampleLayer(reference,values,frame)[key]:undefined;
        values=scaleComponentFamilyAxis(values,scene,id,frame,axis,target,reference?.id);
        if(previous!==target)changes.push({label:`${id} · ${axis==='x'?'宽度':'高度'}缩放 (%)`,before:previous,after:target});
      }
      if(Object.hasOwn(value,'opacity')){
        if(!inRange(opacity,0,100))throw Error('组件透明度应在 0–100 之间');
        const roots=members.filter(member=>!graph.ancestors(member).some(parent=>parent.family===id));
        const previous=roots[0]?sampleLayer(roots[0],values,frame).opacity:undefined;
        for(const member of roots)values=changePose(values,scene,member,frame,{opacity});
        if(previous!==opacity)changes.push({label:`${id} · 整体透明度 (%)`,before:previous,after:opacity});
      }
      if(Object.keys(props).length){
        const data=layerData(scene,values),components={...data.components,[id]:mergeProps(data.components[id],props,allowPropReset)};
        const next=editLayers(scene,values,{},components);layerGraph(scene,next);
        before=JSON.stringify(data.components[id]??{});after=JSON.stringify(components[id]);
        label=`${id} · 共享组件属性`;values=next;
      }
    } else if (op === 'frame') {
      const event = eventById.get(id) ?? (scene&&object.link?eventById.get(object.link):undefined);
      if (!event || !bounded(value, event.min, event.max)) throw Error(`事件或帧数无效：${id}`);
      before = eventFrame(values, event, event.legacyKey ? values.landings[event.legacyKey] : undefined);
      after = value;
      label = `${event.name} · 事件帧`;
      values = setEventFrame(values, event, after);
    } else {
      if (!object) throw Error(`当前合成未声明对象：${id}`);
      if (object.removed||object.disabled&&!(op==='layer'&&value?.locked===false&&Object.keys(value).length===1))throw Error(`图层不可编辑 ${id}`);
      if (scene && op==='duplicate') {
        if(!['visual','full','detached'].includes(value))throw Error('无效的复制方式');
        const result=duplicateLayers(scene,values,[id],{full:value==='full',detached:value==='detached',subtree:value==='full'||value==='detached'&&object.family.startsWith('vb-part-')});
        label=`${object.name} · 复制`;before=id;after=result.ids[0];values=result.values;
      } else if(scene&&op==='layer'){
        if(!record(value)||Object.keys(value).some(k=>!['name','editGroup','locked','hidden','shift','in','out','opacity','scaleX','scaleY','props','typography','keys','keyEdits','keyInsert','keyRemove','effects','order','timeMode','animation','sync'].includes(k)))throw Error('图层属性无效');
        const old=layerData(scene,values).edits[id]??{};
        const patch={...expandKeyEdits(object,value)};
        const transformTarget=directTarget?object:componentRoot(layerGraph(scene,values),object);
        const priorPose=sampleLayer(transformTarget,values,frame);
        let appliedKeys;
        if(transformTarget.id!==object.id&&value.keyEdits&&transformTarget.keys?.length){
          const rootPatch=expandKeyEdits(transformTarget,value);
          values=editLayers(scene,values,{[transformTarget.id]:{keys:rootPatch.keys}});
          appliedKeys=rootPatch.keys;
          delete patch.keys;delete patch.keyEdits;
        }
        const posePatch={};
        for(const key of ['scaleX','scaleY'])if(Object.hasOwn(value,key)){
          if(!inRange(value[key],scaleMin,scaleMax))throw Error(`${key} 应在 0–400% 之间`);
          posePatch[key]=value[key];delete patch[key];
        }
        if(Object.keys(posePatch).length)values=changePose(values,scene,transformTarget,frame,posePatch);
        if(value.props)patch.props=mergeProps(old.props,value.props,allowPropReset);
        if(Object.hasOwn(value,'opacity')&&transformTarget.id!==object.id){
          if(!inRange(value.opacity,0,100))throw Error('透明度或音量应在 0–100');
          values=changePose(values,scene,transformTarget,frame,{opacity:value.opacity});
          delete patch.opacity;
        }
        if(object.keys?.length&&Object.hasOwn(value,'opacity')&&transformTarget.id===object.id){
          if(patch.keys!==undefined)throw Error('请只在关键帧中设置透明度或音量');
          if(!Number.isFinite(value.opacity)||value.opacity<0||value.opacity>100)throw Error('透明度或音量应在 0–100');
          delete patch.opacity;
          if(sampleLayer(object,values,frame).opacity!==value.opacity)
            values=changePose(values,scene,object,frame,{opacity:value.opacity});
        }
        if(Object.keys(patch).length)values=editLayers(scene,values,{[id]:patch});
        // Static scale adjustments need no layer overrides. layerGraph
        // validates the overrides whenever the draft has them.
        layerGraph(scene,values);
        label=object.name+' · 图层';
        if(value.keyEdits&&Object.keys(value).length===1){
          const frames=new Set(value.keyEdits.map(k=>k.f));
          const selected=keys=>JSON.stringify(keys.filter(k=>frames.has(k.f)));
          before=selected(transformTarget.id!==object.id?transformTarget.keys:object.keys);after=selected(appliedKeys??patch.keys??[]);
        }else{
          const changed=layerData(scene,values).edits[id]??{};
          if(Object.keys(posePatch).length||transformTarget.id!==object.id){
            before=JSON.stringify({edit:old,pose:priorPose});
            after=JSON.stringify({edit:changed,pose:sampleLayer(layerGraph(scene,values).nodes.get(transformTarget.id),values,frame)});
          }else{
            before=JSON.stringify(old);after=JSON.stringify(changed);
          }
        }
      } else if (op === 'move' || op === 'position') {
        if (!Array.isArray(value) || value.length !== 2 || !value.every(n => inRange(n, -4096, 4096))) throw Error(`位置参数无效：${id}`);
        const target=scene&&!directTarget?componentRoot(layerGraph(scene,values),object):object;
        const sample=scene&&sampleLayer(target,values,frame);
        before = sample?[sample.x,sample.y]:positionOffset(values.positions, target.id);
        const delta=op==='move'&&positionVersion===2?parentDelta(scene?
          layerFrame(layerGraph(scene,values),values,frame).nodes.get(target.id).tr:resolveTransforms(objects,values).get(target.id),...value):value;
        // Parent scale and rotation can turn a one-pixel move into a fractional local offset.
        after = op === 'move' ? before.map((n,i)=>n+delta[i]) : value;
        if (!after.every(n => Number.isFinite(n)&&Math.abs(n)<=4096)) throw Error(`位置偏移超出范围：${id}`);
        label = `${object.name} · 位置`;
        const positions = {...values.positions};
        if (after.some(Boolean)) positions[target.id] = after;
        else delete positions[target.id];
        values = target.keys?.length&&scene?changePose(values,scene,layerGraph(scene,values).nodes.get(target.id),frame,{x:after[0],y:after[1]}):{...values, positions};
      } else if (op === 'scale') {
        const target=scene&&!directTarget?componentRoot(layerGraph(scene,values),object):object;
        if (positionVersion !== 2 || target.scalable !== true || !inRange(value, scaleMin, scaleMax)) throw Error(`对象不支持该缩放：${id}`);
        before = scene?sampleLayer(target,values,frame).scale:scalePercent(values, target.id);
        after = value;
        label = `${object.name} · 缩放 (%)`;
        const scales = {...values.scales};
        if (after === 100) delete scales[target.id];
        else scales[target.id] = after;
        values = target.keys?.length&&scene?changePose(values,scene,layerGraph(scene,values).nodes.get(target.id),frame,{scale:after}):{...values, scales,scalesX:{...values.scalesX,[target.id]:after},scalesY:{...values.scalesY,[target.id]:after}};
      } else if (['text','color','asset'].includes(op) && Object.hasOwn(object.content ?? {}, op)) {
        if (value !== null) validateContentOverrides({[id]: {[op]: value}}, byId);
        before = contentValue(values, object, op);
        after = value === null ? contentValue({}, object, op) : value;
        label = `${object.name} · ${{text:'文案',color:'颜色',asset:'素材'}[op]}`;
        values = setContentValue(values, object, op, value);
        if (op === 'asset') {
          const name = path => `${object.content.asset.options.find(item => item.path === path)?.name ?? '素材'} (${path})`;
          before = name(before);
          after = name(after);
        }
      } else throw Error(`对象未开放该属性：${id} / ${op}`);
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({label, before, after});
  }
  if (!changes.length&&!allowUnchanged) throw Error('AI 提议未改变当前草稿');
  return {values, changes};
}
