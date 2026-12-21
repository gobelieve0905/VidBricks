import {hash} from '../src/files.mjs';
import {quantizeSample} from '../scripts/render/pcm.mjs';
import {PNG} from 'pngjs';
import {withPage} from '../scripts/render/browser.mjs';
import {validateProject} from './src/contract.mjs';
import {editProject} from './src/edit.mjs';
import {mixChunks,sessionDecoder} from './audio.mjs';
import {parse} from '@babel/parser';
import {sourceTime} from '../src/layers.mjs';

// A clamp is a reason to test a binding first, never proof that it is broken.
// A component may also use the same property for another visible purpose.
function lifetimeClamps(files){
  const found=new Map();
  for(const [file,source] of Object.entries(files)){
    if(!source.includes('time')||!source.includes('min'))continue;
    let tree;
    try{tree=parse(source,{sourceType:'module',plugins:['jsx','typescript']});}catch{continue;}
    function visit(n,component){
      if(!n?.type)return;
      if(n.type==='FunctionDeclaration'||n.type==='VariableDeclarator'&&
        ['ArrowFunctionExpression','FunctionExpression'].includes(n.init?.type))component=n.id?.name;
      if(n.type==='ObjectProperty'&&['ArrowFunctionExpression','FunctionExpression'].includes(n.value.type))component=n.key.name;
      if(component&&n.type==='CallExpression'&&n.callee.object?.name==='Math'&&n.callee.property?.name==='min'&&
        n.arguments.length===2&&n.arguments[0].value===1){
        const div=n.arguments[1],clock=div.left,prop=div.right;
        const offset=clock?.name==='time'?0:clock?.operator==='+'&&clock.left.name==='time'?clock.right.value:null;
        if(div.operator==='/'&&Number.isFinite(offset)&&prop?.object?.name==='props'&&prop.property.name&&!prop.computed)
          found.set(component+'.'+prop.property.name,{offset,file,line:n.loc.start.line});
      }
      for(const v of Object.values(n)){
        if(Array.isArray(v))for(const child of v)visit(child,component);
        else if(v?.type)visit(v,component);
      }
    }
    visit(tree.program);
  }
  return found;
}

function controlFailure(failures,instances=1){
  const message='控件未验证到稳定的实际输出变化 '+failures.slice(0,12).map(r=>r.id+'.'+r.key+' ('+r.status+')').join('、')+
    '。请让绘制或混音读取对应参数，条件控件在 checks 指定有效 frame 和 value';
  const {id,key,status,probe,component,clamp}=failures[0];
  if(status==='unstable'){
    const reason=id+'.'+key+' 在相同参数下重复渲染不一致';
    return Object.assign(Error(message),{issue:{code:'CONTROL_UNSTABLE',object:id,field:key,frame:failures[0].frame,reason,
      fix:'请复看同一帧，核对绘制的时间、随机性和资源加载，不要删除已绑定的参数'}});
  }
  if(status!=='unchanged'||!probe)return Error(message);
  const {frame,time,localFrame,before,after,transparent}=probe;
  const values=typeof before==='number'&&typeof after==='number'?'（'+before+' → '+after+'）':'';
  const timing=clamp&&time+clamp.offset>=Math.max(before,after)&&Math.min(before,after)>0;
  const group=instances>1?'。该组件有 '+instances+' 个实例，先核对共享绘制代码':'';
  const reason=component+'.'+key+values+' 在实际试改帧输出未变化'+(transparent?'，该层独显完全透明':'')+group+
    (timing?'。'+clamp.file+' 第 '+clamp.line+' 行的进度可能已达到上限，time='+time+'，motion.localFrame='+localFrame:'');
  const fix=timing?'请修正共享组件 '+component+' 的生命周期，用 motion.localFrame / props.'+key+
    ' 从入场计时，保留独立图层和原控件。':'检查组件是否读取该参数，条件控件在 checks 指定生效帧和值。延迟入场用 motion.localFrame 计时。';
  return Object.assign(Error(message),{issue:{code:'CONTROL_UNCHANGED',object:id,component,field:key,frame,reason,fix,
    trial:{before,after,time,localFrame,...(clamp?{file:clamp.file,line:clamp.line}:{})},
    ...(timing&&transparent?{clock:'saturated'}:{})}});
}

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

// Reproduce the exact failed edit in the export pass. Keep comparison
// images out of receipts, progress summaries and the persistent project.
export async function trialImages(snapshot,issue,signal){
  if(!issue?.trial)return [];
  const {frame:f,object:id,field,trial}=issue;
  const op={op:'layer',id,value:{props:{[field]:trial.after}}};
  const {width,height}=snapshot.job.scene;
  const scale=Math.min(1,640/Math.max(width,height));
  const blocks=[];
  await withAuditPage(snapshot,async page=>{
    for(const edit of [undefined,op]){
      signal?.throwIfAborted();
      await page.evaluate(({f,edit})=>window.seekFrame(f,undefined,false,edit,'export'),{f,edit});
      const png=await page.screenshot({type:'png',clip:{x:0,y:0,width,height,scale},optimizeForSpeed:true});
      blocks.push({type:'image',mimeType:'image/png',data:Buffer.from(png).toString('base64')});
    }
  });
  return blocks;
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
// Full-frame SVG rasterization can flicker by a few channel levels away
// from the edit. Noise cannot itself serve as proof of an edit. Require a
// much larger, exact and repeatable response, and never waive alpha changes.
function roundingOnly(a,b){
  return (a>>>24)===(b>>>24)&&Math.abs((a&255)-(b&255))<=3&&
    Math.abs((a>>8&255)-(b>>8&255))<=3&&Math.abs((a>>16&255)-(b>>16&255))<=3;
}
function consistent(before,after,screen,edited,cross){
  let noise=0,signal=0;
  const limit=Math.min(32,Math.floor(before.length/10000));
  for(let i=0;i<before.length;i++){
    const a=before[i],b=after[i],c=screen[i],d=edited[i];
    // Preview-only decorations are allowed outside the response.
    if(cross&&a===b&&c===d)continue;
    if(a===c&&b===d){
      if(a!==b&&!roundingOnly(a,b))signal++;
      continue;
    }
    if(++noise>limit||!roundingOnly(a,c)||!roundingOnly(b,d))return false;
  }
  return !noise||signal>=64*noise;
}
export function sameResponse(a,b,cross=true){
  if([a.after,b.before,b.after].some(x=>x.length!==a.before.length))return false;
  return consistent(words(a.before),words(a.after),words(b.before),words(b.after),cross);
}

// Exclude transient folder names. Include every rendering input, including
// actual media bytes, refinement, the bundled renderer and control probes.
export function outputRevision({job,assets,script}){
  return hash(JSON.stringify([job.scene,job.manifest,job.values,hash(script),
    [...assets].map(([url,[type,data]])=>[url,type,hash(data)])]));
}

export async function auditControls(snapshot,{pending=[],target,frame,signal,strict=true,hints=[],drawings,onProgress,memo}={}){
  const {registry,job}=snapshot,{manifest,values,scene:{id:composition}}=job;
  const bound=validateProject(registry,manifest,values).get(composition);
  if(target&&!bound.graph.nodes.has(target))throw Error('未找到待验证图层 '+target);
  signal?.throwIfAborted();
  const digest=memo&&strict&&!target&&frame===undefined&&!hints.length?
    hash(JSON.stringify([outputRevision(snapshot),pending,drawings])):undefined;
  if(digest&&digest===memo.digest)return memo.controls;
  const custom=new Set(manifest.components?.map(c=>c.name));
  const requests=pending.filter(c=>c.composition===composition&&(!target||target===c.id));
  const tasks=[],results=[];
  const clamps=drawings&&strict?lifetimeClamps(drawings):new Map();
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
        const clamp=op==='props'&&clamps.get(row.component+'.'+key);
        if(clamp&&row.clock&&row.cutIn>0&&field.value>0&&sourceTime(row,row.cutIn)+clamp.offset>=field.value)
          result.clamp=clamp;
        tasks.push({check,result,frames:check?[check.frame]:frames,sound,examples,
          changes:variants.map(operation)});
      }
    }
  }
  for(const check of requests)for(const key of check.op==='props'?Object.keys(check.value):[check.op])
    if(!results.some(r=>r.id===check.id&&r.key===key&&r.op===check.op))throw Error(check.id+' 未找到可验证控件 '+key);
  if(clamps.size)tasks.sort((a,b)=>Number(!!b.result.clamp)-Number(!!a.result.clamp));
  const audit=async page=>{
    const decoder=sessionDecoder();
    const capture=(f,id,op,pass)=>captureFrame(page,f,id,op,pass,signal);
    // Check the real preview and export paths. The isolated probe uses a
    // transparent backdrop. Full passes keep the project's own background.
    const compare=async(f,id,op,pass,keep)=>{
      const before=await capture(f,id,undefined,pass);
      const after=await capture(f,id,op,pass);
      if(before.equals(after)){
        if(id&&keep)keep.before=before;
        return 'unchanged';
      }
      if(keep){keep.before=before;keep.after=after;}
      // A/B/A alone can be fooled by a painter toggling on every draw.
      const repeated=await capture(f,id,op,pass),restored=await capture(f,id,undefined,pass);
      if((!after.equals(repeated)||!before.equals(restored))&&
         !sameResponse({before,after},{before:restored,after:repeated},false))return 'unstable';
      return 'verified';
    };
    const visual=async(f,id,op,check,result)=>{
      const pixels={};
      const solo=await compare(f,id,op,'export',pixels);
      if(!result.probe&&strict&&solo==='unchanged'&&result.op==='props'){
        const row=bound.graph.nodes.get(id);
        result.component=row.component;
        result.probe={frame:f,time:sourceTime(row,f),localFrame:f-row.cutIn,
          before:row.props[result.key],after:op.value.props[result.key],
          transparent:words(pixels.before).every(pixel=>pixel===0)};
      }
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
    let completed=0,last=Date.now();
    for(const {check,result,frames,changes,sound,examples} of tasks){
      if(onProgress&&Date.now()-last>=5000){onProgress(completed,tasks.length);last=Date.now();}
      completed++;
      result.status='unchanged';
      probe:for(const f of frames){
        const example=!check&&examples?.get(f);
        for(const op of example?[example,...changes]:changes){
          signal?.throwIfAborted();
          let state;
          try{
            state=sound?await audioChanged(snapshot,op,f,signal,decoder):await visual(f,result.id,op,check,result);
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
      if(result.clamp&&result.status==='unchanged'){
        const count=bound.graph.all.filter(n=>n.component===result.component).length;
        throw controlFailure([result],count);
      }
      if(result.status!=='unchanged'){delete result.probe;delete result.component;}
      delete result.clamp;
    }
  };
  if(tasks.some(t=>!t.sound))await withAuditPage(snapshot,audit);
  else await audit();
  const failures=results.filter(r=>!['verified','untested'].includes(r.status)&&
    (r.status!=='isolated'||requests.some(c=>c.id===r.id&&c.op===r.op&&(c.op!=='props'||Object.hasOwn(c.value,r.key)))));
  if(strict&&failures.length)throw controlFailure(failures);
  if(digest)Object.assign(memo,{digest,controls:results});
  return results;
}
