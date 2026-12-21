import {layerGraph} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
import {patch} from '../../src/changes.mjs';

export const temporary=row=>row?.placeholder||row?.temporary||row?.prototypeOnly||row?.previewPrototype;
export const placeholder=text=>typeof text==='string'&&/^(?:placeholder|临时占位|待替换)$/i.test(text.normalize('NFKC').trim());

// An animated row can override a zero starting value. Never use its default
// alone to rule out a legitimate fade-in. Volume uses the same track.
export function hasOutput(node){
  return node.keys?.length?node.keys.some(k=>k.opacity>0):node.opacity!==0;
}

export function checkDeliveryScene(scene,values={}){
  if(temporary(scene))throw Error(scene.id+' 临时原型不能保存或导出');
  const duration=scene.duration??scene.timing.duration;
  const cuts=[...new Set([0,duration,...(scene.regions??[]).flatMap(r=>[r.from,r.to])])].sort((a,b)=>a-b);
  const required=new Set(scene.requiredAssets??[]);
  for(let i=1;i<cuts.length;i++){
    const frame=cuts[i-1];
    let active=values;
    for(const r of scene.regions??[])if(frame>=r.from&&frame<r.to)active=patch(active,r.changes);
    const graph=layerGraph(scene,active);
    for(const n of graph.all){
      if(n.removed)continue;
      if(temporary(n)||[n.text,contentValue(active,n,'text')].some(t=>placeholder(t)&&t!==n.literalText))
        throw Error(scene.id+' / '+n.id+' 仍为临时占位，请替换后再交付');
      if(required.size&&!n.invisible&&Math.max(n.cutIn,frame)<Math.min(n.cutOut,cuts[i])&&
        hasOutput(n)&&graph.ancestors(n).every(hasOutput))required.delete(contentValue(active,n,'asset'));
    }
  }
  if(required.size)throw Error('未使用指定素材 '+[...required].join('、')+'。请检查图层与父组的有效时段、隐藏、不透明度和音量');
}

export function checkDeliveryJob(job){
  const scene=job.manifest.compositions.find(s=>s.id===job.scene.id);
  if(!scene)throw Error('导出合成已失效');
  checkDeliveryScene(scene,job.values);
}
