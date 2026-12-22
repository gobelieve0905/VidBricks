import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {checkCreation,checkOriginal} from './live-criteria.mjs';
import {captureBaseline} from '../creation-baseline.mjs';
import {outcome} from './creation-outcome.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {fixture,example,revisionCase,offlineReply} from './creation-case.mjs';
import {modelUsage} from '../../src/model-usage.mjs';
import {editLayers} from '../../src/layers.mjs';
import {saveJson} from '../../src/files.mjs';
import {replaceScene} from '../src/story.mjs';

// Retain the original T0 payload for byte comparisons. It predates separate
// attraction evidence and must never count as a verified gameplay example.
const historical=process.argv.includes('--baseline');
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
  if(!historical&&mode!=='event'){
    const magnet=p.objects.find(n=>n.id==='magnet');
    p.simulation.objects.push({id:'magnet',team:'team-0',states:magnet.keys.map(({f,x=0})=>({f,position:[320+x,212]}))});
    delete magnet.keys;
    p.simulation.events.push({id:'pull',action:'attract',f:20,sources:['magnet','gel-1','gel-4','gel-7','gel-10']});
  }
  return p;
}

const matrix=process.argv.includes('--measure');
let build='unknown';
try{build=execFileSync('git',['rev-parse','--short','HEAD'],{cwd:import.meta.dirname,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{/* Source archives lack Git metadata. */}
const environment={platform:process.platform,arch:process.arch,hardware:os.cpus()[0].model,build,node:process.version,concurrency:1};
const results=[];
for(let round=matrix?-1:1;round<=(matrix?5:1);round++)
for(const old of [false,true]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-creation-'));
  try{
    let previous;
    for(const mode of ['first','edit','event','rebuild','repeat']){
      const body=fixture(directory,old);
      const local=mode==='edit'||mode==='event';
      if(local){
        if(!historical&&mode==='event')body.frame=60;
        body.doc=replaceScene(body.doc,body.id,previous.scene);
        body.doc.values=editLayers(previous.scene,body.doc.values,{sky:{locked:true},'gel-24':{pivot:[120,80]}});
        body.doc.values.content={'gel-23':{asset:'gel-2.svg'}};
        saveJson(path.join(directory,'vidbricks-project.json'),body.doc.manifest);
        saveJson(path.join(directory,'vidbricks-refine.json'),body.doc.values);
        body.prompt=mode==='edit'?'仅将 gel-23 宽高改成 38 像素':'这次让四个飞进去';
      }
      if(mode==='rebuild'){
        body.prompt=(old?'只复用 Q 弹，':'')+'玩法重新想，做穿环';
        body.autoSound=false;
      }
      const original=structuredClone(body.doc);
      const base=captureBaseline(directory,body,body.media);
      const usage=modelUsage(undefined,randomUUID());
      const publicDir=path.join(directory,'public');
      const digest=createHash('sha256');
      for(const file of fs.readdirSync(publicDir).sort()){
        const source=path.join(publicDir,file);
        if(fs.statSync(source).isFile())digest.update(fs.readFileSync(source));
      }
      const assets=digest.digest('hex');
      const expectedMode=mode==='rebuild'?'isolate':'allow';
      let unrelatedReadable=false,checkedAt=null,firstPromptBytes=null,actual='block',reason=null,returned=false;
      let outputBytes=0,imageBytes=0,interruptions=0,unrelatedChanges=0,manualLoss=0;
      try{
        const result=await studioAgent({directory,measure:usage.mark,signal:AbortSignal.timeout(60000),state:{registry:new Map()},
          report:e=>{
            usage.observe(e);
            if(e.phase==='question'||e.phase==='redirected')interruptions++;
            if(e.phase==='retry')console.error(e.reason);
          },
          invoke:usage.wrap(offlineReply(async({prompt,studio,images,cwd})=>{
            firstPromptBytes??=Buffer.byteLength(prompt);
            if(studio&&local){
              assert(!prompt.includes('gel-24'));
              if(mode==='edit')for(const filename of ['previous.json','scene.json']){
                const file=path.join(cwd,filename);
                if(fs.existsSync(file)&&fs.readFileSync(file,'utf8').includes('gel-24'))unrelatedReadable=true;
              }
              if(mode==='edit')assert.doesNotMatch(prompt,/vb-bounce|Q 弹/);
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
          }))},body,body.media,{},mode==='repeat'?undefined:previous);
        returned=true;
        checkOriginal(directory,base,body);
        checkedAt=usage.snapshot().totalMs;
        if(result.conflict)interruptions++;
        actual=result.previewOnly||result.conflict?'isolate':'allow';
        const {scene}=result;
        if(mode==='first')previous=result;
        if(!historical&&!local&&mode!=='rebuild')checkCreation(result,old,original.values);
        if(local){
          const allowed=mode==='edit'?'gel-23':'gel-13';
          const expected=structuredClone(previous.scene);
          const target=expected.objects.find(n=>n.id===allowed);
          if(mode==='edit')target.size=[38,38];
          else{
            expected.timing.events[0].sources.pop();
            target.to=90;
            target.keys=[{f:0,x:0,y:0},{f:89,x:8,y:15}].map(k=>({...k,scale:100,opacity:100,ease:'linear'}));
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
          assert.equal(result.report.subjects,historical?41:42);
          assert.equal(scene.timing.events[0].sources.length,mode==='event'?4:5);
          assert.equal(scene.objects.find(n=>n.id==='sound').from,scene.timing.events[0].base);
          assert.equal(scene.objects.find(n=>n.id==='merged').effects?.[0]?.id,old?'vb-bounce':undefined);
          assert.equal(scene.objects.find(n=>n.id==='gel-23').size[0],mode==='edit'?38:36);
          if(mode==='repeat')unrelatedChanges+=Number(!equal(scene,previous.scene));
          if(!local){
            const {gameplay,missing,evidence}=result.report.validation;
            assert.equal(gameplay,historical?'unverified':'passed');
            if(historical){
              assert.equal(missing.length,1);
              assert.match(missing[0],/缺少同色吸引证据/);
              assert.equal(evidence.find(e=>e.result)?.sources.length,5);
            }
          }
        }
        assert.equal(actual,expectedMode);
        assert(usage.snapshot().previewMs!=null);
        assert.equal(unrelatedChanges+manualLoss+interruptions,0);
      }catch(error){
        if(returned&&actual==='allow')actual='unsafe';
        reason=error.message;
        throw error;
      }finally{
        const metrics=usage.snapshot();
        const historicalGap=historical&&['first','repeat'].includes(mode);
        const decision=outcome(expectedMode,actual,historicalGap?null:checkedAt,reason);
        if(mode==='edit')assert.equal(unrelatedReadable,false);
        if(matrix&&round>0)results.push({old,mode,...metrics,...decision});
        console.log(JSON.stringify({...environment,assets,fps:body.settings.fps,round,cache:round<0?'cold':round===0?'warmup':'warm',old,mode,...metrics,...decision,
          ...(mode==='edit'?{workspaceCheck:outcome('block',unrelatedReadable?'unsafe':'block',null,'R5 gel-24')}:{}),
          firstPromptBytes,toolBytes:metrics.tools?null:0,
          outputBytes,imageBytes,unrelatedChanges,manualLoss,interruptions}));
      }
    }
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
}

if(matrix)for(const old of [false,true])for(const mode of ['first','edit','event','rebuild','repeat']){
  const rows=results.filter(r=>r.old===old&&r.mode===mode);
  const stats=values=>{
    const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
    return {n:sorted.length,median:sorted[Math.floor(sorted.length/2)]??null,max:sorted.at(-1)??null};
  };
  const times=Object.fromEntries(['previewMs','qualifiedMs','totalMs'].map(k=>[k,stats(rows.map(r=>r[k]))]));
  const stages=Object.fromEntries(['prepare','render','subjects','localRender'].map(stage=>[stage,stats(rows.map(r=>{
    const i=r.stages.findIndex(s=>s.stage===stage);
    return i<0?null:(r.stages[i+1]?.ms??r.totalMs)-r.stages[i].ms;
  }))]));
  console.log(JSON.stringify({summary:true,old,mode,times,stages}));
}
