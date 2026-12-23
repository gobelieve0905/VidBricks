import {readWorkspace} from './project-workspace.mjs';
import {hash} from './files.mjs';
import {isDeepStrictEqual} from 'node:util';
import {layerRequest,layerSnapshot} from './layer-api.mjs';
import {patch} from './changes.mjs';
import {layerGraph} from './layers.mjs';

// A protected background should not prevent editing every other layer.
// Compare effective rows as well as authored fields so removing an override,
// changing an ancestor, or moving a linked event cannot silently unlock it.
export function protectLayers(original,values,candidate,refined,atRegion=false){
  const guarded=r=>r?.locked||r?.protect?.length;
  const reject=()=>{throw Error('合成含锁定或受保护的内容，请用图层工具只修改未锁定的属性');};
  for(const scene of original.compositions){
    const id=scene.id,next=candidate.compositions.find(c=>c.id===id);
    if(!next)reject();
    const locks=doc=>doc.objects.map(r=>[r.id,r.locked,r.protect]).filter(([,l,p])=>l||p?.length);
    if(!isDeepStrictEqual(locks(scene),locks(next))||!isDeepStrictEqual(scene.translationLocks,next.translationLocks))reject();
    if(!scene.translationLocks?.length&&!scene.objects.some(guarded)&&
      !Object.values(values.layers?.[id]?.edits??{}).some(guarded))continue;
    if(!atRegion&&(scene.regions?.length||next.regions?.length)){
      const edges=new Set([0,...[...scene.regions??[],...next.regions??[]].flatMap(r=>[r.from,r.to])]);
      const active=(source,base,f)=>(source.regions??[]).reduce((v,r)=>f>=r.from&&f<r.to?patch(v,r.changes):v,base);
      for(const f of edges)protectLayers({...original,compositions:[scene]},active(scene,values,f),
        {...candidate,compositions:[next]},active(next,refined,f),true);
    }
    const environment=(m,s)=>[m.art,m.components,m.publicDir,s.width,s.height,s.fps,
      s.timing?.duration??s.duration,s.effectDefinitions,s.animationVersion,s.playback];
    if(!isDeepStrictEqual(environment(original,scene),environment(candidate,next)))reject();
    const a=layerGraph(scene,values),b=layerGraph(next,refined);
    const protectedIds=new Set(scene.translationLocks??[]);
    for(const node of a.all){
      const parents=a.ancestors(node);
      if(node.disabled||guarded(node)||parents.some(guarded)||protectedIds.has(node.id)){
        protectedIds.add(node.id);
        for(const p of parents)protectedIds.add(p.id);
      }
    }
    for(const key of protectedIds){
      const item=a.nodes.get(key),other=b.nodes.get(key);
      if(!item||!isDeepStrictEqual(item,other))reject();
      const deps=(c,v)=>[c.objects.find(n=>n.id===key),v.positions?.[key],v.scales?.[key],v.scalesX?.[key],v.scalesY?.[key],v.content?.[key],
        c.timing?.events?.filter(e=>e.id===item.eventId||e.sources?.includes(key)||e.targets?.includes(key))];
      if(!isDeepStrictEqual(deps(scene,values),deps(next,refined)))reject();
    }
  }
}

// Source proposals cannot prove how a drawing or asset affects locked layers.
// Structured layer edits have their own field-level validation in layerRequest.
export function externalEdits(root,workspace){
  const version=()=>[readWorkspace(root,'vidbricks-project.json'),readWorkspace(root,'vidbricks-refine.json')];
  let baseline,reviewed,selection;
  const revision=()=>hash(JSON.stringify(workspace.proposal()));
  function stage(change,raw,native){
    const [manifest,refine]=version();
    const stamp=hash(JSON.stringify([manifest,refine]));
    if(workspace.proposal().length&&baseline&&baseline!==stamp)throw Error('工程已变化，请重新读取并生成提案');
    if(raw&&selection)throw Error('当前提案限定了精修范围，请使用 video_edit_layers，或先应用或丢弃本次提案');
    if(raw&&manifest){
      const doc=JSON.parse(manifest),values=JSON.parse(refine??'{}');
      const protectedRow=row=>row?.locked||row?.protect?.length;
      const guarded=doc.compositions?.some(scene=>scene.translationLocks?.length||scene.objects?.some(protectedRow)||
        Object.values(values.layers?.[scene.id]?.edits??{}).some(protectedRow));
      if(native)protectLayers(doc,values,native.manifest,native.values);
      else if(guarded)throw Error('工程含锁定或受保护图层，无法验证源码覆盖范围。请用 video_edit_layers 或在副本中修改并复验');
    }
    const result=change();
    baseline=stamp;reviewed=undefined;
    return result;
  }
  function layers(request){
    if(!request.operations&&!request.action&&!request.layers)throw Error('缺少修改指令');
    const id=request.composition??JSON.parse(workspace.read('vidbricks-project.json')).compositions[0].id;
    if(selection&&(id!==selection.id||request.scope&&
      ![selection.initial,selection.scope].some(scope=>isDeepStrictEqual(scope,request.scope))))
      throw Error('追改不能更换精修范围，请先应用或丢弃本次提案');
    const args={...request,composition:id,scope:selection?.scope??request.scope};
    const result=stage(()=>layerRequest(root,args,workspace));
    if(!result.pending)selection=undefined;
    else if(result.scope&&(result.scope.kind!=='all'||result.scope.targets))
      selection={id,scope:result.scope,initial:selection?.initial??request.scope};
    return {...result,composition:id,revision:layerSnapshot(root,{composition:id},workspace).revision};
  }
  function review(){return reviewed=revision();}
  function assertReviewed(expected){
    if(baseline&&hash(JSON.stringify(version()))!==baseline)throw Error('工程已变化，请重新读取并生成提案');
    if(!reviewed||reviewed!==revision()||expected&&expected!==reviewed)throw Error('提案未预览或已变化，请用 video_proposal 重新预览');
  }
  function apply(expected){
    if(baseline&&hash(JSON.stringify(version()))!==baseline)throw Error('工程已变化，请重新读取并生成提案');
    assertReviewed(expected);
    const applied=workspace.apply();
    baseline=reviewed=selection=undefined;
    return applied;
  }
  return {stage,layers,apply,review,assertReviewed,revision,discard(){baseline=reviewed=selection=undefined;return workspace.discard();}};
}
