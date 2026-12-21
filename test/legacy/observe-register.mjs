import {z} from 'zod';
import {observationTools,observationQuery} from '../../src/agent-observe.mjs';

export function registerObservationTools(pi,run,extra={}){
  for(const [name,{schema,description}] of Object.entries(observationTools)){
    const shape=schema.extend(extra).strict();
    const parameters=z.toJSONSchema(shape,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,description,parameters,execute:(_,args,signal)=>run(name,observationQuery(name,shape.parse(args)),signal)});
  }
}
