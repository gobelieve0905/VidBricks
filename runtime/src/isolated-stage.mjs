// This entry is bundled separately. Never import generated components into
// the editor window or give them the editor's storage or request origin.
import {extendCatalog} from './catalog.mjs';
import drawings from './project-art.mjs';
import builtins,{options} from './art.tsx';
import {validateProject} from './contract.mjs';
import {createStage} from './Stage.tsx';

window.addEventListener('message',event=>{
  if(event.source!==parent||!event.ports[0])return;
  const port=event.ports[0];
  let bound,live=false;
  const config={mode:'preview',live:()=>live};
  const stage=createStage(document.querySelector('#stage'),config);
  port.onmessage=async({data:{doc,id,at,solo,playing,serial,settings}})=>{
    try{
      if(doc){
        const registry=extendCatalog(builtins,doc.manifest,drawings);
        bound=validateProject(registry,doc.manifest,doc.values).get(id);
      }
      Object.assign(config,settings);
      live=playing;
      const result=bound.frame(at,options,solo);
      await stage(at,()=>result);
      const bounds=result.visuals.filter(l=>l.canvas&&l.row.hitBox!==undefined).map(({row})=>[row.id,row.hitBox]);
      port.postMessage({serial,bounds});
    }catch(err){port.postMessage({serial,error:String(err).slice(0,600)});}
  };
  port.postMessage({ready:true});
},{once:true});
