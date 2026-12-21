import {z} from 'zod';
import {nativeTools,nativeTool} from '../../src/native-tools.mjs';

export function registerNative(pi,root,workspace,stage,ledger){
  for(const [name,[description,shape]] of Object.entries(nativeTools)){
    const schema=z.object(shape),parameters=z.toJSONSchema(schema,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,parameters,description,paged:true,execute:(_,args,signal)=>nativeTool(root,workspace,stage,name,schema.parse(args),signal,'generate',ledger)});
  }
}
