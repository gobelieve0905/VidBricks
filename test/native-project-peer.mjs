// Offline native-protocol peer for the daemon tests. It uses only files below
// the isolated test home and calls the real per-turn bridge without a shell.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const dir=process.env.VB_TEST_PEER;
assert(path.isAbsolute(dir)&&path.basename(dir)==='offline');
const flags=process.argv.slice(2);
const option=name=>flags.includes(name)?flags[flags.indexOf(name)+1]:undefined;
const session=option('--session')??randomUUID();
assert(/^[a-f0-9-]{36}$/.test(session));
const file=path.join(dir,session+'.json');
const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{messages:[]};
const models=[{id:'test-model',provider:'fixture'},{id:'test-alternate',name:'Alternate',provider:'fixture'}];
const model=models.find(m=>option('--model')==='fixture/'+m.id||option('--model')===m.id)??state.model??models[0];
const send=data=>console.log(JSON.stringify(data));
const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
for await(const line of lines){
  const {type,id,message}=JSON.parse(line);
  send({type:'response',id,success:true,data:{sessionId:session,model,models,thinkingLevel:'off'}});
  if(type!=='prompt')continue;
  let answer='已准备修改。';
  state.model=model;
  state.messages.push({role:'user',content:message});
  fs.writeFileSync(file,JSON.stringify(state));
  fs.appendFileSync(path.join(dir,'requests.jsonl'),JSON.stringify({...state,model:model.id,flags})+'\n');
  if(/change-(alpha|beta)/.test(message)){
    const label=message.includes('change-alpha')?'Alpha':'Beta';
    fs.writeFileSync(path.join(dir,label),'running');
    const end=Date.now()+15000;
    while(!fs.existsSync(path.join(dir,label==='Alpha'?'Beta':'Alpha'))){
      assert(Date.now()<end,'两份工程应该可以同时工作');
      await delay(40);
    }
    const row=message.split('\n').findLast(s=>s.includes("vb.mjs' list"));
    const link=row.slice(0,row.indexOf("' list")).split(" '").at(-1).replaceAll("'\\''","'").replaceAll("''","'");
    assert(path.isAbsolute(link)&&path.basename(link)==='vb.mjs'&&path.basename(path.dirname(link)).startsWith('vidbricks-turn-'));
    const call=(name,params)=>execFileSync(process.execPath,[link,name,'-'],{input:JSON.stringify(params),encoding:'utf8'});
    call('project_read',{path:'title.txt'});
    call('project_replace',{path:'title.txt',before:'Original',after:label});
  }
  if(message.includes('approval-test')){
    const id=randomUUID();
    send({type:'extension_ui_request',id,method:'confirm',title:'Offline permission',message:'Local test only'});
    const reply=JSON.parse((await lines.next()).value);
    assert.equal(reply.id,id);
    assert.equal(reply.type,'extension_ui_response');
    answer=reply.confirmed?'approved':'denied';
  }
  if(message.includes('structured-title'))answer=JSON.stringify({operations:[{op:'text',id:'title',value:'AI Title'},{op:'move',id:'title',value:[20,0]}]});
  send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:answer}]}});
  send({type:'agent_settled'});
}
