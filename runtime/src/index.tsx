import {extendCatalog} from './catalog.mjs';
import drawings from './project-art.mjs';
import builtins,{options} from './art';
import {validateProject} from './contract.mjs';
import {selectScene} from './scene.mjs';
import {createStage} from './Stage';

declare global {
  interface Window {seekFrame:(at:number,subject?:string)=>Promise<unknown>}
}

async function initialize() {
  const response = await fetch('/input.json');
  if (!response.ok) throw Error('工程快照加载失败 '+response.status);
  const {project,manifest,values,scene:{id},mode,only,timeoutMs} = await response.json();
  const scene = selectScene(manifest,id);
  const registry=extendCatalog(builtins,manifest,drawings);
  const bound = validateProject(registry,manifest,values).get(id);
  if (only && (mode!=='check' || !bound.graph.nodes.has(only))) throw Error('无效的单层检查 '+only);
  const render = createStage(document.querySelector('#stage')!,{...scene,mode,timeoutMs,background:manifest.background??options.background});
  return async (at:number,subject?:string)=>{
    try {
      const target=only??subject;
      if(target&&(mode!=='check'||!bound.graph.nodes.has(target)))throw Error('无效的单层检查 '+target);
      return await render(at,()=>bound.frame(at,options,target?[target]:[]));
    } catch (error) {
      throw Error(project+' / '+id+' / 帧 '+at+' / '+String(error));
    }
  };
}

let start:ReturnType<typeof initialize>;
window.seekFrame = async (at,subject)=>{
  start ??= initialize();
  return (await start)(at,subject);
};
