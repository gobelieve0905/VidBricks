import {rangeValues,inspectChanges,scopeFor} from './guard.mjs';
import {differences} from '../../src/changes.mjs';
import {detailParameters,parameter,setDetail} from './effect-detail.mjs';
import {patchStack} from './effects.mjs';

const names=Object.fromEntries(detailParameters.flatMap(({key,label})=>[key,...label].map(name=>[name,key])));
export const effectKey=property=>Object.hasOwn(names,property)?names[property]:undefined;
export function localDetails(group){
  return group.notes.every(n=>effectKey(n.property)&&/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(n.message));
}
// Only explicit absolute percentages on one known effect can take this path.
export function adjustDetails(doc,id,group){
  const scene=doc.manifest.compositions.find(s=>s.id===id);
  const {from,to}=group.scope;
  if(!localDetails(group))throw Error('请输入精确百分比');
  const cuts=new Set([from,to]);
  for(const r of scene.regions??[])for(const at of [r.from,r.to])if(at>from&&at<to)cuts.add(at);
  const times=[...cuts].sort((a,b)=>a-b),regions=[...scene.regions??[]];
  for(let i=1;i<times.length;i++){
    const start=times[i-1],base=rangeValues(scene,doc.values,start);
    let draft={...doc,values:base};
    for(const note of group.notes){
      const key=effectKey(note.property),value=parseFloat(note.message);
      const guard=inspectChanges(scene,base,scopeFor(scene,base,group.scope,start),
        note.targets.map(id=>({op:'layer',id,value:{effects:[]}})));
      if(guard.conflicts.length||guard.outside.length)throw Error([...guard.conflicts,...guard.outside].join(' / '));
      draft=patchStack(draft,id,note.targets,stack=>{
        const matching=stack.filter(f=>parameter(f)?.key===key&&!f.disabled);
        if(matching.length!==1)throw Error('效果缺失或匹配多个实例，请在检查器选择');
        return stack.map(f=>f===matching[0]?setDetail(f,value):f);
      });
    }
    const changes=differences(base,draft.values);
    if(changes.length)regions.push({from:start,to:times[i],changes});
  }
  return {...doc,manifest:{...doc.manifest,compositions:doc.manifest.compositions.map(s=>s===scene?{...s,regions}:s)}};
}
