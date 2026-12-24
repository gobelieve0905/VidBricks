import {editProject} from './edit.mjs';
import {movedSubject} from './subject-check.mjs';
import {extendCatalog} from './catalog.mjs';
import drawings from './project-art.mjs';
import builtins,{options} from './art';
import {validateProject} from './contract.mjs';
import {selectScene} from './scene.mjs';
import {createStage} from './Stage';

declare global {
  interface Window {seekFrame:(at:number,subject?:string,move?:boolean|'hide'|'move',operation?:unknown,pass?:'preview'|'export',upcoming?:number[])=>Promise<unknown>}
}

async function initialize() {
  const response = await fetch('/input.json');
  if (!response.ok) throw Error('工程快照加载失败 '+response.status);
  const {project,manifest,values,scene:{id},mode,only,reviewIds,componentExport,timeoutMs,canvasAudit,controlAudit,profile,lookahead} = await response.json();
  const scene = selectScene(manifest,id);
  const registry=extendCatalog(builtins,manifest,drawings);
  const bound = validateProject(registry,manifest,values).get(id);
  if (only && (mode!=='check' || !bound.graph.nodes.has(only))) throw Error('无效的单层检查 '+only);
  const background=componentExport?.transparent?'transparent':manifest.background??options.background;
  const config={...scene,mode,timeoutMs,background,profile,videoSample:bound.videoSample,upcoming:undefined as number[]|undefined};
  // A/B/B/A repeats the same edit across isolated, preview and export
  // passes. Only reuse the binding inside this immutable audit snapshot.
  // Every probe must still execute the painter and read fresh pixels.
  let lastTrial:{key:string;bound:typeof bound}|undefined;
  const render = createStage(document.querySelector('#stage')!,config);
  return async (at:number,subject?:string,move?:boolean|'hide'|'move',operation?:unknown,pass?:'preview'|'export',upcoming?:number[])=>{
    try {
      if(mode==='export'&&lookahead)config.upcoming=upcoming;
      const target=only??subject;
      if(controlAudit){
        if(mode!=='check'||only||move||!['preview','export'].includes(pass??''))throw Error('无效的输出验证');
        config.mode=pass;
        config.background=target?'transparent':background;
      }
      if(operation){
        if(!controlAudit||mode!=='check'||only||move)throw Error('无效的参数验证');
        const key=JSON.stringify([at,operation]);
        if(lastTrial?.key!==key){
          const edited=editProject(registry,manifest,values,id,at,[operation]).values;
          lastTrial={key,bound:validateProject(registry,manifest,edited).get(id)};
        }
        const changed=lastTrial.bound;
        return await render(at,()=>changed.frame(at,options,target?[target]:[]));
      }
      if(typeof move==='string'){
        if(!canvasAudit||only||reviewIds||!target||!bound.graph.nodes.has(target)||!['hide','move'].includes(move))
          throw Error('无效的合成抽检');
        return await render(at,()=>movedSubject(registry,scene,values,bound,options,at,target,move));
      }
      if(target&&(mode!=='check'||!bound.graph.nodes.has(target)))throw Error('无效的单层检查 '+target);
      return await render(at,()=>target&&move?movedSubject(registry,scene,values,bound,options,at,target):bound.frame(at,options,target?[target]:mode==='check'&&reviewIds?reviewIds:componentExport?.ids??[]));
    } catch (error) {
      throw Error(project+' / '+id+' / 帧 '+at+' / '+String(error));
    }
  };
}

let start:ReturnType<typeof initialize>;
window.seekFrame = async (at,subject,move,operation,pass,upcoming)=>{
  start ??= initialize();
  return (await start)(at,subject,move,operation,pass,upcoming);
};
