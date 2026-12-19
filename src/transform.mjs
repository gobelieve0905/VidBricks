import {isPositionId, positionOffset, positionTarget} from './position.mjs';

export const scaleMin = 10;
export const scaleMax = 400;
export const scalePercent = (values, id) => values?.scales && Object.hasOwn(values.scales, id) ? values.scales[id] : 100;

export function rotateVector(x,y,degrees){
  if(!degrees)return [x,y];
  const radians=degrees*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
  return [x*c-y*s,x*s+y*c];
}
export function parentDelta(tr,x,y){
  return rotateVector(x/tr.parentScale,y/tr.parentScale,-(tr.parentAngle??0));
}

// Baseline pivots share composition coordinates. Apply a parent's similarity
// transform to the displaced pivot before composing the child's own rotation.
export function resolveTransforms(nodes, values) {
  const tree = new Map();
  for (const node of nodes) {
    if (!isPositionId(node.id) || tree.has(node.id) || !Array.isArray(node.pivot) || node.pivot.length !== 2 || !node.pivot.every(Number.isFinite)) throw Error('无效或重复的变换对象');
    tree.set(node.id, node);
  }
  const result = new Map(), visiting = new Set();
  function visit(id) {
    if (result.has(id)) return result.get(id);
    if (visiting.has(id)) throw Error('对象父级存在循环');
    const node = tree.get(id);
    if (!node) throw Error(`找不到父级：${id}`);
    visiting.add(id);
    const parent = node.parentId === undefined ? {x:0,y:0,scale:1} : visit(node.parentId);
    const own = scalePercent(values,id)/100;
    const [dx,dy] = positionOffset(values?.positions,id);
    const [px,py] = node.pivot;
    const value = {parentScale:parent.scale, scale:parent.scale*own,
      x:parent.x+parent.scale*(dx+px*(1-own)), y:parent.y+parent.scale*(dy+py*(1-own)),
      pivot:[parent.x+parent.scale*(px+dx),parent.y+parent.scale*(py+dy)]};
    const turn=values?.rotations?.get(id);
    if(parent.angle||turn){
      value.parentAngle=parent.angle??0;
      value.angle=value.parentAngle+(turn??0);
      const [x,y]=rotateVector(px+dx,py+dy,value.parentAngle);
      value.pivot=[parent.x+parent.scale*x,parent.y+parent.scale*y];
      const [a,b]=rotateVector(px,py,value.angle);
      value.x=value.pivot[0]-value.scale*a;
      value.y=value.pivot[1]-value.scale*b;
    }
    visiting.delete(id);
    result.set(id,value);
    return value;
  }
  for (const id of tree.keys()) visit(id);
  return result;
}

export function transformTarget(node, resolved) {
  return {...positionTarget(node.id), 'data-vidbricks-transform': JSON.stringify({
    parentId:node.parentId, group:node.group === true, scalable:node.scalable === true,
    pivot:resolved.pivot, parentScale:resolved.parentScale,
  })};
}

export function transformMeta(element) {
  if (!element) return null;
  try {
    const meta = JSON.parse(element.getAttribute('data-vidbricks-transform'));
    if (!meta || !Number.isFinite(meta.parentScale) || meta.parentScale <= 0 || !Array.isArray(meta.pivot) || meta.pivot.length !== 2 || !meta.pivot.every(Number.isFinite)) return null;
    return meta;
  } catch { return null; }
}
