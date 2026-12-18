import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {studioAgent} from '../studio-agent.mjs';
import {fixture,example,revisionCase} from './creation-case.mjs';
import {modelUsage} from '../../src/model-usage.mjs';
import {editLayers} from '../../src/layers.mjs';
import {saveJson} from '../../src/files.mjs';
import {replaceScene} from '../src/story.mjs';

function response(mode,old){
  if(mode==='edit')return {delta:{id:'gel-23',changes:{size:[38,38]}}};
  if(mode==='rebuild')return {name:'穿环',objects:[
    {id:'ring',kind:'text',text:'◎',size:[120,120],fontSize:90,color:'#44ffbb'},
    {id:'dart',kind:'ellipse',size:[42,42],props:{tint:'#ffa512'},motion:{x:'-210+420*t'},...(old?{effects:[{id:'bounce'}]}:{})}
  ]};
  const p=mode==='event'?revisionCase('four'):example(old);
  if(mode==='event'){
    const event=p.simulation.events[0];
    const ids=new Set(['float',...event.sources,'gel-13',event.result,...event.targets]);
    p.objects=p.objects.filter(n=>ids.has(n.id));
    p.simulation.objects=p.simulation.objects.filter(n=>ids.has(n.id));
    delete p.editableSets;
    if(old)p.objects.find(n=>n.id===event.result).effects=[{id:'bounce'}];
  }
  for(const track of p.simulation.objects)track.team='team-'+((Number(track.id.split('-')[1]??1)-1)%3);
  return p;
}

for(const old of [false,true]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-'));
  try{
    let previous;
    for(const mode of ['first','edit','event','rebuild','repeat']){
      const body=fixture(directory,old);
      const local=mode==='edit'||mode==='event';
      if(local){
        body.doc=replaceScene(body.doc,body.id,previous.scene);
        body.doc.values=editLayers(previous.scene,body.doc.values,{sky:{locked:true},'gel-24':{pivot:[120,80]}});
        body.doc.values.content={'gel-23':{asset:'gel-2.svg'}};
        saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
        saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
        body.prompt=mode==='edit'?'仅将 gel-23 宽高改成 38 像素':'这次让四个飞进去';
      }
      if(mode==='rebuild')body.prompt=(old?'只复用 Q 弹，':'')+'玩法重新想，做穿环';
      const original=structuredClone(body.doc);
      const usage=modelUsage();
      let outputBytes=0,imageBytes=0,interruptions=0,unrelatedChanges=0,manualLoss=0,falseBlocks=0;
      try{
        const result=await studioAgent({directory,signal:AbortSignal.timeout(60000),state:{registry:new Map()},
          report:e=>{
            usage.observe(e);
            if(e.phase==='question'||e.phase==='redirected')interruptions++;
            if(e.phase==='retry'){falseBlocks++;console.error(e.reason);}
          },
          invoke:usage.wrap(async({prompt,studio,images,cwd})=>{
            if(studio&&local){
              assert(!prompt.includes('gel-24'));
              if(mode==='edit')assert.match(prompt,/"target".*gel-23.*delta|delta[\s\S]*"target".*gel-23/);
              else{
                assert.match(prompt,/"operation".*fusion/);
                assert(!prompt.includes('gel-23')&&!fs.existsSync(path.join(cwd,'previous.json')));
              }
            }
            for(const image of images??[])imageBytes+=Buffer.byteLength(image.data,'base64');
            const answer=JSON.stringify(studio?response(mode,old):{pass:true});
            outputBytes+=Buffer.byteLength(answer);
            return answer;
          })},body,body.media,{},mode==='repeat'?undefined:previous);
        if(result.conflict){falseBlocks++;interruptions++;}
        const {scene}=result;
        if(mode==='first')previous=result;
        if(local){
          const allowed=mode==='edit'?'gel-23':'gel-13';
          const expected=structuredClone(previous.scene);
          const target=expected.objects.find(n=>n.id===allowed);
          if(mode==='edit')target.size=[38,38];
          else{
            expected.timing.events[0].sources.pop();
            const changed=scene.objects.find(n=>n.id===allowed);
            target.to=90;target.keys=changed.keys;
          }
          unrelatedChanges+=Number(!equal(scene,expected));
          manualLoss+=Number(!equal(result.final?.values,original.values));
        }
        manualLoss+=Number(!equal(body.doc,original));
        if(mode==='rebuild'){
          assert(result.previewOnly);
          assert.deepEqual(scene.objects.map(n=>n.id),['ring','dart']);
          assert.equal(scene.timing.events.length,0);
          assert.equal(scene.objects[1].effects?.[0]?.id,old?'vb-bounce':undefined);
        }else{
          assert.equal(result.report.layers,46);
          assert.equal(result.report.subjects,41);
          assert.equal(scene.timing.events[0].sources.length,mode==='event'?4:5);
          assert.equal(scene.objects.find(n=>n.id==='sound').from,scene.timing.events[0].base);
          assert.equal(scene.objects.find(n=>n.id==='merged').effects?.[0]?.id,old?'vb-bounce':undefined);
          assert.equal(scene.objects.find(n=>n.id==='gel-23').size[0],mode==='edit'?38:36);
          if(mode==='repeat')unrelatedChanges+=Number(!equal(scene,previous.scene));
          if(!local)assert.equal(result.report.validation.gameplay,'passed');
        }
        assert.equal(usage.snapshot().calls,1);
        assert(usage.snapshot().previewMs!=null);
        assert.equal(falseBlocks+unrelatedChanges+manualLoss+interruptions,0);
      }finally{
        console.log(JSON.stringify({old,mode,...usage.snapshot(),outputBytes,imageBytes,falseBlocks,unrelatedChanges,manualLoss,interruptions}));
      }
    }
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
