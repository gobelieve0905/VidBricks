import {indexQueries,queryBudget} from '../../../src/creation-query.mjs';
import {layerGraph} from '../../../src/layers.mjs';
import {rangeValues} from '../../../runtime/src/guard.mjs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {inCopy,readLocal} from '../../../runtime/trial.mjs';
import {readDrawings} from '../../../runtime/generated-art.mjs';
import {createWorkspace} from '../../../src/project-workspace.mjs';
import {saveJson} from '../../../src/files.mjs';
import {resourceFacts} from '../../../src/resources.mjs';

function stage(root,files){
  const workspace=createWorkspace(root);
  for(const [file,source] of Object.entries(files))workspace.stage(file,source);
  if(workspace.proposal().length)workspace.apply();
}

// Historical fixture commands live in a separate projection. Never mount
// the host's merged candidate here, even between failed validation attempts.
export function localWorkspace({target,prior,previous,drawing,scope,files,brief,id,manifest,values,request,change,requested=[]}){
  const program=previous?.program;
  const rows=target?[target]:[...prior.operation?.objects??prior.objects??prior.structure?.objects??prior.feedback??[]];
  const selected=new Map(rows.map(n=>[n.id,n]));
  if(drawing){
    const object=program.objects.find(n=>n.id===prior.drawingTarget);
    if(!object)throw Error('找不到绘制目标 '+prior.drawingTarget);
    selected.set(object.id,object);
  }
  const targets=[...selected.keys()];
  const all=new Map((program?.objects??manifest.compositions.find(s=>s.id===id).objects).map(n=>[n.id,n]));
  for(const row of selected.values()){
    const parent=all.get(row.parentId);
    if(parent&&!selected.has(parent.id))selected.set(parent.id,parent);
  }
  const scene=manifest.compositions.find(s=>s.id===id);
  const active=rangeValues(scene,values,change.window?.from??request.frame??0);
  const graph=layerGraph(scene,active);
  const objects=[...selected.values()];
  const facts={};
  const manual={};
  for(const {id:key} of objects){
    const n=graph.nodes.get(key);
    if(!n)continue;
    const edit=active.layers?.[id]?.edits?.[key];
    const detail={...(edit?{edits:Object.keys(edit)}:{}),content:active.content?.[key],
      position:active.positions?.[key],scale:active.scales?.[key],locked:n.disabled||undefined,
      protect:n.protect,masks:scene.trackState?.masks?.[key],
      detached:scene.trackState?.detached?.includes(key)||undefined};
    if(Object.values(detail).some(v=>v!==undefined))manual[key]=detail;
  }
  if(Object.keys(manual).length)facts.manual=manual;
  if(target){
    const node=graph.nodes.get(target.id);
    const count=node&&graph.all.filter(n=>!n.removed&&n.family===node.family).length;
    if(count>1)facts.shared={family:node.family,count};
    if(request.selection?.includes(target.id))facts.selection=[target.id];
    facts.fields=change.fields;
    facts.range=change.window;
  }
  const paths=new Set(objects.flatMap(n=>[n.path,...n.paths??[],n.font,n.content?.asset?.default,
    ...n.content?.asset?.options?.map(o=>o.path)??[]]));
  for(const info of Object.values(manual))if(info.content?.asset)paths.add(info.content.asset);
  const refs=new Set([...requested,...objects.flatMap(n=>[n.resourceId,...n.effects?.map(f=>f.id)??[]])]);
  const catalog=new Map(scope.portable.map(t=>[t.hash,t]));
  for(const t of catalog.values())if((t.effect&&refs.has(t.effect.id))||(t.name&&brief.includes(t.name)))refs.add(t.hash);
  for(const key of refs){
    const item=catalog.get(key);
    if(!item)continue;
    const {dependencies}=resourceFacts(item);
    for(const ref of dependencies.resources)refs.add(ref);
    for(const file of dependencies.media)paths.add(file);
  }
  const portable=scope.portable.filter(t=>refs.has(t.hash));
  const allowed=files.filter(f=>f.reference||f.required||paths.has(f.path)||f.name&&brief.includes(f.name));
  const {positionVersion,timingVersion,contentVersion,runtimeVersion,entry,publicDir}=manifest;
  const doc={manifest:{positionVersion,timingVersion,contentVersion,runtimeVersion,entry,publicDir,
    resources:{version:1,portable},compositions:[]},values:{positions:{},scales:{},landings:{},timing:{}}};
  const slice=program?{objects}:undefined;
  function submitted(data){
    if(drawing&&isDeepStrictEqual(data,slice))return program;
    if(!target||!Array.isArray(data.objects)||data.delta)return data;
    const changed=data.objects.find(n=>n.id===target.id);
    if(!changed||!isDeepStrictEqual({...data,objects:data.objects.map(n=>n===changed?target:n)},slice))return data;
    const changes=Object.fromEntries(Object.entries(changed).filter(([k,v])=>!isDeepStrictEqual(v,target[k])));
    return {delta:{id:target.id,changes}};
  }
  let budget={calls:0,bytes:0,seen:{}};
  const indexed=objects.map(n=>{
    const state=program?.simulation?.objects?.find(o=>o.id===n.id);
    return state?{...n,states:state.states}:n;
  });
  async function run(invoke,args){
    return inCopy(args.cwd,doc,async cwd=>{
      const file=path.join(cwd,'scene.json');
      if(slice){
        saveJson(path.join(cwd,'previous.json'),slice);
        saveJson(file,slice);
      }
      if(drawing)stage(cwd,readDrawings(args.cwd));
      saveJson(path.join(cwd,'.studio.json'),{local:true,files:allowed,inventory:files,settings:{width:scene.width,height:scene.height,fps:scene.fps,seconds:scene.timing.duration/scene.fps},target:target?.id,ids:[...selected.keys()]});
      saveJson(path.join(cwd,'.task.json'),{brief:args.prompt,images:args.images?.length??0},0);
      saveJson(path.join(cwd,'.instruction.json'),{prompt:args.author?brief:args.prompt,images:args.images?.length??0},0);
      for(const [i,image] of (args.images??[]).entries())saveJson(path.join(cwd,'.ref-'+(i+1)+'.json'),image,0);
      indexQueries(cwd,indexed,scene.timing.duration,budget);
      let wrote=false;
      const observe=args.observe??(args.observeLocal&&((name,q,signal,options)=>{
        // Pixels of neighbouring layers are read-only. Edits still use the isolated selection.
        return args.observeLocal(name,q,signal,cwd,submitted(readLocal(file)),options);
      }));
      const response=await invoke({...args,observe,cwd,onWrite:()=>{wrote=true;args.onWrite?.();}});
      args.signal.throwIfAborted();
      budget=queryBudget(cwd);
      if(wrote){
        const drawings=readDrawings(cwd);
        if(drawing)stage(args.cwd,drawings);
        else if(Object.keys(drawings).length)throw Error('局部修改不能改写绘制源码');
        const data=readLocal(file);
        if(!data)throw Error('缺少局部候选');
        saveJson(path.join(args.cwd,'scene.json'),submitted(data));
      }
      return response;
    },allowed.map(f=>f.path));
  }
  return {run,allowed,portable,selected,targets,facts,trackIndex:new Map(indexed.map(n=>[n.id,n]))};
}
