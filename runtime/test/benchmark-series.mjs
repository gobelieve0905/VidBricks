// Offline representation and fault tests only. No fallback to provider APIs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileScene} from '../agent-scene.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {schema} from '../src/schema.mjs';
import {projects} from './corpus/projects.mjs';
import {splits,withProject} from './corpus/suite.mjs';
import {generationV2} from './corpus/generation-v2.mjs';
import {designs,seriesCase} from './corpus/series-v3.mjs';

const legacy=process.argv.includes('--legacy');
const split=process.argv[2]??'dev';
assert(splits.includes(split));
const cases=designs.map(seriesCase),all=[...projects,...generationV2,...cases];
for(const field of ['id','brief'])assert.equal(new Set(all.map(p=>p[field])).size,all.length);
assert.equal(createHash('sha256').update(JSON.stringify(cases)).digest('hex'),
  readFileSync(new URL('corpus/v3.sha256',import.meta.url),'utf8').trim());
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
for(const p of cases.filter(p=>p.split===split)){
  await withProject(p,async({dir,blank,scene,generation})=>{
    const full={objects:p.objects};
    if(!legacy){
      const compact=compileScene(structuredClone(p.compact),{settings:p.settings,id:scene.id,brief:'',files:[]}).scene;
      assert.deepEqual(compact.objects,scene.objects);
    }
    const broken=structuredClone(full);
    broken.objects[1].from=-1;
    broken.objects[2].to=p.settings.seconds*p.settings.fps+1;
    const attempts=[];
    const invoke=async({prompt})=>{
      const batch=prompt.includes('"repairTargets"');
      const one=prompt.includes('"repairTarget"');
      const deltas=[{id:p.objects[1].id,changes:{from:0}},{id:p.objects[2].id,changes:{to:p.settings.seconds*p.settings.fps}}];
      const reply=!attempts.length?broken:batch?{deltas}:one?{delta:deltas[0]}:full;
      attempts.push({batch,one,input:Buffer.byteLength(prompt),output:bytes(reply)});
      return JSON.stringify(reply);
    };
    const result=await studioAgent({directory:dir,state:{job:{manifest:blank.manifest},registry:schema(blank.manifest)},
      signal:new AbortController().signal,report(){},invoke},
      {id:scene.id,doc:blank,newVideo:true,prompt:p.brief,settings:generation.settings,autoMedia:true},generation.files,{});
    assert.deepEqual(result.scene.objects,scene.objects);
    assert.equal(attempts.length,legacy?3:2);
    assert.equal(attempts[1].batch,!legacy);
    console.log(JSON.stringify({id:p.id,full:bytes(full),compact:legacy?null:bytes(p.compact),attempts}));
  }).catch(error=>{
    console.error(JSON.stringify({id:p.id,error:error.message}));
    process.exitCode=1;
  });
}
