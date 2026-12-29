import {hash,listSource,projectText,readJson,saveJson,sourceText} from './files.mjs';
import {readWorkspace,createWorkspace} from './project-workspace.mjs';
import {readRefinement} from './refine-store.mjs';
import {bindingPath} from './agent-sessions.mjs';
import {createWithAgent,withAgentTools} from './agent-task.mjs';
import {transferSounds,withSoundTickets} from '../runtime/staged-sound.mjs';
import {persistAssets} from '../runtime/version-restore.mjs';
import {inCopy} from '../runtime/trial.mjs';
import {checkDrawings} from './check-drawings.mjs';
import {createTurnContext} from './turn-context.mjs';
import {createToolRegistry,registerSourceOnlyTools,describeTools} from './agent-tool-registry.mjs';

// Source-only legacy projects have no composition snapshot. Keep their
// compare-and-swap proposal operations independent of the selected client.
export function sourceOnlyTools(){
  return registerSourceOnlyTools(createToolRegistry());
}

function legacySources(root,file,context){
  const baseline=new Map();
  const registry=sourceOnlyTools();
  const catalog=describeTools(registry);
  const reply=text=>({content:[{type:'text',text}]});
  return {context,catalog,execute(name,args){
    const data=registry.get(name)?.schema.parse(args);
    if(!data)throw Error('未知项目工具');
    if(name==='project_list')return reply(listSource(root,data.directory));
    const {path,before,after}=data;
    const changes=readJson(file),prior=changes.find(c=>c.name===path),source=sourceText(root,path);
    if(name==='project_read'){
      baseline.set(path,source);
      return reply(prior?.after??source??'File does not exist.');
    }
    if(prior?prior.before!==source:source!==null&&baseline.get(path)!==source)throw Error('请先重新读取文件');
    const current=prior?.after??source;
    let next=after;
    if(current!==null||before!==''){
      const offset=current?.indexOf(before)??-1;
      if(!before||offset<0||current.indexOf(before,offset+1)!==-1)throw Error('请提供唯一匹配的原文');
      next=current.slice(0,offset)+after+current.slice(offset+before.length);
    }
    if(Buffer.byteLength(next)>256000||next.includes('\0'))throw Error('文件超过源码大小限制');
    const rest=changes.filter(c=>c.name!==path);
    if(source!==next)rest.push({name:path,before:source,after:next});
    saveJson(file,rest);
    return reply('Staged '+path);
  }};
}
export function projectComposition(root,context,source=readWorkspace(root,'vidbricks-project.json')){
  const manifest=source&&JSON.parse(source);
  if(manifest?.runtimeVersion!==1)return 'source';
  const id=context.composition??(manifest.compositions.length===1?manifest.compositions[0].id:undefined);
  if(!id||!manifest.compositions.some(c=>c.id===id))throw Error('请指定有效的合成');
  return id;
}
const projectFile='vidbricks-project.json',refineFile='vidbricks-refine.json';
export function projectBase(root){
  const source=readWorkspace(root,projectFile),original=readWorkspace(root,refineFile);
  return {source,original,manifest:source&&JSON.parse(source),values:readRefinement(root)?.values};
}
export async function stageProjectDraft(root,file,base,draft,signal){
  const {next,plan,sources}=draft;
  if(!next||draft.previewOnly)return;
  if(sources?.size)await inCopy(root,next,checkDrawings,[],sources,plan?.sounds);
  signal.throwIfAborted();
  const {source,original,manifest,values}=base;
  if(source!==readWorkspace(root,projectFile)||original!==readWorkspace(root,refineFile))
    throw Error('原稿已变化，请重新检查');
  const workspace=createWorkspace(root);
  for(const [name,content] of sources??[])workspace.stage(name,content);
  if(JSON.stringify(next.manifest)!==JSON.stringify(manifest))workspace.stage(projectFile,projectText(next.manifest));
  if(JSON.stringify(next.values)!==JSON.stringify(values))workspace.stage(refineFile,projectText(next.values));
  // Unchanged inputs also participate in the compare-and-swap check. A stale
  // refinement must never be applied to a different scene or vice versa.
  const changes=workspace.proposal();
  const guards=[projectFile,refineFile].filter(name=>!changes.some(c=>c.name===name))
    .map(name=>({name,digest:hash(JSON.stringify(readWorkspace(root,name)))}));
  const packet=transferSounds(root,next,changes.length?plan?.sounds:undefined);
  try{saveJson(file,{changes,guards,sounds:packet.tickets});}
  catch(error){packet.release();throw error;}
}
export function readProposal(file){
  const saved=readJson(file);
  // Existing source-only and older persisted proposals are plain arrays.
  return Array.isArray(saved)?{changes:saved}:saved;
}
export function commitProjectDraft(root,file,reverse,update){
  const {changes,guards=[],sounds}=readProposal(file);
  for(const {name,digest} of guards)if(hash(JSON.stringify(readWorkspace(root,name)))!==digest)
    throw Error('原稿已变化，请重新预览 '+name);
  const workspace=createWorkspace(root);
  const apply=back=>workspace.commit(back?changes.map(({name,before,after})=>({name,before:after,after:before})):changes);
  const commit=()=>{
    apply(reverse);
    try{return update();}
    catch(error){apply(!reverse);throw error;}
  };
  // Undo returns the document to its prior state. Never remove an imported
  // asset that another document, version or client may now refer to.
  if(reverse||!sounds?.length)return commit();
  const after=name=>JSON.parse(changes.find(c=>c.name===name)?.after??readWorkspace(root,name));
  const manifest=after(projectFile),values=after(refineFile);
  return withSoundTickets(root,manifest,sounds,()=>persistAssets(root,manifest,values,commit));
}
export async function projectTask(options,file,context){
  const root=options.cwd;
  const projectId=context?.projectId??options.projectId;
  const source=readWorkspace(root,projectFile);
  if(context?.freeCreation===true&&(!source||JSON.parse(source).runtimeVersion!==1))
    return createWithAgent({...options,projectId,freeCreation:true,standaloneCreation:true},
      {standalone:true,context,references:(context.references??[]).map(value=>
        typeof value==='string'?value:value?.path).filter(value=>typeof value==='string'&&value)});
  if(!source||JSON.parse(source).runtimeVersion!==1)
    return withAgentTools({...options,composition:'source',projectId},legacySources(root,file,
      createTurnContext({...context,projectId,composition:'source'})));
  const id=projectComposition(root,context,source);
  const base=projectBase(root);
  const scope=context.scope??(context.selection?.length?{kind:'selection',ids:context.selection}:undefined);
  const result=await createWithAgent({...options,composition:id,projectId},{id,projectId,doc:{manifest:base.manifest,values:base.values},
    workspaceFile:options.chat?bindingPath(root,id,options.chat)+'.work':undefined,
    scope,selection:context.selection,frame:context.frame,mentions:context.mentions,
    references:context.references,required:context.required,excluded:context.excluded,referenceOnly:context.referenceOnly,settings:context.settings,reviewProfile:context.reviewProfile,
    readOnly:context.mode==='consult',permissionProfile:context.permissionProfile,autoSound:context.autoSound,
    freeCreation:context.freeCreation===true,decompositionLevel:context.decompositionLevel,
    decompositionSourceMode:context.decompositionSourceMode,codeSource:context.codeSource,
    codeSourceAvailable:context.codeSourceAvailable});
  await stageProjectDraft(root,file,base,result.draft,options.signal);
  return result;
}
