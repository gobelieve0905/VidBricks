// Opt-in only. One synthetic project, one turn in the named native client.
// Obtain specific authorization for its current account, model and cost first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {agentCatalog} from '../../src/agent-catalog.mjs';
import {createWithAgent} from '../../src/agent-task.mjs';
import {checkOriginal} from './live-criteria.mjs';
import {captureBaseline} from '../creation-baseline.mjs';
import {fixture} from './creation-case.mjs';

const [flag,agent,scenario,...unexpected]=process.argv.slice(2);
if(flag!=='--live'||!agent||agent==='external'||!['fresh','existing'].includes(scenario)||unexpected.length)
  throw Error('真实任务会消耗所选客户端额度。取得当次授权后，显式指定 --live <agent-id> fresh 或 existing');
const entry=agentCatalog().resolve(agent);
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-live-case-'));
const controller=new AbortController();
const stop=()=>controller.abort();
process.once('SIGINT',stop);
try{
  const body=fixture(directory,scenario==='existing');
  const base=captureBaseline(directory,body,body.media);
  const report=e=>{
    if(e.phase==='request')console.log(JSON.stringify({agent,model:e.model,thinking:e.thinking}));
  };
  const result=await createWithAgent({cwd:directory,agent,agentIdentity:entry.identity,prompt:body.prompt,
    signal:controller.signal,report},{id:body.id,doc:body.doc,settings:body.settings});
  checkOriginal(directory,base,body);
  const scene=result.draft.next?.manifest.compositions.find(c=>c.id===body.id);
  console.log(JSON.stringify({agent,scenario,layers:scene?.objects.length,usage:result.usage,
    evidence:result.draft.metrics,verified:result.draft.checked,proposal:!!scene}));
}finally{
  process.removeListener('SIGINT',stop);
  fs.rmSync(directory,{recursive:true,force:true});
}
