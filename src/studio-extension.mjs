import {piTransport} from './agent-wire.mjs';
import {liveTools} from './live-production.mjs';
import {guides,videoGuide} from './video-guide.mjs';
import {registerObservationTools} from './agent-observe.mjs';
import {z} from 'zod';
import {Type} from 'typebox';
import {studioRequest} from './app-plugin.mjs';
export default function setup(client){
  const pi=piTransport(client);
  pi.registerTool({name:'studio_guide',label:'VidBricks · editing guide',parameters:Type.Object({}),description:'Read shared fine-edit operations, constraints, keyframe and hierarchy rules, with examples.',execute:async()=>({content:[{type:'text',text:await import('node:fs/promises').then(fs=>fs.readFile(new URL('../STUDIO-EDITING-V1.md',import.meta.url),'utf8'))}],details:{}})});
  pi.registerTool({name:'video_guide',label:'VidBricks · production guide',description:'Read the production skill or a chapter.',
    parameters:Type.Object({document:Type.Optional(Type.Union(Object.keys(guides).map(k=>Type.Literal(k))))}),
    execute:async(_,{document='skill'})=>({content:[{type:'text',text:videoGuide(document)}],details:{}})});
  registerObservationTools(pi,(name,args,signal)=>studioRequest(name,{...args,...(name==='video_audio'?{wav:false}:{})},signal),{project:z.string(),windowId:z.string().optional()});
  for(const [name,[description,shape]] of Object.entries(liveTools)){
    const parameters=z.toJSONSchema(z.object({...shape,composition:z.string().optional(),project:z.string(),windowId:z.string().optional()}),{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,description,parameters,execute:(_,args,signal)=>studioRequest(name,args,signal)});
  }
  const selector={project:Type.String(),windowId:Type.Optional(Type.String()),composition:Type.Optional(Type.String()),frame:Type.Optional(Type.Integer())};
  for(const method of ['projects','layers','preview','apply']){
    const fields=method==='projects'?{}:method==='layers'?{...selector,
      summary:Type.Optional(Type.Boolean()),selectedOnly:Type.Optional(Type.Boolean()),
      query:Type.Optional(Type.String({maxLength:200})),offset:Type.Optional(Type.Integer({minimum:0})),
      limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}:{...selector,changesOnly:Type.Optional(Type.Boolean()),revision:Type.String(),action:Type.Optional(Type.String()),ids:Type.Optional(Type.Array(Type.String())),target:Type.Optional(Type.String()),inheritTime:Type.Optional(Type.Boolean()),operations:Type.Optional(Type.Array(Type.Object({op:Type.String(),id:Type.String(),value:Type.Unknown()})))};
    pi.registerTool({name:'studio_'+method,label:'VidBricks · '+method,parameters:Type.Object(fields),description:{projects:'List open VidBricks projects and windows.',layers:'Read live draft layers, revision and selection. Use summary:true for discovery, query or selectedOnly for details.',preview:'Preview layer operations or front/back/up/down/inside/out/above/below/group/delete without writing. Use changesOnly:true for changed rows.',apply:'After user confirmation, apply the reviewed operations to that VidBricks draft. Does not save files.'}[method],execute:async(_,args)=>({content:[{type:'text',text:JSON.stringify(await studioRequest(method,args))}],details:{}})});
  }
}
