import {mediaRole} from '../../../runtime/production-evidence.mjs';
import {layerGraph} from '../../../src/layers.mjs';
import {instanceScene} from '../../../runtime/src/creation-impact.mjs';
import {retime} from '../../../runtime/src/track-events.mjs';
import {changeTarget} from '../../../runtime/creation-context.mjs';
import {conflict,resourceScope} from '../../../runtime/creation-intent.mjs';
import {localWorkspace} from './creation-workspace.mjs';

function inputs(body,media,intent){
  if(body.files!==undefined&&!Array.isArray(body.files)||body.library!==undefined&&(!Array.isArray(body.library)||
    body.library.some(r=>typeof r?.path!=='string')||new Set(body.library.map(r=>r.path)).size!==body.library.length))
    throw Error('素材清单无效或引用路径重复，请重新选择');
  const images=[],files=[];
  const info=new Map((body.library??[]).map(r=>[r.path,r]));
  const chosen=new Set(body.files??[]);
  const ordered=[...media].sort((a,b)=>Number(!!info.get(b.path)?.reference)-Number(!!info.get(a.path)?.reference));
  for(const file of ordered){
    const row=info.get(file.path);
    if(!body.autoMedia&&!chosen.has(file.path)&&!row?.reference)continue;
    const meta=body.doc.manifest.resources?.assets?.[file.path];
    if(conflict(intent,[file.path,meta?.name,meta?.usage])){
      if(row?.reference||chosen.has(file.path))throw Error('已选素材与当前排除要求冲突 '+file.path);
      continue;
    }
    // Category ranks recommendations. It must not hide authorized source media.
    const item={...file,reference:!!row?.reference,required:chosen.has(file.path),
      label:meta?.name,tags:meta?.tags,usage:meta?.usage};
    if(item.reference||item.required)item.role=mediaRole(item,body.prompt);
    if(row){
      const {image:data,times,width,height,duration,change}=row;
      Object.assign(item,{times,width,height,duration,change});
      if(data&&typeof data==='string'&&data.length<=380000&&/^\/9j\/[A-Za-z0-9+/]+=*$/.test(data))
        item.image=images.push({type:'image',mimeType:'image/jpeg',data});
      if(item.reference&&file.kind!=='audio'&&!item.image){
        // A missing contact sheet must not prevent reading the bound original.
        if(body.production!=='author'&&!row.deferred)throw Error('缺少引用画面 '+file.name);
        item.deferred=true;
      }
    }
    chosen.delete(file.path);
    files.push(item);
  }
  if(chosen.size||[...info.values()].some(r=>r.reference&&!files.some(f=>f.path===r.path)))throw Error('引用素材已变化，请重新选择');
  return {files,images};
}

export function prepareScope({ctx,body,media,intent,scene,request,change,scoped,prior,previous}){
  const {doc,id}=body;
  const sources=instanceScene(scene,doc.values).objects;
  const {files,images}=inputs(body,media,intent);
  const scope=resourceScope(doc,intent,files,body.resources,previous);
  if(intent.user.records.some(r=>r.field==='tracks'&&r.value==='keep'))
    scope.retainedTracks=previous?.layerIds??(previous?.scene?.objects??previous?.program?.objects??sources).map(n=>n.id);
  if(intent.strategy!=='project')scope.workspace.manifest.compositions=scope.workspace.manifest.compositions.filter(c=>c.id===id);
  if(scope.extraction||intent.user.records.some(r=>r.value==='exclude'&&conflict(intent,[JSON.stringify(previous?.program??{})]))||previous?.intent?.strategy!==undefined&&previous.intent.strategy!==intent.strategy||change.kind==='new'&&!ctx.resumeSource){
    previous=undefined;
    prior={};
  }
  if(intent.user.records.some(r=>r.value==='exclude')){
    // Old event names, conversation summaries and shots may reintroduce a
    // prohibited resource even after the catalog has been filtered.
    for(const key of ['previousShots','conversation','linked'])
      if(prior[key]&&conflict(intent,[JSON.stringify(prior[key])]))delete prior[key];
  }
  if(scope.extraction?.note)prior.reuseNotice=scope.extraction.note;
  if(ctx.images?.length)prior.currentFrame={frame:body.attachment?.at,image:images.push(...ctx.images)};
  // A generated drawing may implement colour entirely in its TSX module.
  // Keep its reviewed source tree only for a single unshared caller.
  const targetRow=sources.find(n=>n.id===change.target);
  const drawing=change.kind==='visual'&&!change.edits&&!change.window&&change.fields.every(k=>k.endsWith('color')||k.endsWith('tint'))&&
    !targetRow.props?.color&&!targetRow.props?.tint&&!targetRow.content?.color&&
    doc.manifest.agentComponents?.includes(targetRow.component)&&previous?.program&&previous.drawings?.['drawings/art.tsx'];
  if(drawing){
    const graph=layerGraph(scene,doc.values);
    const callers=graph.all.filter(n=>n.component===targetRow.component);
    if(callers.length!==1||callers[0].disabled||[callers[0],...graph.ancestors(callers[0])].some(n=>n.protect?.length))
      throw Error('绘制组件已锁定或被多个实例引用，请先创建独立组件 '+targetRow.id);
    prior={drawingTarget:targetRow.id};
  }else if(scoped&&previous?.drawings&&Object.keys(previous.drawings).length)previous=undefined;
  if(change.kind==='feedback'){
    previous=undefined;
    const targets=scene.timing?.events?.flatMap(e=>[e.result,...e.targets??[]].filter(Boolean))??[];
    prior={feedback:scene.objects.filter(n=>!n.audio&&!n.group&&(!targets.length||targets.includes(n.id)))
      .map(({id,name,component,effects,from,to})=>({id,name,component,effects,from,to}))};
  }
  if(change.kind==='structure'){
    previous=undefined;
    prior={structure:{...change,objects:scene.objects.filter(n=>change.ids.includes(n.id)||n.id===change.parent).map(({id,name,parentId,component})=>({id,name,parentId,component}))}};
  }
  if(change.kind==='operation'){
    previous=undefined;
    const base=scene.trackState?.origin?retime(scene,1,scene.trackState.detached??[]):scene;
    const event=base.timing.events.find(e=>e.id===change.event);
    const related=new Set([...event.sources,event.result,...event.targets]);
    const rows=new Map(base.objects.map(n=>[n.id,n]));
    for(const id of related){
      const parent=rows.get(id)?.parentId;
      if(parent)related.add(parent);
    }
    prior={operation:{...change,event,objects:base.objects.filter(n=>related.has(n.id))}};
  }
  // A reopened project may not have an earlier scene.json. Reconstruct a
  // minimal editable input from native layers, never from model assertions.
  if(change.edits){
    previous=undefined;
    prior={edits:change.edits,objects:sources.filter(n=>change.ids.includes(n.id))};
  }
  if(change.kind==='visual'&&!change.edits&&!previous?.program?.objects?.some(n=>n.id===change.target)){
    const objects=[];
    let node=targetRow;
    while(node){
      if(objects.length>=100)throw Error('父组关系循环或嵌套过深');
      const {id,name,component,group,size,pivot,from,to,parentId,props,content,family,role,keys,blendMode}=node;
      objects.unshift({id,name,component,group,size,pivot,from,to,parentId,props,content,family,role,keys,blendMode});
      node=sources.find(n=>n.id===parentId);
    }
    previous={program:{name:scene.id,objects}};
  }
  const localTarget=ctx.resumeSource||drawing||change.edits?undefined:change.kind==='visual'?previous.program.objects.find(n=>n.id===change.target):
    scoped?undefined:changeTarget(body.prompt,previous?.program);
  if(change.kind==='draft'&&!localTarget)throw Error('已保留原稿。找不到草稿目标，请核对图层 ID');
  const local=localTarget||scoped?localWorkspace({target:localTarget,prior,previous,drawing,scope,files,
    brief:request.prompt,id,manifest:doc.manifest,values:doc.values,request,change,requested:body.resources}):null;
  if(local){
    const filtered=[];
    for(const file of files)if(file.image){
      if(local.allowed.includes(file))
        file.image=filtered.push(images[file.image-1]);
      else delete file.image;
    }
    if(ctx.images?.length)prior.currentFrame={frame:body.attachment?.at,image:filtered.push(...ctx.images)};
    images.splice(0,images.length,...filtered);
  }
  return {files,images,scope,local,localTarget,drawing,prior,previous};
}
