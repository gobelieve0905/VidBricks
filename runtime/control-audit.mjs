import {PNG} from 'pngjs';
import {withPage} from '../scripts/render/browser.mjs';
import {validateProject} from './src/contract.mjs';
import {editProject} from './src/edit.mjs';
import {mixChunks,sessionDecoder} from './audio.mjs';

// Test one field at a time. A neighbouring working property must never
// establish that another control works. A conditional field can specify its
// own active frame and alternate value in vidbricks-checks.json.
function candidates({type,value,range,options}){
  let choices=options;
  if(!choices){
    if(type==='number'){
      const [a,b]=range??[value-1,value+1];
      choices=[b,a,(a+b)/2].sort((x,y)=>Math.abs(y-value)-Math.abs(x-value));
    }else if(type==='color')choices=['#fc1587','#00e9ac'];
    else if(type==='boolean')choices=[!value];
    else choices=['A8','B'];
  }
  return [...new Set(choices)].filter(v=>v!==value).slice(0,3);
}

async function audioChanged(snapshot,op,frame,signal){
  const {registry,job}=snapshot;
  const values=editProject(registry,job.manifest,job.values,job.scene.id,frame,[op]).values;
  const options={signal,solo:[op.id],decoder:sessionDecoder()};
  const after=mixChunks({...snapshot,job:{...job,values}},options);
  for await(const before of mixChunks(snapshot,options)){
    const next=await after.next();
    if(!Buffer.from(before.buffer).equals(Buffer.from(next.value.buffer)))return true;
  }
  return false;
}

export async function auditControls(snapshot,{pending=[],target,frame,signal,strict=true}={}){
  const {registry,job}=snapshot,{manifest,values,scene:{id:composition}}=job;
  const bound=validateProject(registry,manifest,values).get(composition);
  const custom=new Set(manifest.components?.map(c=>c.name));
  const requests=pending.filter(c=>c.composition===composition&&(!target||target===c.id));
  const tasks=[],results=[];
  for(const row of bound.graph.all){
    const {id,cutIn,cutOut}=row;
    if(target&&target!==id)continue;
    const checks=requests.filter(c=>c.id===id);
    if(!target&&!custom.has(row.component)&&!checks.length)continue;
    for(const {op,value,frame:at} of checks.filter(c=>c.op==='move')){
      const result={id,key:op,op,status:'untested'};
      results.push(result);
      tasks.push({result,frames:[at],sound:false,changes:[{op,id,value}]});
    }
    for(const field of bound.describe(id).controls){
      const {slot,key}=field,op=slot==='props'?'props':key;
      const required=checks.filter(c=>c.op===op&&(op!=='props'||Object.hasOwn(c.value,key)));
      if(!required.length&&!target&&!custom.has(row.component))continue;
      const frames=[...new Set([frame,Math.floor((cutIn+cutOut-1)/2),cutIn,cutOut-1,
        ...(row.keys??[]).slice(0,3).map(k=>k.f)].filter(f=>Number.isInteger(f)&&f>=cutIn&&f<cutOut))];
      for(const check of required.length?required:[null]){
        const variants=check?[op==='props'?check.value[key]:check.value]:candidates(field);
        const sound=row.audio||row.component==='Video'&&key==='volume';
        const result={id,key,op,status:'untested'};
        results.push(result);
        if(!variants.length){
          // A single source is replaceable through the resource browser, but
          // there is no alternate asset to compare in this project.
          if(key!=='asset')result.status='constant';
          continue;
        }
        tasks.push({result,frames:check?[check.frame]:frames,sound,
          changes:variants.map(value=>op==='props'?{op:'layer',id,value:{props:{[key]:value}}}:{op,id,value})});
      }
    }
  }
  for(const check of requests)for(const key of check.op==='props'?Object.keys(check.value):[check.op])
    if(!results.some(r=>r.id===check.id&&r.key===key&&r.op===check.op))throw Error(check.id+' 未找到可验证控件 '+key);
  const audit=async page=>{
    const capture=async(f,id,op)=>{
      signal?.throwIfAborted();
      await page.evaluate(({f,id,op})=>window.seekFrame(f,id,false,op),{f,id,op});
      return PNG.sync.read(await page.screenshot({type:'png',omitBackground:true,optimizeForSpeed:true})).data;
    };
    for(const {result,frames,changes,sound} of tasks){
      const {id}=result;
      result.status='unchanged';
      for(const f of frames){
        signal?.throwIfAborted();
        const before=sound?null:await capture(f,id);
        for(const op of changes){
          const changed=sound?await audioChanged(snapshot,op,f,signal):!before.equals(await capture(f,id,op));
          if(!changed)continue;
          // Restore the baseline. Randomness, accumulated Canvas state and
          // clock drift cannot count as a successful edit.
          if(!sound){
            if(!before.equals(await capture(f,id))){result.status='unstable';continue;}
            // A layer can be editable in isolation while obscured in the
            // composition. Report it separately, preserving intentional masks.
            const full=await capture(f);
            if(full.equals(await capture(f,undefined,op))){
              result.status='isolated';result.frame=f;
              continue;
            }
            if(!full.equals(await capture(f))){result.status='unstable';continue;}
          }
          result.status='verified';result.frame=f;
          break;
        }
        if(sound||result.status==='verified')break;
      }
    }
  };
  if(tasks.some(t=>!t.sound))await withPage({...snapshot,job:{...job,mode:'check',controlAudit:true}},({page})=>audit(page));
  else await audit();
  const failures=results.filter(r=>!['verified','untested'].includes(r.status)&&
    (r.status!=='isolated'||requests.some(c=>c.id===r.id&&c.op===r.op&&(c.op!=='props'||Object.hasOwn(c.value,r.key)))));
  if(strict&&failures.length)throw Error('控件未验证到稳定的实际输出变化 '+failures.slice(0,12).map(r=>r.id+'.'+r.key+' ('+r.status+')').join('、')+
    '。请让绘制或混音读取对应参数，条件控件在 checks 指定有效 frame 和 value');
  return results;
}
