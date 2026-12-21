// Offline fault injection. The answer key never goes to a provider.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {schema} from '../src/schema.mjs';
import {projects} from './corpus/projects.mjs';
import {config,splits,withProject} from './corpus/suite.mjs';
import {generationV2} from './corpus/generation-v2.mjs';

const split=process.argv[2]??'dev';
assert(splits.includes(split));
const all=[...projects,...generationV2];
for(const key of ['id','brief'])assert.equal(new Set(all.map(p=>p[key])).size,all.length);
const digest=createHash('sha256').update(JSON.stringify(generationV2.map(p=>[p,config(p)]))).digest('hex');
assert.equal(digest,readFileSync(new URL('./corpus/v2.sha256',import.meta.url),'utf8').trim());
for(const p of generationV2.filter(p=>p.split===split)){
  await withProject(p,async({dir,blank,scene,generation})=>{
    const program={objects:p.objects};
    const target=p.objects.find(o=>o.motion);
    const invalid=structuredClone(program);
    const broken=invalid.objects.find(o=>o.id===target.id);
    const timing=generation.files.length>0||target.from!=null;
    if(timing)broken.from=-1;
    else broken.motion.steps=-1;
    const changes=timing?{from:target.from??0}:{motion:{steps:32}};
    const attempts=[];
    const invoke=async({prompt})=>{
      const partial=prompt.includes('repairTarget');
      const reply=!attempts.length?invalid:partial?{delta:{id:target.id,changes}}:program;
      const text=JSON.stringify(reply);
      attempts.push({partial,input:Buffer.byteLength(prompt),output:Buffer.byteLength(text)});
      return text;
    };
    const result=await studioAgent({directory:dir,state:{job:{manifest:blank.manifest},registry:schema(blank.manifest)},
      signal:new AbortController().signal,report(){},invoke},
      {id:scene.id,doc:blank,newVideo:true,prompt:p.brief,settings:generation.settings,autoMedia:true},generation.files,{});
    assert.equal(attempts.length,2);
    assert.deepEqual(result.scene.objects,scene.objects);
    console.log(JSON.stringify({id:p.id,fault:timing?'timing':'motion',attempts}));
  });
}
