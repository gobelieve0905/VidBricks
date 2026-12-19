import {layerGraph} from '../../src/layers.mjs';
import {contentValue} from '../../src/content.mjs';
import {patch} from '../../src/changes.mjs';

export const temporary=row=>row?.placeholder||row?.temporary||row?.prototypeOnly||row?.previewPrototype;
export const placeholder=text=>typeof text==='string'&&/^(?:placeholder|临时占位|待替换)$/i.test(text.normalize('NFKC').trim());

export function checkDeliveryScene(scene,values={}){
  if(temporary(scene))throw Error(scene.id+' 临时原型不能保存或导出');
  const duration=scene.duration??scene.timing.duration;
  const cuts=[...new Set([0,duration,...(scene.regions??[]).flatMap(r=>[r.from,r.to])])].sort((a,b)=>a-b);
  const required=new Set(scene.requiredAssets??[]);
  for(let i=1;i<cuts.length;i++){
    const frame=cuts[i-1];
    let active=values;
    for(const r of scene.regions??[])if(frame>=r.from&&frame<r.to)active=patch(active,r.changes);
    for(const n of layerGraph(scene,active).all){
      if(n.removed)continue;
      if(temporary(n)||[n.text,contentValue(active,n,'text')].some(t=>placeholder(t)&&t!==n.literalText))
        throw Error(scene.id+' / '+n.id+' 仍为临时占位，请替换后再交付');
      if(!n.invisible&&n.cutIn<cuts[i]&&n.cutOut>frame)required.delete(contentValue(active,n,'asset'));
    }
  }
  if(required.size)throw Error('未使用指定素材 '+[...required].join('、'));
}

export function checkDeliveryJob(job){
  const scene=job.manifest.compositions.find(s=>s.id===job.scene.id);
  if(!scene)throw Error('导出合成已失效');
  checkDeliveryScene(scene,job.values);
}
