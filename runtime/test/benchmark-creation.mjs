import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {studioAgent} from '../studio-agent.mjs';
import {fixture,example} from './creation-case.mjs';

for(const old of [false,true]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-'));
  try{
    const body=fixture(directory,old);
    let previous;
    for(const mode of ['first','edit','repeat']){
      const start=performance.now();
      let retries=0,bytes=0,firstMs;
      const result=await studioAgent({directory,signal:AbortSignal.timeout(60000),state:{registry:new Map()},
        report:e=>{
          if(e.phase==='retry'){retries++;console.error(e.reason);}
          if(e.phase==='stagePreview')firstMs??=Math.round(performance.now()-start);
        },
        invoke:async({prompt,studio})=>{
          bytes+=Buffer.byteLength(prompt);
          const program=example(old);
          if(mode==='edit'&&studio)return JSON.stringify({delta:{id:'gel-23',changes:{size:[38,38]}}});
          return JSON.stringify(studio?program:{pass:true});
        }},{...body,prompt:mode==='edit'?'仅将 gel-23 宽高改成 38 像素':body.prompt},body.media,{},mode==='edit'?previous:undefined);
      if(mode==='first')previous=result;
      const scene=result.scene;
      assert.equal(result.report.layers,46);
      assert.equal(result.report.subjects,41);
      assert.equal(scene.timing.events[0].sources.length,5);
      assert.equal(scene.objects.find(n=>n.id==='sound').from,scene.timing.events[0].base);
      assert.equal(scene.objects.find(n=>n.id==='merged').effects?.[0]?.id,old?'vb-bounce':undefined);
      assert.equal(scene.objects.find(n=>n.id==='gel-23').size[0],mode==='edit'?38:36);
      const untouched=p=>p.scene.objects.filter(n=>n.id!=='gel-23');
      assert.deepEqual(untouched(result),untouched(previous));
      console.log({old,mode,layers:result.report.layers,retries,bytes,firstMs,totalMs:Math.round(performance.now()-start)});
    }
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
