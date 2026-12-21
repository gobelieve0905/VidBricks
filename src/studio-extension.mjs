import {z} from 'zod';
import {studioRequest} from './app-plugin.mjs';
import {windowTools,callWindow} from './studio-tools.mjs';

// Optional tool registration in a user's existing client. No model hooks.
export default function setup(client){
  for(const [name,{description,schema}] of windowTools){
    const parameters=z.toJSONSchema(schema,{target:'draft-7',io:'input'});
    delete parameters.$schema;
    client.registerTool({name,label:'VidBricks · '+name,parameters,description,
      execute:(_,args,signal)=>callWindow(studioRequest,name,args,signal)});
  }
}
