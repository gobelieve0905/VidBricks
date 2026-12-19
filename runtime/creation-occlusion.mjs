import {PNG} from 'pngjs';
import {layerFrame,layerGraph} from '../src/layers.mjs';

// Compare the actual composite with and without one subject. Do not infer
// occlusion from geometry, alpha or the ordering of bounding boxes.
export function occlusionAudit(scene,values,ids,frames){
  const marked=scene.objects.filter(n=>n.role||n.content?.text).map(n=>n.id);
  const fallback=ids.length||marked.length?[]:scene.objects.filter(n=>!n.audio&&!n.group&&
    (n.keys?.length||n.size?.[0]<scene.width||n.size?.[1]<scene.height)).map(n=>n.id);
  const graph=layerGraph(scene,values);
  const targets=new Map(),canvasEdits=new Map(),incomplete=new Set();
  for(const id of new Set([...ids,...marked,...fallback])){
    const node=graph.nodes.get(id);
    if(!node||node.audio||node.invisible||node.disabled)continue;
    const times=frames.filter(f=>node.cutIn<=f&&f<node.cutOut);
    if(times.length<2)continue;
    const probes=new Set([times[0],times[Math.floor(times.length/2)],times.at(-1)]);
    targets.set(id,{probes,unchanged:[]});
    if(targets.size===8)break;
  }
  return {
    async inspect(page,f,original,signal){
      let rows;
      for(const [id,{probes,unchanged}] of targets){
        if(!probes.has(f))continue;
        signal?.throwIfAborted();
        rows??=layerFrame(graph,values,f).rows;
        const layers=rows.filter(n=>n.visible&&!n.audio&&(!n.group||n.size)&&
          (n.id===id||graph.ancestors(n).some(p=>p.id===id))).map(n=>n.id);
        if(!layers.length)continue;
        const restore=await page.evaluateHandle(ids=>{
          const nodes=[...document.querySelectorAll('#stage > div > [data-layer]')].filter(n=>ids.includes(n.dataset.layer));
          // A batched canvas cannot be hidden independently at the DOM level.
          if(nodes.length!==ids.length||nodes.some(n=>n.matches('canvas[data-single-plane="false"]')))return null;
          const previous=nodes.map(n=>n.getAttribute('style'));
          for(const node of nodes)node.style.setProperty('opacity','0','important');
          return ()=>nodes.forEach((n,i)=>previous[i]===null?n.removeAttribute('style'):n.setAttribute('style',previous[i]));
        },layers);
        if(!await restore.evaluate(fn=>!!fn)){
          await restore.dispose();
          // Hide/move the actual instance on a disposable full frame. The
          // painter still receives its siblings, so solo-only behavior cannot
          // masquerade as an independently editable batch.
          const batch=await page.evaluate(()=>!!document.querySelector('#stage canvas[data-single-plane="false"]'));
          if(!batch)continue;
          const compare=async action=>{
            signal?.throwIfAborted();
            await page.evaluate((f,id,action)=>window.seekFrame(f,id,action),f,id,action);
            const pixels=PNG.sync.read(await page.screenshot({type:'png',optimizeForSpeed:true}));
            return !pixels.data.equals(original.data);
          };
          try{
            const hidden=await compare('hide');
            const moved=await compare('move');
            const last=canvasEdits.get(id);
            if(!last||hidden&&(!last.hidden||moved))canvasEdits.set(id,{id,frame:f,hidden,moved});
            if(!hidden)unchanged.push(f);
            if(moved&&hidden){
              targets.delete(id);
              incomplete.delete(id);
            }
          }catch{
            // A diagnostic pose can itself be outside the project's range.
            // Keep cancellation and restoration failures fatal.
            signal?.throwIfAborted();
            incomplete.add(id);
          }finally{
            await page.evaluate(f=>window.seekFrame(f),f);
          }
          continue;
        }
        try{
          const hidden=PNG.sync.read(await page.screenshot({type:'png',optimizeForSpeed:true}));
          if(hidden.data.equals(original.data))unchanged.push(f);
          else targets.delete(id);
        }finally{
          await restore.evaluate(fn=>fn());
          await restore.dispose();
        }
      }
    },
    report(validation){
      if(canvasEdits.size)validation.canvasEdits=[...canvasEdits.values()];
      for(const id of incomplete)validation.warnings.push(id+' 的合批独立编辑抽检未完成，请手动复核隐藏与位移');
      for(const {id,frame,hidden,moved} of canvasEdits.values()){
        if(hidden&&!moved)validation.warnings.push(id+' 在第 '+frame+' 帧合批绘制时位移没有改变画面，请核对是否逐项使用 row.tr.pivot');
      }
      for(const [id,{unchanged}] of targets){
        if(unchanged.length<2)continue;
        (validation.occlusion??=[]).push({id,frames:unchanged});
        validation.warnings.push(id+' 在第 '+unchanged.join('、')+' 帧隐藏前后成片像素相同，请核对持续遮挡、同色重叠或有意隐藏');
      }
    }
  };
}
