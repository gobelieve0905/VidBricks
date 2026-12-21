// Fixed offline probes. A real provider is never used by this runner.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {families,editProject,waveProject} from './corpus/ability-v4.mjs';
import {withProject,splits} from './corpus/suite.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {schema} from '../src/schema.mjs';
import {localTransforms} from '../edit-targets.mjs';
const split=process.argv[2]??'dev';
assert(splits.includes(split));
for(const k of ['id','brief','split','edit'])assert.equal(new Set(families.map(p=>p[k])).size,families.length);
const hash=createHash('sha256').update(JSON.stringify(families.map(p=>[p,editProject(p),waveProject(p)]))).digest('hex');
assert.equal(hash,readFileSync(new URL('corpus/v4.sha256',import.meta.url),'utf8').trim());
const ctx=(directory,doc,invoke)=>({directory,state:{job:{manifest:doc.manifest},registry:schema(doc.manifest)},
  invoke,report(){},signal:new AbortController().signal});
for(const p of families.filter(p=>p.split===split)){
  const [label,other]=p.siblings;
  const objects=[{id:'shadow',name:label+' · 阴影'},{id:'main',name:'主'+label},{id:'other',name:other}];
  assert(!localTransforms({objects,instruction:'只把'+label+'和'+other+'向右移动 6 像素',conversation:[],references:[],scope:{kind:'all'}}));
  await withProject(editProject(p),async({dir,doc,scene})=>{
    for(const fault of ['omitted','malformed','supplement']){
      let reads=0;
      const context=ctx(dir,doc,async({prompt})=>{
        const data=JSON.parse(prompt.split('\n').find(s=>s.startsWith('{"instruction"')));
        if(data.outline)return fault==='malformed'?'?':JSON.stringify({read:[p.expected[0][0]]});
        reads++;
        if(fault==='supplement'&&data.objects.length<scene.objects.length)return '{"needsContext":true}';
        const operations=p.expected.filter(([id])=>data.objects.some(o=>o.id===id)).map(([id,op,value])=>({id,op,value}));
        if(fault==='omitted'&&reads===1)operations.splice(1);
        return JSON.stringify({operations});
      });
      const r=await assistant(context,{action:'refine',doc,id:scene.id,frame:0,scope:{kind:'all'},prompt:p.edit});
      assert.deepEqual(new Set(r.affected),new Set(p.expected.map(([id])=>id)));
      assert(r.next);
    }
  });
  await withProject(waveProject(p),async({dir,scene,blank,generation})=>{
    for(const fault of ['undersampled','invalid']){
      const bad=structuredClone({objects:p.objects??waveProject(p).objects});
      for(const o of fault==='invalid'?bad.objects.slice(0,1):bad.objects)o.motion.steps=-1;
      const calls=[];
      const context=ctx(dir,blank,async({prompt})=>{
        const patch=prompt.includes('"repairTarget');
        calls.push(patch);
        if(calls.length===1)return JSON.stringify(bad);
        if(!patch)return JSON.stringify({objects:waveProject(p).objects});
        const fixes=bad.objects.map(({id})=>({id,changes:{motion:{steps:fault==='invalid'?0:32}}}));
        return JSON.stringify(fault==='invalid'?{delta:fixes[0]}:{deltas:fixes});
      });
      const r=await studioAgent(context,{doc:blank,id:scene.id,newVideo:true,prompt:generation.prompt,settings:generation.settings,autoMedia:true},generation.files,{});
      assert.deepEqual(calls,fault==='invalid'?[false,true,false]:[false,true]);
      for(const [i,o] of r.scene.objects.entries()){
        const y=o.keys.map(k=>k.y);
        assert(Math.max(...y)-Math.min(...y)>56);
        assert.equal(y.filter((v,j)=>v>y[j-1]&&v>y[j+1]).length,p.waves[i]);
      }
    }
  });
  console.log(split,p.id,'6 checks passed');
}
