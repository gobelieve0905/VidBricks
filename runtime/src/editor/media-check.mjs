import {validateProject} from '../contract.mjs';
import {drawingPreview} from './drawing-preview.mjs';
import {ui} from '../../../src/language.mjs';

// Use the same isolated painter as resource previews. Test the actual candidate,
// including its parent motion and region overrides, without installing a draft.
export async function checkMedia(ctx,next,ids,file,signal){
  if(file.kind!=='video')return;
  const {registry,request,scene,read,options}=ctx;
  const {bound,frame,revision,version}=read();
  const custom=ids.filter(id=>{
    const row=bound.graph.nodes.get(id);
    return row.content.asset.kind==='image'&&row.component!=='Artwork';
  });
  if(!custom.length)return;
  const sample=validateProject(registry,next.manifest,next.values).get(scene.id);
  const {width,height,fps,id}=scene;
  const mount=document.createElement('div');
  mount.style.cssText='position:fixed;left:-10000px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
  document.body.append(mount);
  const probe=drawingPreview(mount,async manifest=>(await request('/drawing',
    {manifest,resourcePreview:true,version,revision},signal)).script);
  const close=()=>{probe.close();mount.remove();};
  signal?.addEventListener('abort',close,{once:true});
  try{
    for(const key of custom){
      const row=sample.graph.nodes.get(key);
      const times=new Set([frame,Math.floor((row.cutIn+row.cutOut)/2),row.cutIn,row.cutOut-1]);
      for(const r of next.manifest.compositions.find(s=>s.id===id).regions??[]){
        if(r.changes.some(c=>c.path[1]===key&&c.value===file.path))times.add(Math.floor((r.from+r.to)/2));
      }
      let tested=0;
      try{
        for(const at of times){
          signal?.throwIfAborted();
          if(at<row.cutIn||at>=row.cutOut)continue;
          const solo=[key],{visuals}=sample.frame(at,options,solo);
          if(!visuals.some(v=>v.row.id===key&&v.input.asset===file.path&&v.input.mediaFrame!==undefined))continue;
          await probe.paint({...next,id,at,solo,visuals,playing:false,settings:{width,height,fps,timeoutMs:10000}});
          if(++tested===2)break;
        }
        if(!tested)throw Error(ui('没有可试绘的可见帧','No visible frame to test'));
      }catch(err){
        throw Error(row.name+' · '+ui('无法确认组件兼容视频，已保留原素材。','Video compatibility check failed. Original retained. ')+err.message);
      }
    }
  }finally{signal?.removeEventListener('abort',close);close();}
}
