import {extractRotation} from '../runtime/creation-motion.mjs';
import {authoringCapabilities} from './video-guide.mjs';
import {expand} from '../runtime/creation-layer.mjs';
import {creationDefaults} from '../runtime/creation-defaults.mjs';
// Native compositions and Studio drafts share the same computation, append,
// patch and query implementations. The storage adapter owns commit semantics.
import {z} from 'zod';
import {appendTool} from './scene-append.mjs';
import {patchTool} from './scene-patch.mjs';
import {computeTool} from './scene-compute.mjs';
import {queryContext,scopedPage} from './creation-query.mjs';
import {hash,projectText} from './files.mjs';
import {listMedia} from '../runtime/media-library.mjs';

const file='vidbricks-project.json',composition=z.string().optional(),page=z.number().int().positive().optional();
const base={composition,revision:z.string().optional()};
const item=z.record(z.string(),z.unknown());
export const nativeTools={
  video_task:['Read the selected native composition, revision, capabilities, layers, assets or observation evidence. Long results use page.',{composition,page,section:z.enum(['task','layers','assets','evidence']).optional()}],
  video_context:['Read one staged native layer by id and optional fields or absolute [from,to) frame interval.',{composition,page,id:z.string(),fields:z.array(z.string()).optional(),from:z.number().int().optional(),to:z.number().int().optional()}],
  video_append:['Append native objects or App kind layers (ellipse, rectangle, text, group, audio, image, video) with unique IDs. Optional shot uses shot-relative keys.',{...base,objects:z.array(item).min(1),shot:z.object({name:z.string(),from:z.number().int(),to:z.number().int()}).optional()}],
  video_patch:['Patch native layers by id and changes including text, color, pivot, size, opacity, keys (props merge, keyEdits update existing frames), or upsert timing events.',{...base,patches:z.array(z.object({id:z.string(),changes:item})).optional(),events:z.array(item).optional()}],
  video_compute:[computeTool().description+' In replace mode return a Studio scene with objects and no id to compile repeat, parts, simulation and editableSets. Or return a native {...scene,objects} with its id. Use project media paths for sound.',{...base,page,expression:z.string(),mode:z.enum(['inspect','append','patch','replace'])}]
};
export async function nativeTool(root,workspace,stage,name,args,signal,surface,ledger){
  const raw=workspace.read(file),manifest=JSON.parse(raw);
  const index=manifest?.compositions?.findIndex(s=>!args.composition||s.id===args.composition);
  if(index==null||index<0)throw Error('请指定已有合成');
  const original=manifest.compositions[index],duration=original.timing?.duration??original.duration;
  const {width,height,fps,id}=original,settings={width,height,fps,seconds:duration/fps};
  const scene={...original,duration,events:original.timing?.events??[]};
  const text=JSON.stringify(scene),revision=hash(text);
  if(args.revision&&args.revision!==revision)throw Error('合成已变化，请重新查询');
  const result=value=>({details:{revision,...(name==='video_task'?{section:args.section??'task',returned:'text'}:{})},content:[{type:'text',text:scopedPage(root,JSON.stringify(value),args.page)}]});
  if(name==='video_task'&&args.section==='evidence')return result(ledger?.summary()??{});
  if(name==='video_task')return result(args.section==='assets'?listMedia(root,manifest):
    args.section==='layers'?scene.objects.map(({id,component,from,to,parentId})=>({id,component,from,to,parentId})):
    {revision,id,settings,duration,events:scene.events,objects:scene.objects.length,capabilities:authoringCapabilities(surface)});
  if(name==='video_context')return result(queryContext(root,args,scene));
  const writer={settings,read:()=>workspace.read(file)===raw?text:null,execute:async(_,{content})=>{
    if(workspace.read(file)!==raw)throw Error('工程已变化，请重读并重试');
    const next=JSON.parse(content);
    // A Studio program has no native composition identity. Compile it
    // before staging, without treating its expression fields as native keys.
    if(next.id===undefined&&Array.isArray(next.objects)){
      const {compileScene}=await import('../runtime/agent-scene.mjs');
      const {replaceScene}=await import('../runtime/src/story.mjs');
      if(next.objects.some(n=>n.sound)||next.soundtrack)
        throw Error('当前宿主使用工程音频，请指定 kind:audio 和 path。');
      if(next.components?.length||next.checks?.length)
        throw Error('自定义源码与控件检查须在工程工作区提交，请使用 video_write 或已有组件。');
      const files=listMedia(root,manifest);
      const references=new Set((next.references??[]).map(r=>r.path));
      const options={settings,id,files:files.map(f=>({...f,reference:references.has(f.path)}))};
      const compiled=compileScene(next,options,manifest.resources?.portable);
      const proposal=replaceScene({manifest,values:{}},id,compiled.scene).manifest;
      signal?.throwIfAborted();
      if(workspace.read(file)!==raw)throw Error('工程已变化，请重读并重试');
      const receipt=stage(file,projectText(proposal));
      ledger?.recordPlan(compiled.scene,compiled.subjects);
      return {details:receipt,content:[{type:'text',text:JSON.stringify(receipt)}]};
    }
    if(!Array.isArray(next.objects)||next.id!==original.id||next.duration!==duration)
      throw Error('请保留原生合成的标识与时长，替换时使用 {...scene,objects:...}');
    const files=listMedia(root,manifest);
    const media=new Map(files.map(f=>[f.path,f]));
    const ids=new Set();
    next.objects=next.objects.map(row=>{
      if(!row?.id||ids.has(row.id))throw Error('缺少或重复的图层 ID '+row?.id);
      ids.add(row.id);
      let layer=row;
      if(row.kind){
        if(row.sound||row.repeat)throw Error('原生工程请提供音频素材路径，并用 video_compute 展开重复层');
        const normalized=creationDefaults({objects:[row]},{settings,files}).objects[0];
        layer=expand(normalized,{...next,timing:{...next.timing,duration}},media,0,1);
      }else{
        if(row.keys?.some(k=>k.rotate!==undefined||k.rotation!==undefined)){
          if(row.effects?.some(e=>e.id?.startsWith('vb-rotate-')))
            throw Error(row.id+' 已有角度轨道，请直接修改 effects 中的旋转关键帧，避免重复旋转');
          extractRotation(row,fps);
        }
        for(const key of ['text','color'])if(Object.hasOwn(row,key)){
          if(key==='color'&&row.component==='Shape')row.props={...row.props,tint:row.color};
          else row.content={...row.content,[key]:row[key]};
          delete row[key];
        }
        for(const key of ['x','y','scale','rotate','rotation','fontSize','volume','motion','sound'])
          if(Object.hasOwn(row,key))throw Error(key+' 请用原生 keys、effects、typography、opacity 或 props 修改');
      }
      if(!layer.component||Object.hasOwn(Object.prototype,layer.component))throw Error('请提供有效的 component 或 kind');
      if(manifest.componentVersions)manifest.componentVersions[layer.component]??=1;
      return layer;
    });
    if(original.duration===undefined)delete next.duration;
    if(original.timing||next.events?.length)next.timing={...next.timing,duration,events:next.events??next.timing?.events??[]};
    delete next.events;
    manifest.compositions[index]=next;
    const receipt=stage(file,projectText(manifest));
    return {details:receipt,content:[{type:'text',text:JSON.stringify(receipt)}]};
  }};
  const append=appendTool(root,writer),patch=patchTool(root,writer);
  const tool={video_append:append,video_patch:patch,video_compute:computeTool(root,writer,append,patch)}[name];
  return tool.execute(name,args,signal);
}
export function registerNative(pi,root,workspace,stage,ledger){
  for(const [name,[description,shape]] of Object.entries(nativeTools)){
    const schema=z.object(shape),parameters=z.toJSONSchema(schema,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,parameters,description,execute:(_,args,signal)=>nativeTool(root,workspace,stage,name,schema.parse(args),signal,'generate',ledger)});
  }
}
