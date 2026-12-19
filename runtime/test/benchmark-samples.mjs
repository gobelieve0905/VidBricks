// Offline validation of the references, never a model score.
import assert from 'node:assert/strict';
import {projects} from './corpus/projects.mjs';
import {edits} from './corpus/cases.mjs';
import {inventory,splits,request,check,withProject} from './corpus/suite.mjs';
import fs from 'node:fs';
const split=process.argv[2]??'dev';
assert(splits.includes(split),'dev | validation | holdout');
assert.deepEqual(inventory(),JSON.parse(fs.readFileSync(new URL('corpus/v1.json',import.meta.url))));
for(const project of projects.filter(p=>p.split===split)){
  await withProject(project,async fixture=>{
    if(process.argv.includes('--render')){
      const {sampleDocument}=await import('../trial.mjs');
      const {dir,doc,scene}=fixture;
      const duration=scene.duration??scene.timing.duration;const frames=[0,Math.floor(duration/2),duration-1];
      const images=await sampleDocument(dir,doc,scene.id,frames,new AbortController().signal);
      assert.deepEqual(images.map(i=>i.frame),frames);
      assert(images.every(i=>i.src.startsWith('data:image/png;base64,iVBOR')));
    }
    if(process.argv.includes('--cost')){
      const {sampleCost}=await import('./sample-cost.mjs');
      console.log(project.id,JSON.stringify(await sampleCost(project,fixture)));
    }
    for(const task of edits(project.id)){
      try{
        check(request(fixture,task),task,task.clarify?{reason:'请明确修改目标或具体要求'}:{operations:task.operations});
      }catch(error){console.error(task.id,error.message.slice(0,180));process.exitCode=1;}
    }
    console.log(split,project.id,fixture.scene.objects.length,'layers');
  });
}
