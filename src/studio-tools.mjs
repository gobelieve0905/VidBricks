import fs from 'node:fs';
import {z} from 'zod';
import {liveTools,liveRead} from './live-production.mjs';
import {windowObservation,windowLocation,windowLayerTools,windowLayerReply} from './layer-tools.mjs';
import {observationTools} from './agent-observe.mjs';
import {guides,videoGuide} from './video-guide.mjs';
import {taskDescription,taskFields,studioTask} from './studio-task.mjs';
import {createToolRegistry,registerTool,describeTools as describeRegistryTools} from './agent-tool-registry.mjs';
import {projectViewDefinitions} from './agent-workspace-view.mjs';

// One catalog for the editor's current task and all clients of a running
// window. A task is already bound to a window and cannot confirm its own work.
export function studioTools({bound=false,pipeline=null}={}){
  const registry=createToolRegistry();
  const add=(name,description,fields,readOnly,method=name)=>{
    const {windowId,project,...rest}=fields;
    const schema=z.object(bound?rest:fields).strict();
    registerTool(registry,{name,method,description,schema,readOnly,autoApprove:true,
      surfaces:[bound?'task':'window'],permissions:[readOnly?'read':'write']});
  };
  if(!bound)add('studio_task',taskDescription,taskFields,false);
  add('studio_guide','Editing operations, coordinates, keyframes and component API.',{},true);
  add('video_guide','VidBricks creation skill and optional technical references.',
    {document:z.enum(Object.keys(guides)).optional()},true);
  for(const [method,[fields,description]] of Object.entries(windowLayerTools)){
    if(bound&&['apply','projects'].includes(method))continue;
    add('studio_'+method,description,fields,method!=='apply',method);
  }
  for(const [name,[description,fields]] of Object.entries(liveTools)){
    if(bound&&name==='video_apply')continue;
    const info=bound&&name==='video_discard'?'Discard the candidate. Work files and the original brief remain available during this task.':description;
    add(name,info,{...fields,...windowLocation,composition:z.string().optional()},liveRead(name));
  }
  for(const [name,{description,schema}] of Object.entries(observationTools)){
    add(name,description+' Use candidate to inspect a preview or original:true for the unmodified draft.',
      {...schema.shape,...windowObservation},true);
  }
  for(const [name,spec] of Object.entries(projectViewDefinitions))
    registerTool(registry,{name,description:spec.description,schema:bound?spec.schema:spec.schema.extend({project:z.string().optional()}),readOnly:spec.readOnly,
      surfaces:[bound?'task':'window','project'],permissions:['read']});
  Object.defineProperty(registry,'codeVideoPipeline',{value:pipeline,enumerable:false});
  return registry;
}
export function describeTools(registry){
  return describeRegistryTools(registry);
}
export function guide(name,args){
  if(name==='video_guide')return videoGuide(args.document??'skill');
  if(name==='studio_guide')return fs.readFileSync(new URL('../STUDIO-EDITING-V1.md',import.meta.url),'utf8');
}
export const windowTools=studioTools();
export async function callWindow(request,name,input={},signal){
  const spec=windowTools.get(name);
  if(!spec)throw Error('没有此窗口工具，请使用 vidbricks app tools');
  const args=spec.schema.parse(input);
  if(name==='studio_task')return studioTask(args,signal);
  const doc=guide(name,args);
  if(doc!==undefined)return {content:[{type:'text',text:doc}],details:{}};
  const data=await request(spec.method,args,signal);
  if(name.startsWith('project_'))return {details:data,content:[{type:'text',text:JSON.stringify(data)}]};
  if(name.startsWith('video_'))return data;
  if(spec.method==='layers'&&data.total===undefined&&(args.query||args.selectedOnly||args.offset!==undefined||args.limit!==undefined)){
    const query=args.query?.toLowerCase()??'',offset=args.offset??0;
    const rows=data.rows.filter(row=>(!args.selectedOnly||data.selection.includes(row.id))&&[row.name,row.id,row.component].some(v=>v?.toLowerCase().includes(query)));
    return windowLayerReply({...data,total:rows.length,offset,rows:rows.slice(offset,offset+(args.limit??50))});
  }
  return windowLayerReply(data);
}
