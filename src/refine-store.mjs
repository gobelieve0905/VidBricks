import {applyChanges, hash, sourceText} from './files.mjs';
import {layerGraph,validateLayers} from './layers.mjs';
import {isPositionId} from './position.mjs';
import {scaleMin, scaleMax} from './transform.mjs';

import {maxTimingOffset} from './timing.mjs';
import {validateContentOverrides} from './content.mjs';
import {checkProjectContent, readProjectManifest} from './content-project.mjs';

const name = 'remotion-agent-refine.json';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, limit) => Number.isSafeInteger(value) && Math.abs(value) <= limit;

export function validateRefinement(value) {
  if (!object(value) || Object.keys(value).some(key => !['positions', 'landings', 'scales', 'timing', 'content', 'layers'].includes(key)) || (value.scales !== undefined && !object(value.scales)) || (value.timing !== undefined && !object(value.timing)) || !object(value.positions) || !object(value.landings)) throw Error('精修数据格式无效');
  const positions = Object.entries(value.positions);
  const landings = Object.entries(value.landings);
  const timing = Object.entries(value.timing ?? {});
  const scales = Object.entries(value.scales ?? {});
  if (timing.some(([key,n]) => !isPositionId(key) || !integer(n,maxTimingOffset)) ||
      scales.some(([key, n]) => !isPositionId(key) || !Number.isInteger(n) || n < scaleMin || n > scaleMax) ||
      positions.some(([key, offset]) => !isPositionId(key) || !Array.isArray(offset) || offset.length !== 2 || !offset.every(v => integer(v, 4096))) ||
      landings.some(([key, offset]) => !isPositionId(key) || !integer(offset, maxTimingOffset))) throw Error('精修参数超出范围');
  return {positions: Object.fromEntries(positions.filter(([, [x, y]]) => x || y)), landings: Object.fromEntries(landings.filter(([, n]) => n)),
    ...(value.timing === undefined ? {} : {timing:Object.fromEntries(timing.filter(([,n])=>n))}),
    ...(value.scales === undefined ? {} : {scales:Object.fromEntries(scales.filter(([, n]) => n !== 100))}),
    ...(value.layers === undefined ? {} : {layers:validateLayers(value.layers)}),
    ...(value.content === undefined ? {} : {content: validateContentOverrides(value.content)})};
}

export function readRefinement(root) {
  const text = sourceText(root, name);
  return text === null ? null : {revision: hash(text), values: validateRefinement(JSON.parse(text))};
}

export function saveRefinement(root, {revision, values},projectChange) {
  const before = sourceText(root, name);
  if (before === null || hash(before) !== revision) throw Error('项目精修参数已被其他窗口修改。请保留或放弃草稿后重新载入。');
  const valid = validateRefinement(values);
  const manifest=projectChange?.manifest??readProjectManifest(root);
  const changes=[];
  if (projectChange) {
    const plan='remotion-agent-project.json';
    const previous=sourceText(root,plan);
    if (!previous||JSON.stringify(JSON.parse(previous))!==JSON.stringify(projectChange.expected))
      throw Error('工程清单已被其他窗口修改，请重新载入');
    const next=JSON.stringify(manifest,null,2)+'\n';
    if(Buffer.byteLength(next)>4_000_000)throw Error('工程清单超过 4 MB');
    if(JSON.stringify(manifest)!==JSON.stringify(projectChange.expected)) changes.push({name:plan,before:previous,after:next});
  }
  if(manifest){
    const defs=checkProjectContent(root,manifest),ids=new Set(),scalable=new Set(),events=new Set();
    for(const id of Object.keys(valid.layers??{}))if(!manifest.compositions.some(s=>s.id===id&&s.layerVersion===1))throw Error(`未登记图层合成 ${id}`);
    for(const scene of manifest.compositions){
      const nodes=scene.layerVersion===1?layerGraph(scene,valid).all:scene.objects??[];
      for(const n of nodes){if(ids.has(n.id))throw Error(`位置 ID 重复 ${n.id}`);ids.add(n.id);if(n.scalable)scalable.add(n.id);if(n.content)defs.set(n.id,n)}
      for(const e of scene.timing?.events??[])events.add(e.id);
    }
    for(const id of Object.keys(valid.positions))if(!ids.has(id))throw Error(`未声明位置 ${id}`);
    for(const id of Object.keys(valid.scales??{}))if(!scalable.has(id))throw Error(`未声明缩放 ${id}`);
    for(const id of Object.keys(valid.timing??{}))if(!events.has(id))throw Error(`未声明事件 ${id}`);
    validateContentOverrides(valid.content??{},defs);
  }else if(valid.layers||Object.keys(valid.content??{}).length)throw Error('精修需要工程清单');
  const after = JSON.stringify(valid, null, 2) + '\n';
  if (Buffer.byteLength(after) > 4_000_000) throw Error('精修文件超过 4 MB，请精简内容后保存');
  applyChanges(root, [...changes,{name, before, after}]);
  return {revision: hash(after), values: valid};
}
