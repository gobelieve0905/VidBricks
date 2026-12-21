// Legacy regression fixture only. Excluded from the application and npm package.
import {mediaContext} from './media-context.mjs';
import {toolGuard} from './tool-guard.mjs';
// A Responses provider can promote optional fields to required when strict
// is omitted. Set it on our own function tools at the serialization boundary.
// Do not edit provider settings, grammar tools, MCP definitions or messages.
export function piTransport(client,media={}) {
  const names=new Set(),guard=toolGuard({author:process.env.VIDBRICKS_AUTHOR==='1'});
  // Host-side cancellation alone races Pi starting its next HTTP request.
  // Stop the active turn here as well, before control returns to its loop.
  client.on?.('agent_start',()=>{guard.reset();});
  client.on?.('tool_result',(event,ctx)=>{
    if(names.has(event.toolName)&&guard({...event,type:'tool_execution_end',args:event.input,result:event})?.stop)
      ctx.abort();
  });
  client.on?.('before_provider_request',({payload},ctx)=>{
    if(!payload)return;
    const view=mediaContext(payload,undefined,media.pins?.(),undefined,ctx?.model?.api);
    media.last={held:view.held,omitted:view.omitted,images:view.images,deferred:view.deferred,bytes:view.bytes};
    if(process.env.VIDBRICKS_PIPE==='1')process.stderr.write('\nVB_MEDIA '+[view.images??0,view.deferred??0,view.bytes??0].join(' ')+'\n');
    payload=view.payload;
    if(!Array.isArray(payload.input)||!Array.isArray(payload.tools))return payload;
    return {...payload,tools:payload.tools.map(tool=>
      tool.type==='function'&&names.has(tool.name)&&tool.strict==null?{...tool,strict:false}:tool)};
  });
  return {registerTool(tool){
    names.add(tool.name);
    return client.registerTool(tool);
  }};
}
