// Pass an installed Pi CLI path. Only the loopback provider below receives prompts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const executable=process.argv[2];
assert(executable&&path.isAbsolute(executable),'Provide an absolute Pi executable path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-pi-live-'));
process.env.HOME=process.env.USERPROFILE=process.env.PI_CODING_AGENT_DIR=process.env.VIDBRICKS_HOME=temp;
const {requestPiText}=await import('../../test/legacy/pi.mjs');
const queries=[];
let send,closed=0;
const server=http.createServer(async(req,res)=>{
  let body='';
  for await(const chunk of req)body+=chunk;
  queries.push(JSON.parse(body).messages);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const write=(content,finish_reason=null)=>res.write('data: '+JSON.stringify({
    id:'a'+queries.length,object:'chat.completion.chunk',created:123456,model:'vb-local',
    choices:[{index:0,delta:{role:'assistant',content},finish_reason}]
  })+'\n\n');
  if(queries.length<3){
    // No natural turn end. Ordinary queued messages would wait indefinitely.
    res.on('close',()=>{closed++;});
    write('{"partial":');
    return;
  }
  write('{"result":"final"}');write('','stop');res.end('data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  fs.writeFileSync(path.join(temp,'models.json'),JSON.stringify({providers:{vbtest:{
    api:'openai-completions',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'local-only',
    models:[{id:'vb-local',name:'Fixture',reasoning:false,contextWindow:64000,maxTokens:8192}]
  }}}));
  const value=await requestPiText({cwd:temp,executable,model:'vbtest/vb-local',prompt:'TEST_BRIEF',
    signal:AbortSignal.timeout(20000),onSteer:fn=>{send=fn;},report:event=>{
      if(event.phase==='receiving'&&queries.length<3)send('TEST_ADJUST_'+queries.length);
    }});
  assert.equal(value,'{"result":"final"}');
  for(const fragment of ['TEST_BRIEF','TEST_ADJUST_1','TEST_ADJUST_2'])
    assert(JSON.stringify(queries.at(-1)).includes(fragment),fragment);
  assert.equal(closed,2);
  console.log('PASS real Pi, two immediate interruptions, full context preserved');
}finally{
  server.closeAllConnections();server.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
