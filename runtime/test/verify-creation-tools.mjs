// Offline extension integration. The subprocess gets a disposable home,
// one explicitly selected synthetic model, and a loopback-only SSE fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
const executable=process.argv[2];
assert(executable&&path.isAbsolute(executable));
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-rpc-')));
process.env.HOME=process.env.USERPROFILE=process.env.PI_CODING_AGENT_DIR=process.env.VIDBRICKS_HOME=root;
const {requestPiText,resolvePi}=await import('../../test/legacy/pi.mjs');
const steps=[
  ['video_task',{}],
  ['video_compute',{mode:'append',expression:'map(50,i=>({id:"bar-"+i,kind:"rectangle",size:[4,i+5]}))'}],
  ['video_context',{id:'bar-49',page:1}],
  ['video_patch',{patches:[{id:'bar-49',changes:{size:[8,11]}}]}],
  ['video_context',{id:'bar-49',page:1}]
];
const requests=[],events=[];
const server=http.createServer(async(req,res)=>{
  let data='';
  for await(const chunk of req)data+=chunk;
  const body=JSON.parse(data);
  const i=requests.push(body)-1;
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({
    id:'choice-'+i,created:100,model:'local-only',object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]
  })+'\n\n');
  const step=steps[i];
  send(step?{role:'assistant',tool_calls:[{index:0,id:'call_'+i,type:'function',
    function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'done'});
  send({},step?'tool_calls':'stop');
  res.end('data: [DONE]\n\n');
});
try{
  assert.equal(resolvePi(executable).source,'指定 Pi');
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  fs.writeFileSync(path.join(root,'models.json'),JSON.stringify({providers:{vbfixture:{
    api:'openai-completions',apiKey:'local-only',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',
    models:[{id:'local-only',name:'Local fixture',contextWindow:65536,maxTokens:8192}]
  }}}));
  fs.writeFileSync(path.join(root,'.task.json'),JSON.stringify({brief:'offline-brief'}));
  let wrote=false;
  await requestPiText({cwd:root,executable,model:'vbfixture/local-only',prompt:'offline',studio:true,
    signal:AbortSignal.timeout(30000),onWrite:()=>{wrote=true;},
    onModelEvent:event=>{if(event.type==='tool_execution_end')events.push(event);}});
  assert.equal(requests.length,steps.length+1);
  for(const [i,[name]] of steps.entries()){
    assert(requests[0].tools.some(t=>t.function.name===name),name);
    assert.equal(events[i].toolName,name);
    assert(!events[i].isError,events[i].result.content[0]?.text);
  }
  assert(wrote);
  for(const [i,s] of [[1,'offline-brief'],[3,'[4,54]'],[5,'[8,11]']])
    assert(JSON.stringify(requests[i].messages.at(-1)).includes(s),s);
  console.log('PASS isolated Pi task, compute, read, patch, re-read');
}finally{
  server.closeAllConnections();server.close();fs.rmSync(root,{recursive:true,force:true});
}
