// Opt in explicitly. Only synthetic project media may enter these requests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {modelUsage} from '../../src/model-usage.mjs';
import {requestPiText} from '../../src/pi.mjs';
import {studioAgent} from '../studio-agent.mjs';
import {checkCreation,checkOriginal} from './live-criteria.mjs';
import {captureBaseline} from '../creation-baseline.mjs';
import assert from 'node:assert/strict';
import {fixture} from './creation-case.mjs';

if(process.argv[2]!=='--live')throw Error('真实对照会使用模型额度，请显式传入 --live');
for(const model of ['openai-codex/gpt-5.6-luna','openai-codex/gpt-6.2-sol']){
  const rows=[];
  for(const old of [false,true]){
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-live-case-'));
    const meter=modelUsage();
    let pass=false,failure,actual;
    const signal=AbortSignal.timeout(180000);
    try{
      const body=fixture(directory,old);
      const base=captureBaseline(directory,body,body.media);
      const result=await studioAgent({directory,thinking:'low',signal,state:{registry:new Map()},
        invoke:meter.wrap(requestPiText),report:e=>{
          meter.observe(e);
          if(e.phase==='request'){actual=e.model;assert.equal(actual,model);}
        }},{...body,model},body.media,{});
      assert.equal(actual,model);
      checkOriginal(directory,base,body);
      checkCreation(result,old,base.doc.values);
      pass=true;
    }catch(error){
      failure=signal.aborted?'timeout':/模型请求失败|登录|额度/.test(error.message)?'provider':'validation';
    }finally{fs.rmSync(directory,{recursive:true,force:true});}
    rows.push({old,actual,pass,visual:pass?'review':undefined,failure,...meter.snapshot()});
    console.log(JSON.stringify({model,...rows.at(-1)}));
  }
  const total=k=>rows.some(r=>r[k]==null)?null:rows.reduce((n,r)=>n+r[k],0);
  const available=rows.every(r=>r.failure!=='provider'&&r.actual===model);
  console.log({model,firstPass:available?rows.filter(r=>r.pass&&!r.retries).length/rows.length:null,
    retries:total('retries'),costUSD:total('costUSD')});
}
