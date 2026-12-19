import {hash} from '../src/files.mjs';
import {quantizeSample} from '../scripts/render/pcm.mjs';
import {PNG} from 'pngjs';
import {withPage} from '../scripts/render/browser.mjs';
import {validateProject} from './src/contract.mjs';
import {editProject} from './src/edit.mjs';
import {mixChunks,sessionDecoder} from './audio.mjs';

// Test one field at a time. A neighbouring working property must never
// establish that another control works. A conditional field can specify its
// own active frame and alternate value in vidbricks-checks.json.
function candidates({sourceOffset,type,value,range,options}){
  let choices=options;
  if(!choices){
    if(type==='number'){
      const [a,b]=range??[value-1,value+1];
      choices=sourceOffset?[a,Math.min(b,value+1),Math.floor((a+b)/2),b]:[b,a,(a+b)/2].sort((x,y)=>Math.abs(y-value)-Math.abs(x-value));
    }else if(type==='color')choices=['#fc1587','#00e9ac'];
    else if(type==='boolean')choices=[!value];
    else choices=['A8','B'];
  }
  return [...new Set(choices)].filter(v=>v!==value).slice(0,3);
}

async function audioChanged(snapshot,op,frame,signal,decoder){
  const {registry,job}=snapshot;
  const values=editProject(registry,job.manifest,job.values,job.scene.id,frame,[op]).values;
  const different=async solo=>{
    const options={signal,solo,decoder};
    const after=mixChunks({...snapshot,job:{...job,values}},options);
    try{
      for await(const before of mixChunks(snapshot,options)){
        const next=await after.next();
        if(next.done||next.value.length!==before.length)throw Error('混音采样长度不一致');
        if(before.some((value,i)=>quantizeSample(value)!==quantizeSample(next.value[i])))return true;
      }
      return false;
    }finally{await after.return();}
  };
  if(!await different([op.id]))return 'unchanged';
  return await different([])?'verified':'isolated';
}

function withAuditPage(snapshot,run){
  return withPage({...snapshot,job:{...snapshot.job,mode:'check',controlAudit:true}},({page})=>run(page));
}
async function captureFrame(page,f,id,op,pass,signal){
  signal?.throwIfAborted();
  await page.evaluate(({f,id,op,pass})=>window.seekFrame(f,id,false,op,pass),{f,id,op,pass});
  return PNG.sync.read(await page.screenshot({type:'png',omitBackground:true,optimizeForSpeed:true})).data;
}

// Source-only local revisions do not necessarily change a declared control.
// Require a reproducible change on the requested layer and in both outputs.
export async function auditDrawingChange(before,after,id,frames,signal){
  const graph=validateProject(after.registry,after.job.manifest,after.job.values).get(after.job.scene.id).graph;
  const row=graph.nodes.get(id);
  if(!row)throw Error('未找到绘制目标 '+id);
  const {cutIn,cutOut}=row;
  const probes=[...new Set([Math.floor((cutIn+cutOut-1)/2),cutIn,cutOut-1,...frames]
    .filter(f=>f>=cutIn&&f<cutOut))].slice(0,9);
  const read=async(snapshot,compare)=>{
    let changed=false;
    const samples=new Map();
    await withAuditPage(snapshot,async page=>{
      for(const f of probes){
        const values=[];
        for(const [target,pass] of [[id,'export'],[undefined,'export'],[undefined,'preview']]){
          const draw=async()=>hash(await captureFrame(page,f,target,undefined,pass,signal));
          const first=await draw();
          if(compare&&compare.get(f)[values.length]===first)break;
          if(first!==await draw())throw Error(id+' 第 '+f+' 帧绘制不稳定');
          values.push(first);
        }
        samples.set(f,values);
        if(compare&&values.length===3){changed=true;break;}
      }
    });
    if(compare&&!changed)throw Error(id+' 在抽检帧未检测到目标绘制和合成画面的同步变化，请检查颜色绑定及遮挡');
    return samples;
  };
  await read(after,await read(before));
}

// Compare the actual edited pixels, not just whether both passes changed.
// Static preview-only decorations elsewhere need not match the export.
const words=b=>new Uint32Array(b.buffer,b.byteOffset,b.byteLength/4);
function sameResponse(a,b){
  const before=words(a.before),after=words(a.after),screen=words(b.before),edited=words(b.after);
  for(let i=0;i<before.length;i++){
    if(before[i]===after[i]&&screen[i]===edited[i])continue;
    if(before[i]!==screen[i]||after[i]!==edited[i])return false;
  }
  return true;
}

export async function auditControls(snapshot,{pending=[],target,frame,signal,strict=true,hints=[]}={}){
  const {registry,job}=snapshot,{manifest,values,scene:{id:composition}}=job;
  const bound=validateProject(registry,manifest,values).get(composition);
  if(target&&!bound.graph.nodes.has(target))throw Error('未找到待验证图层 '+target);
  const custom=new Set(manifest.components?.map(c=>c.name));
  const requests=pending.filter(c=>c.composition===composition&&(!target||target===c.id));
  const tasks=[],results=[];
  for(const row of bound.graph.all){
    const {id,cutIn,cutOut}=row;
    if(target&&target!==id)continue;
    const checks=requests.filter(c=>c.id===id);
    const hintRows=hints.filter(c=>c?.id===id&&c.composition===composition&&
      Number.isInteger(c.frame)&&c.frame>=cutIn&&c.frame<cutOut);
    if(!target&&!custom.has(row.component)&&!checks.length)continue;
    for(const check of checks.filter(c=>c.op==='move')){
      const {op,value,frame:at}=check;
      const result={id,key:op,op,status:'untested'};
      results.push(result);
      tasks.push({check,result,frames:[at],sound:false,changes:[{op,id,value}]});
    }
    for(const field of bound.describe(id).controls){
      const {slot,key}=field,op=slot==='props'?'props':key;
      const required=checks.filter(c=>c.op===op&&(op!=='props'||Object.hasOwn(c.value,key)));
      if(!required.length&&!target&&!custom.has(row.component))continue;
      const applicable=hintRows.filter(c=>c.op===op&&(op!=='props'||Object.hasOwn(c.value??{},key)));
      const frames=[...new Set([frame,...applicable.map(c=>c.frame),Math.floor((cutIn+cutOut-1)/2),cutIn,cutOut-1,
        ...(row.keys??[]).slice(0,3).map(k=>k.f)].filter(f=>Number.isInteger(f)&&f>=cutIn&&f<cutOut))];
      for(const check of required.length?required:[null]){
        const variants=check?[op==='props'?check.value[key]:check.value]:candidates(field);
        const sound=row.audio||row.component==='Video'&&key==='volume';
        const result={id,key,op,status:'untested'};
        results.push(result);
        if(!variants.length){
          // A single source is replaceable through the resource browser, but
          // there is no alternate asset to compare in this project.
          if(op!=='asset')result.status='constant';
          continue;
        }
        const operation=value=>op==='props'?{op:'layer',id,value:{props:{[key]:value}}}:{op,id,value};
        const examples=new Map();
        for(const hint of applicable){
          const value=op==='props'?hint.value[key]:hint.value;
          if(value==null||value===field.value)continue;
          try{
            const candidate=operation(value);
            editProject(registry,manifest,values,composition,hint.frame,[candidate]);
            examples.set(hint.frame,candidate);
          }catch{} // Old examples may no longer be legal in the current draft.
        }
        tasks.push({check,result,frames:check?[check.frame]:frames,sound,examples,
          changes:variants.map(operation)});
      }
    }
  }
  for(const check of requests)for(const key of check.op==='props'?Object.keys(check.value):[check.op])
    if(!results.some(r=>r.id===check.id&&r.key===key&&r.op===check.op))throw Error(check.id+' 未找到可验证控件 '+key);
  const audit=async page=>{
    const decoder=sessionDecoder();
    const capture=(f,id,op,pass)=>captureFrame(page,f,id,op,pass,signal);
    // Check the real preview and export paths. The isolated probe uses a
    // transparent backdrop. Full passes keep the project's own background.
    const compare=async(f,id,op,pass,keep)=>{
      const before=await capture(f,id,undefined,pass);
      const after=await capture(f,id,op,pass);
      if(before.equals(after))return 'unchanged';
      if(keep){keep.before=before;keep.after=after;}
      // A/B/A alone can be fooled by a painter toggling on every draw.
      if(!after.equals(await capture(f,id,op,pass))||
         !before.equals(await capture(f,id,undefined,pass)))return 'unstable';
      return 'verified';
    };
    const visual=async(f,id,op,check)=>{
      const pixels={};
      const solo=await compare(f,id,op,'export',pixels);
      if(solo!=='verified')return solo;
      const output={},preview={};
      const movie=await compare(f,undefined,op,'export',output);
      if(movie==='unstable')return movie;
      const screen=await compare(f,undefined,op,'preview',preview);
      if(screen==='unstable')return screen;
      if(movie!==screen||movie==='verified'&&!sameResponse(output,preview))return 'mismatch';
      if(movie==='unchanged'){
        // If the pixels changed in isolation also contribute to the full
        // image, a painter ignoring edits in a batch is not an occlusion.
        const full=await capture(f,undefined,undefined,'export');
        const off=await capture(f,undefined,{op:'layer',id,value:{hidden:true}},'export');
        const old=words(pixels.before),edited=words(pixels.after),on=words(full),hidden=words(off);
        for(let i=0;i<on.length;i++)if(on[i]!==hidden[i]&&old[i]!==edited[i])return 'ignored';
        return 'isolated';
      }
      for(const child of check?.follows??[]){
        if(await compare(f,child,op,'export')!=='verified')return 'detached';
      }
      for(const other of check?.unchanged??[]){
        if(!bound.graph.nodes.get(other)?.audio&&await compare(f,other,op,'export')!=='unchanged')return 'spill';
      }
      return 'verified';
    };
    for(const {check,result,frames,changes,sound,examples} of tasks){
      result.status='unchanged';
      probe:for(const f of frames){
        const example=!check&&examples?.get(f);
        for(const op of example?[example,...changes]:changes){
          signal?.throwIfAborted();
          let state;
          try{
            state=sound?await audioChanged(snapshot,op,f,signal,decoder):await visual(f,result.id,op,check);
          }catch(error){
            signal?.throwIfAborted();
            if(strict)throw Error(result.id+'.'+result.key+' 第 '+f+' 帧 '+error.message,{cause:error});
            // A failing field must not conceal independent results in the inspector.
            result.status='error';result.frame=f;
            break probe;
          }
          if(state==='unchanged')continue;
          if(state==='isolated'&&!['unchanged','isolated'].includes(result.status))continue;
          result.status=state;result.frame=f;
          if(check||!['isolated','ignored'].includes(state))break probe;
        }
        if(sound)break;
      }
    }
  };
  if(tasks.some(t=>!t.sound))await withAuditPage(snapshot,audit);
  else await audit();
  const failures=results.filter(r=>!['verified','untested'].includes(r.status)&&
    (r.status!=='isolated'||requests.some(c=>c.id===r.id&&c.op===r.op&&(c.op!=='props'||Object.hasOwn(c.value,r.key)))));
  if(strict&&failures.length)throw Error('控件未验证到稳定的实际输出变化 '+failures.slice(0,12).map(r=>r.id+'.'+r.key+' ('+r.status+')').join('、')+
    '。请让绘制或混音读取对应参数，条件控件在 checks 指定有效 frame 和 value');
  return results;
}
