// The Pi subprocess can only send this fixture to the local model named below.
import {copyStarter} from '../../test/starter-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {shellPath} from '../../scripts/render/prepare.mjs';
const executable=process.argv[2];
assert(executable&&path.isAbsolute(executable));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-selection-rpc-'));
process.env.VIDBRICKS_SHELL=shellPath();
process.env.HOME=process.env.USERPROFILE=process.env.PI_CODING_AGENT_DIR=process.env.VIDBRICKS_HOME=temp;
const directory=path.join(temp,'project');
const target='cards:a:tile',other='cards:b:tile';
const patch=opacity=>['video_patch',{patches:[{id:target,changes:{opacity}}]}];
const steps=[
  ['video_pick',{source:'original',frames:[19,25,40]}],
  ['video_workspace',{action:'capture',source:'draft',frame:25,path:'work/original.png',pin:true,maxEdge:300}],
  ['video_workspace',{action:'watch',frames:[20,31,39]}],
  ['video_run',{language:'javascript',source:'const doc=JSON.parse(await vb.readText("project/scene.json"));return doc.objects.map(row=>row.id)'}],
  patch(.95),['video_check',{frames:[20,25,40]}],
  patch(95),['video_workspace',{action:'unwatch'}],
  ['video_verify',{background:true,frames:[20,25,40]}],
  ['video_task',{section:'evidence'}],
  ['video_verify',{}],null,
  ['video_workspace',{action:'view',path:'work/original.png'}],patch(80),null
];
let i=0,ticket;
const traces=[];
const server=http.createServer(async(req,res)=>{
  let body='';
  for await(const chunk of req)body+=chunk;
  const query=JSON.parse(body),messages=query.messages;
  const last=messages.findLast(m=>m.role==='tool');
  const data=JSON.stringify(last?.content??'');
  const content=JSON.stringify(messages.slice(-3));
  traces.push({data:data.slice(0,600),images:content.match(/data:image/g)?.length??0,pin:content.includes('已固定的历史快照')});
  ticket??=data.match(/ticket[^a-f0-9]+([a-f0-9-]{36})/)?.[1];
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'msg'+i,object:'chat.completion.chunk',created:123456,model:'vb-local',choices:[{index:0,delta,finish_reason}]})+'\n\n');
  const step=steps[i++];
  if(step){
    const [name,args]=step;
    if(i===11)Object.assign(args,{ticket,waitMs:30000});
    if(i===7&&!data.includes('0.95%'))args.patches[0].changes.opacity=2;
    send({role:'assistant',tool_calls:[{index:0,id:'c'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    send({},'tool_calls');
  }else{
    send({role:'assistant',content:'已调整选区透明度'});send({},'stop');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  fs.writeFileSync(path.join(temp,'models.json'),JSON.stringify({providers:{vbtest:{api:'openai-completions',
    baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'local-only',
    models:[{id:'vb-local',name:'Fixture',input:['text','image'],contextWindow:100000,maxTokens:8192}]}}}));
  const {assistant}=await import('../../test/legacy/runtime/assistant.mjs');
  const {prepare}=await import('../host.mjs');
  const {describeScope}=await import('../src/guard.mjs');
  copyStarter(directory);
  const state=await prepare({directory}),{manifest,values}=state.job,id=manifest.compositions[0].id;
  const doc={manifest,values:{...values,positions:{'scene:title':[7,9]}}};
  const args={directory,executable,signal:AbortSignal.timeout(90000),state,
    report:e=>{if(e.phase==='request')assert.equal(e.model,'vbtest/vb-local');}};
  const request={action:'refine',id,session:randomUUID(),frame:25,scope:{kind:'range',targets:[target],from:20,to:40},
    model:'vbtest/vb-local',prompt:'只调整这个实例的透明度',doc};
  const first=await assistant(args,request);
  assert(ticket);
  assert(traces[5].images>=3);
  assert(traces[6].data.includes('0.95%'));
  assert(traces[10].pin&&traces[11].images>=3);
  const second=await assistant(args,{...request,doc:first.next,prompt:'再淡一些',conversation:[{prompt:request.prompt,result:first.summary}]});
  assert(traces[13].images>=1);
  const row=(d,k,f)=>describeScope(d.manifest.compositions[0],d.values,{ids:[k]},f)[0];
  for(let f=0;f<90;f++)for(const [d,alpha] of [[first.next,95],[second.next,80]]){
    assert.deepEqual(row(doc,other,f),row(d,other,f));
    if(f>=20&&f<40)assert.equal(row(d,target,f).opacity,alpha);
    else assert.deepEqual(row(d,target,f),row(doc,target,f));
  }
  assert.notEqual(first.compare[0].src,first.compare[1].src);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'))),manifest);
  assert.equal(steps.length,i);
  console.log('PASS Pi loopback: selection, original, watch, JS, feedback, correction, background, pinned image, follow-up, 90 frames');
}catch(error){console.error(traces);throw error;}
finally{server.closeAllConnections();server.close();fs.rmSync(temp,{recursive:true,force:true});}
