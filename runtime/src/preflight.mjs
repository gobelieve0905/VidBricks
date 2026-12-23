import {rangeValues} from './guard.mjs';
import {contentValue} from '../../src/content.mjs';
import {selectScene} from './scene.mjs';
import {bindScene} from './contract.mjs';
import {projectView,production} from './editions.mjs';
import {needsReview,textRows} from './localization.mjs';

function points(scene,graph,full) {
  const frames=new Set([0,graph.duration-1]);
  const add=k=>{if(Number.isSafeInteger(k)&&k>=0&&k<graph.duration)frames.add(k);};
  const range=(start,end)=>{add(start);add(end-1);add(Math.floor((start+end-1)/2));};
  for(const row of graph.all) {
    range(row.cutIn,row.cutOut);
    if(row.clock){add(row.cutIn+row.clock.enter);add(row.cutOut-row.clock.exit-1);}
    for(const key of row.keys??[])add(key.f+row.offset);
  }
  for(const slice of scene.regions??[])range(slice.from,slice.to);
  const step=full?1:Math.max(1,Math.floor(scene.fps/2),Math.ceil(graph.duration/500));
  for(let k=0;k<graph.duration;k+=step)add(k);
  return [...frames].sort((a,b)=>a-b);
}
function bounds({row,input}) {
  const [x,y]=row.tr.pivot;
  const matrix=row.tr.matrix;
  const w=matrix?Math.abs(matrix[0])*input.width+Math.abs(matrix[2])*input.height:input.width*(row.tr.scaleX??row.tr.scale);
  const h=matrix?Math.abs(matrix[1])*input.width+Math.abs(matrix[3])*input.height:input.height*(row.tr.scaleY??row.tr.scale);
  return {row,left:x-w/2,right:x+w/2,top:y-h/2,bottom:y+h/2,area:w*h};
}
function coverage(a,b) {
  const w=Math.min(a.right,b.right)-Math.max(a.left,b.left);
  const h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
  return w>0&&h>0?w*h/Math.max(1,a.area):0;
}
export function* activeAssetUses(scene,values,graph){
  for(const row of graph.all){
    if(row.removed||!row.content?.asset||row.cutIn>=row.cutOut)continue;
    const starts=new Set([row.cutIn]);
    for(const region of scene.regions??[])for(const f of [region.from,region.to])
      if(f>row.cutIn&&f<row.cutOut)starts.add(f);
    for(const frame of starts){
      const asset=contentValue(rangeValues(scene,values,frame),row,'asset');
      if(asset)yield {row,asset,frame};
    }
  }
}

export function inspectEdition(master,id,choice,registry,{available,measure=()=>[],durations=()=>[],full=false}={}) {
  const issues=[],seen=new Set();
  const report=(kind,n,frame,message,detail={})=>{
    const key=kind+'|'+n.id+'|'+(detail.other??'');
    if(seen.has(key))return;
    seen.add(key);issues.push({kind,id:n.id,name:n.name,frame,message,...detail});
  };
  const conflicts=[];
  const view=projectView(master,id,choice,conflicts),scene=selectScene(view.manifest,id);
  const {graph,frame}=bindScene(registry,scene,view.values);
  for(const conflict of conflicts)issues.push({kind:'conflict',id:conflict.path.join('/'),name:'版本冲突',frame:0,message:conflict.path.join(' / ')});
  if(choice.locale) {
    const item=production(master,id).locales.find(s=>s.id===choice.locale);
    const source=projectView(master,id,{variant:choice.variant});
    const original=new Map(textRows(master,id).map(n=>[n.id,n.text]));
    for(const row of textRows(source,id)) {
      const key=choice.variant&&original.get(row.id)!==row.text?choice.variant+'|'+row.id:row.id;
      if(needsReview(item.translations?.[key],row))report('translation',row,row.from);
    }
  }
  if(available)for(const {row,frame,asset} of activeAssetUses(scene,view.values,graph)){
    if(!available.has(asset))report('missing',row,frame,asset,{asset,media:row.content.asset.kind,other:asset});
  }
  for(const row of graph.all) {
    if(row.removed||row.invisible||row.cutIn>=row.cutOut)continue;
    const at=Math.max(0,Math.floor((row.cutIn+row.cutOut-1)/2));
    for(const issue of [...measure(row,view.values,scene),...durations(row,scene)])report(issue.kind,row,at,issue.message);
  }
  const frames=points(scene,graph,full);
  for(const k of frames) {
    const visible=frame(k).visuals.filter(({row})=>row.alpha>.08&&row.tr.scale>.05).map(bounds);
    for(let i=0;i<visible.length;i++) {
      const a=visible[i],n=a.row;
      if(n.group||n.component==='Backdrop'||n.role==='background')continue;
      if(a.left< -1||a.top< -1||a.right>scene.width+1||a.bottom>scene.height+1)
        report('bounds',n,k);
      if(!n.content?.text&&!n.content?.asset)continue;
      for(let j=i+1;j<visible.length;j++) {
        const b=visible[j],top=b.row;
        if(top.alpha<.88||top.group||n.content?.asset&&top.content?.text)continue;
        if(coverage(a,b)>.7)report('obscured',n,k,top.name,{other:top.id});
      }
    }
  }
  return {issues,checked:frames.length,total:graph.duration};
}
