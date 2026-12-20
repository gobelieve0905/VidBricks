// Transport-independent schema. Both Pi and MCP call the same implementation.
import {z} from 'zod';

const index=z.number().int().nonnegative(), positive=index.positive();
const common={composition:z.string().optional(),asset:z.string().min(1).optional(),layer:z.string().optional(),
  fps:z.number().positive().max(1000).optional(),from:index.optional(),to:positive.optional()};
export const observationTools={
  video_frames:{schema:z.object({...common,frames:z.array(index).min(1).optional(),seconds:z.array(z.number().nonnegative()).min(1).optional(),
    step:positive.optional(),event:z.string().optional(),offsets:z.array(z.number().int()).min(1).optional(),
    crop:z.object({x:index,y:index,width:positive,height:positive}).optional(),maxEdge:positive.optional(),offset:index.optional()}),
    description:'See any frames of the current composition or an allowed asset path. Use frames:[105], seconds:[1.2,3], from/to (exclusive) with step, or event ID with offsets. Select layer to isolate. Default original pixels, optional crop before maxEdge scaling. MP4 uses presentation order when available; otherwise project fps. Set fps to override, or seconds for timestamps. No selector gives overview and duration. Continue with offset=next. Read-only, independent of validation.'},
  video_audio:{schema:z.object({...common,wav:z.boolean().optional()}),
    description:'Measure actual per-frame stereo peak, RMS and clipping of the mix, solo layer or project audio/video asset over [from,to). Continue at next. MCP supports wav:true to hear a clip. Measurements alone cannot establish listening quality.'}
};
export function registerObservationTools(pi,run,extra={}){
  for(const [name,{schema,description}] of Object.entries(observationTools)){
    const shape=schema.extend(extra).strict();
    const parameters=z.toJSONSchema(shape,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,description,parameters,execute:(_,args,signal)=>run(name,shape.parse(args),signal)});
  }
}
export async function observe(root,name,args,signal,options){
  const spec=observationTools[name];
  const {observeProject}=await import('../runtime/observations.mjs');
  return observeProject(root,name,spec.schema.strict().parse(args),signal,options);
}
