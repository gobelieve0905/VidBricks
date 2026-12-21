// Offline first-request size only. Never start Pi or feed reference answers to a model.
import assert from 'node:assert/strict';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {schema} from '../src/schema.mjs';
import {check,request} from './corpus/suite.mjs';
import {edits} from './corpus/cases.mjs';

export async function sampleCost(project,fixture){
  const {dir,scene,generation}=fixture;
  const stats={generation:0,edit:0,local:0,planner:0,direct:0};
  for(const task of [null,...edits(project.id)]){
    const doc=task?fixture.doc:fixture.blank;
    const controller=new AbortController(),stop=Error('offline');
    const ctx={directory:dir,state:{job:{manifest:doc.manifest},registry:schema(doc.manifest)},
      signal:controller.signal,report(){},invoke:async({prompt})=>{
        const bytes=Buffer.byteLength(prompt);
        if(task){
          stats.edit+=bytes;
          stats[prompt.includes('"outline":')?'planner':'direct']++;
        }else stats.generation=bytes;
        controller.abort(stop);
        throw stop;
      }};
    try{
      if(!task){
        await studioAgent(ctx,{id:scene.id,doc,newVideo:true,prompt:generation.prompt,autoMedia:true,settings:generation.settings},generation.files,{});
        assert.fail('missing generation prompt');
      }
      const body=request(fixture,task);
      const result=await assistant(ctx,body);
      check(body,task,result);
      stats.local++;
    }catch(error){if(error!==stop)throw error;}
  }
  assert(stats.generation>0);
  assert.equal(stats.local+stats.planner+stats.direct,edits(project.id).length);
  return stats;
}
