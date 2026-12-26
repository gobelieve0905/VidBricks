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

// A turn's instructions must never become a permanent editing lock in
// the saved scene. Recheck active bindings against the actual refinement.
function mediaRules(task){
  // Legacy jobs carry only the effective lists. An unbound author's
  // video_begin does not establish a user obligation.
  const legacy=task?.declaredBy==='agent'?undefined:task;
  return {required:task?.userRequired??legacy?.required??[],
    excluded:task?.userExcluded??legacy?.excluded??[],
    referenceOnly:task?.userReferenceOnly??legacy?.referenceOnly??[]};
}
export function hasMediaRules(task){
  const {required,referenceOnly,excluded}=mediaRules(task);
  return !!(required.length||referenceOnly.length||excluded.length);
}
export function checkTaskMedia(task,scene,values={}){
  if(hasMediaRules(task))checkDeliveryScene(scene,values,task);
}

export function checkDeliveryScene(scene,values={},task){
  if(temporary(scene))throw Error(scene.id+' 临时原型不能保存或导出');
  const duration=scene.duration??scene.timing.duration;
  const rules=mediaRules(task);
  const required=new Set([...(scene.requiredAssets??[]),...rules.required]);
  const excluded=new Set(rules.excluded),referenceOnly=new Set(rules.referenceOnly);
  const restricted=!!(excluded.size||referenceOnly.size);
  const base=restricted?task.mediaBase:undefined;
  const regions=[...(scene.regions??[]),...(base?.scene.regions??[])];
  const cuts=[...new Set([0,duration,...regions.flatMap(r=>[r.from,r.to]).filter(f=>f>0&&f<duration)])].sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++){
    const frame=cuts[i-1];
    let active=values;
    for(const r of scene.regions??[])if(frame>=r.from&&frame<r.to)active=patch(active,r.changes);
    const graph=layerGraph(scene,active);
    let before;
    for(const n of graph.all){
      if(n.removed)continue;
      if(temporary(n)||[n.text,contentValue(active,n,'text')].some(t=>placeholder(t)&&t!==n.literalText))
        throw Error(scene.id+' / '+n.id+' 仍为临时占位，请替换后再交付');
      if((required.size||restricted)&&!n.invisible&&Math.max(n.cutIn,frame)<Math.min(n.cutOut,cuts[i])&&
        hasOutput(n)&&graph.ancestors(n).every(hasOutput)){
        const path=contentValue(active,n,'asset');
        required.delete(path);
        if(!excluded.has(path)&&!referenceOnly.has(path))continue;
        // A local edit must not force removal of an unrelated original.
        if(base&&!before){
          let original=base.values;
          for(const r of base.scene.regions??[])if(frame>=r.from&&frame<r.to)original=patch(original,r.changes);
          before={graph:layerGraph(base.scene,original),values:original};
        }
        const prior=before?.graph.nodes.get(n.id);
        if(prior&&!prior.invisible&&!prior.removed&&contentValue(before.values,prior,'asset')===path&&
          prior.cutIn<=Math.max(n.cutIn,frame)&&prior.cutOut>=Math.min(n.cutOut,cuts[i])&&
          hasOutput(prior)&&before.graph.ancestors(prior).every(hasOutput))continue;
        throw Error(n.id+' 使用了本轮'+(excluded.has(path)?'排除':'仅参考')+'的素材 '+path+'，请调整该图层的来源。');
      }
    }
  }
  if(required.size)throw Error('未使用指定素材 '+[...required].join('、')+'。请检查图层与父组的有效时段、隐藏、不透明度和音量');
}

export function checkDeliveryJob(job){
  const scene=job.manifest.compositions.find(s=>s.id===job.scene.id);
  if(!scene)throw Error('导出合成已失效');
  checkDeliveryScene(scene,job.values);
}
