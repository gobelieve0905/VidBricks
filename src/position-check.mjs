import {scanAnimation,checkEdits} from './animation-check.mjs';
import {layerGraph,layerFrame,duplicateLayers} from './layers.mjs';
import {sourceText} from './files.mjs';
import {isPositionId, positionContractVersion, positionPreview} from './position.mjs';
import {resolveTransforms} from './transform.mjs';
import {timingVersion, validateTiming} from './timing.mjs';
import {readRefinement} from './refine-store.mjs';
import {validateContentOverrides} from './content.mjs';
import {checkProjectContent} from './content-project.mjs';

export function checkPositionProject(root,{requireLayers=false,edits=false}={}) {
  const manifestText = sourceText(root, 'remotion-agent-project.json');
  if (!manifestText) throw Error('缺少 remotion-agent-project.json');
  const spec = JSON.parse(manifestText);
  if (!spec || ![positionContractVersion, 2].includes(spec.positionVersion)) throw Error('需要位置接口 v1 或 v2');
  if (typeof spec.entry !== 'string' || !/\.[cm]?[jt]sx?$/.test(spec.entry) || !sourceText(root, spec.entry)) throw Error('Remotion 入口无效');
  if (!Array.isArray(spec.compositions) || !spec.compositions.length) throw Error('请声明合成');
  const compositions = new Set(),scanned=new Set(),warnings=[];
  let simulated=0;
  const ids = new Set(), scalable = new Set(), eventIds = new Set();
  if (spec.timingVersion !== undefined && spec.timingVersion !== timingVersion) throw Error('不支持的时间接口版本');
  for (const composition of spec.compositions) {
    const {id, width, height, objects, timing} = composition ?? {};
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || compositions.has(id)) throw Error(`合成 ID 无效或重复：${id}`);
    compositions.add(id);
    positionPreview({width, height});
    if (timing !== undefined) {
      if (spec.timingVersion !== timingVersion) throw Error('请声明时间接口版本');
      for (const event of validateTiming(timing).events) {
        if (eventIds.has(event.id)) throw Error(`时间事件 ID 重复：${event.id}`);
        eventIds.add(event.id);
      }
    }
    if (!Array.isArray(objects) || (!objects.length && !timing?.events?.length)) throw Error(`请声明可移动对象：${id}`);
    for (const object of objects) {
      const {id: key, name, component} = object ?? {};
      if (!isPositionId(key) || ids.has(key)) throw Error(`位置 ID 无效或重复：${key}`);
      if (![name, component].every(value => typeof value === 'string' && value.trim())) throw Error(`缺少对象名称或组件类型：${key}`);
      ids.add(key);
      if (spec.positionVersion === 2 && object.scalable === true) scalable.add(key);
    }
    if (spec.positionVersion === 2) {
      const groups = new Set(objects.filter(object => object.group === true).map(object => object.id));
      for (const object of objects) if (object.parentId !== undefined && !groups.has(object.parentId)) throw Error(`无效父组：${object.id}`);
      resolveTransforms(objects, {});
    }
  }
  const state = readRefinement(root);
  if (!state) throw Error('缺少 remotion-agent-refine.json');
  const content = checkProjectContent(root, spec);
  if(requireLayers){
    const pkg=JSON.parse(sourceText(root,'package.json')??'null');
    if(!pkg?.scripts?.studio||!pkg.scripts.render||!pkg.scripts.check||!pkg.dependencies?.remotion||!(pkg.devDependencies?.['remotion-studio-agent']||pkg.dependencies?.['remotion-studio-agent']))throw Error('缺少 Studio 工程依赖或 studio/render/check 脚本');
  }
  for(const scene of spec.compositions){
    if(scene.layerVersion===undefined&&!requireLayers)continue;
    if(scene.layerVersion!==1||spec.positionVersion!==2||!scene.objects.length)throw Error(`${scene.id} 需要图层接口 v1`);
    const graph=layerGraph(scene,state.values);
    for(const n of graph.all){
      if(!n.audio&&!n.scalable)throw Error(`图层缺少缩放能力 ${n.id}`);
      if(n.content)content.set(n.id,n);
      ids.add(n.id);if(n.scalable)scalable.add(n.id);
    }
    layerFrame(graph,state.values,0);
    const candidate=graph.all.find(n=>!n.removed&&!n.disabled&&!n.group&&!n.audio);
    if(candidate)layerGraph(scene,duplicateLayers(scene,state.values,[candidate.id]).values);
    if(edits)simulated+=checkEdits(scene,state.values);
    if(requireLayers){
      const entry=scene.layerEntry==='src/Stage.jsx'?'src/art.jsx':scene.layerEntry??spec.entry;
      if(!scanned.has(entry)){
        warnings.push(...scanAnimation(root,entry));scanned.add(entry);
      }
      if(!scene.animationVersion&&scene.objects.some(o=>o.animation||o.timeMode||o.sync))
        warnings.push({message:scene.id+' 未启用 animationVersion:1，动画配置不会生效'});
      const src=sourceText(root,scene.layerEntry??spec.entry);
      if(scene.layerEntry==='src/Stage.jsx' && src?.includes('export function createVideo(')) {
        const entry=sourceText(root,spec.entry);
        if(!entry.includes('registerRoot'))throw Error('保留 src/index.jsx 中的 registerRoot，在 src/art.jsx 编写画面');
        if(!sourceText(root,'src/art.jsx')?.trim())throw Error('缺少 src/art.jsx 画面组件');
        if(scene.fps!==undefined&&(!Number.isFinite(scene.fps)||scene.fps<=0))throw Error('fps 必须是正数');
        for(const item of scene.objects){
          if(item.size!==undefined&&(!Array.isArray(item.size)||item.size.length!==2||!item.size.every(x=>Number.isFinite(x)&&x>0)))
            throw Error(`图层 size 必须为正数宽高 ${item.id}`);
          if(item.eventId!==undefined&&!scene.timing?.events.some(e=>e.id===item.eventId))
            throw Error(`找不到图层时间事件 ${item.id}`);
        }
      }
      for(const marker of ['remotion-studio-agent/layers','layerGraph','layerFrame','subscribeIsolation','subscribeToPositionDraft','isRendering','transformTarget','data-studio-agent-target','data-layer-frame','data-layer-ranges'])if(!src?.includes(marker))throw Error(`${scene.id} 的 layerEntry 缺少 ${marker}`);
    }
  }
  for(const id of Object.keys(state.values.layers??{}))if(!spec.compositions.some(s=>s.id===id&&s.layerVersion===1))throw Error(`未登记图层合成 ${id}`);
  for (const key of Object.keys(state.values.positions)) if (!ids.has(key)) throw Error(`存在未声明的位置 ID：${key}`);
  for (const key of Object.keys(state.values.scales ?? {})) if (!scalable.has(key)) throw Error(`未声明可缩放：${key}`);
  for (const key of Object.keys(state.values.timing ?? {})) if (!eventIds.has(key)) throw Error(`存在未声明的时间事件：${key}`);
  if (state.values.content !== undefined) validateContentOverrides(state.values.content, content);
  return {...(warnings.length?{warnings}:{}),...(edits?{simulated}:{}),events:eventIds.size, version: spec.positionVersion, count: ids.size, entry: spec.entry, ...(spec.contentVersion !== undefined && {content: content.size})};
}
