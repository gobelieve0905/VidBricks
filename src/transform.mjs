import {isPositionId, positionOffset, positionTarget} from './position.mjs';

export const scaleMin = 10;
export const scaleMax = 400;
export const scalePercent = (values, id) => values?.scales && Object.hasOwn(values.scales, id) ? values.scales[id] : 100;
export const scaleAxisPercent = (values, id, axis) => {
  const map = axis === 'x' ? values?.scalesX : values?.scalesY;
  return map && Object.hasOwn(map, id) ? map[id] : scalePercent(values, id);
};

export function rotateVector(x,y,degrees){
  if(!degrees)return [x,y];
  const radians=degrees*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
  return [x*c-y*s,x*s+y*c];
}
export function parentDelta(tr,x,y){
  const angle=(tr.parentAngle??0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),scale=tr.parentScale??1;
  const m=tr.parentMatrix??[scale*c,scale*s,-scale*s,scale*c],det=m[0]*m[3]-m[2]*m[1];
  if(!det)return [x,y];
  return [(m[3]*x-m[2]*y)/det,(-m[1]*x+m[0]*y)/det];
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
    const parent = node.parentId === undefined ? {x:0,y:0,scale:1,scaleX:1,scaleY:1,angle:0,matrix:[1,0,0,1]} : visit(node.parentId);
    const ownX = scaleAxisPercent(values,id,'x')/100;
    const ownY = scaleAxisPercent(values,id,'y')/100;
    const [dx,dy] = positionOffset(values?.positions,id);
    const [px,py] = node.pivot;
    const turn=values?.rotations?.get(id);
    if(ownX===ownY&&(parent.scaleX??parent.scale)===(parent.scaleY??parent.scale)){
      const own=ownX,value={parentScale:parent.scale,scale:parent.scale*own,
        x:parent.x+parent.scale*(dx+px*(1-own)),y:parent.y+parent.scale*(dy+py*(1-own)),
        pivot:[parent.x+parent.scale*(px+dx),parent.y+parent.scale*(py+dy)]};
      if(parent.angle||turn){
        value.parentAngle=parent.angle??0;value.angle=value.parentAngle+(turn??0);
        const [x,y]=rotateVector(px+dx,py+dy,value.parentAngle);
        value.pivot=[parent.x+parent.scale*x,parent.y+parent.scale*y];
        const [a,b]=rotateVector(px,py,value.angle);
        value.x=value.pivot[0]-value.scale*a;value.y=value.pivot[1]-value.scale*b;
      }
      const radians=(value.angle??0)*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
      Object.defineProperty(value,'matrix',{value:[value.scale*c,value.scale*s,-value.scale*s,value.scale*c],enumerable:false});
      visiting.delete(id);result.set(id,value);return value;
    }
    const parentAngle=(parent.angle??0)*Math.PI/180,pc=Math.cos(parentAngle),ps=Math.sin(parentAngle);
    const parentMatrix=parent.matrix??[parent.scale*pc,parent.scale*ps,-parent.scale*ps,parent.scale*pc];
    const pivot=[parent.x+parentMatrix[0]*(px+dx)+parentMatrix[2]*(py+dy),
      parent.y+parentMatrix[1]*(px+dx)+parentMatrix[3]*(py+dy)];
    const radians=(turn??0)*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
    const ownMatrix=[c*ownX,s*ownX,-s*ownY,c*ownY],pm=parentMatrix;
    const matrix=[pm[0]*ownMatrix[0]+pm[2]*ownMatrix[1],pm[1]*ownMatrix[0]+pm[3]*ownMatrix[1],
      pm[0]*ownMatrix[2]+pm[2]*ownMatrix[3],pm[1]*ownMatrix[2]+pm[3]*ownMatrix[3]];
    const scaleX=Math.hypot(matrix[0],matrix[1]),scaleY=Math.hypot(matrix[2],matrix[3]);
    const parentScaleX=Math.hypot(pm[0],pm[1]),parentScaleY=Math.hypot(pm[2],pm[3]);
    const angle=Math.atan2(matrix[1],matrix[0])*180/Math.PI;
    const value={parentScale:parent.scale,parentScaleX,parentScaleY,parentMatrix:pm,
      scale:scaleX===scaleY?scaleX:Math.sqrt(scaleX*scaleY),scaleX,scaleY,matrix,pivot,
      x:pivot[0]-matrix[0]*px-matrix[2]*py,y:pivot[1]-matrix[1]*px-matrix[3]*py};
    if(parent.angle||turn){
      value.parentAngle=Math.atan2(pm[1],pm[0])*180/Math.PI;
      value.angle=angle;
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
