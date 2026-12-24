import {registerBuiltin} from './render-cache.mjs';
import {activeAssetUses} from './src/preflight.mjs';
import {projectView,isMaster} from './src/editions.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bundle,root} from './build.mjs';
import {deliver,still,renderSnapshot} from './delivery.mjs';
import {assetUrl,selectScene} from './src/scene.mjs';
import {readProjectManifest} from '../src/content-project.mjs';
import {extendCatalog} from './src/catalog.mjs';
import {levelDrawingModules} from '../src/legacy-level.mjs';
import {projectArt} from './project-art.mjs';
import {openProject} from './src/project.mjs';
import {validateProject} from './src/contract.mjs';
import {validateRefinement} from '../src/refine-store.mjs';
import {assetFile} from '../src/content-project.mjs';
import {collectCodeVideoFonts,createCodeVideoPipeline,combineCodeVideoInputDigests,attachCodeVideoRuntimeInputs,resolveCodeVideoPipeline} from '../src/code-video-pipeline.mjs';

export {still};

import {mediaType} from './media-library.mjs';

// Take the bytes now. No requests from the browser read the working project.
export async function prepare({directory=root,id,mode='preview',draft,only,timeoutMs=10000}={}) {
  if (!['preview','export','check'].includes(mode) || (mode==='export' && draft!==undefined) ||
      (only!==undefined && (mode!=='check' || typeof only!=='string' || !only)))
    throw Error('模式、草稿或单层检查参数无效');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>120000) throw Error('就绪超时参数无效');
  const project = path.basename(directory);
  try {
    const art = await bundle('src/art.tsx');
    const {default:builtins} = await import('data:text/javascript;base64,'+Buffer.from(art.script).toString('base64'));
    const registry=extendCatalog(builtins,readProjectManifest(directory));
    const saved = openProject(directory,registry);
    const {manifest,revision} = saved;
    const scene = selectScene(manifest,id??manifest.compositions[0]?.id);
    const values = draft===undefined?saved.values:validateRefinement(structuredClone(draft));
    const selected = (draft===undefined?saved.scenes:validateProject(registry,manifest,values)).get(scene.id);
    if (only && !selected.graph.nodes.has(only)) throw Error('找不到检查图层 '+only);
    const assets = new Map();
    function add(file) {
      const url = assetUrl(file);
      if (assets.has(url)) return;
      const location = assetFile(directory,(manifest.publicDir??'public')+'/'+file);
      const type = mediaType(file);
      if (!type) throw Error('未知素材类型 '+file);
      assets.set(url,[type,fs.readFileSync(location)]);
    }
    const requiredFiles=new Set([...activeAssetUses(scene,values,selected.graph)].map(use=>use.asset));
    for(const file of requiredFiles)add(file);
    for (const obj of scene.objects) {
      try {
        for (const item of obj.content?.asset?.options??[])if(!requiredFiles.has(item.path)){
          try{add(item.path);}catch(error){if(error.code!=='ENOENT'&&!/不存在|找不到/.test(error.message))throw error;}
        }
        if (obj.font!==undefined) {
          if (typeof obj.font!=='string' || !/\.(woff2?|ttf|otf)$/i.test(obj.font)) throw Error('无效字体 '+obj.font);
          add(obj.font);
        }
      } catch (error) { throw Error(scene.id+' / '+obj.id+' / '+error.message,{cause:error}); }
    }
    // The bound graph is the source of truth for generated instances and
    // overrides. Include every referenced font before the page is opened.
    const fontPaths=collectCodeVideoFonts(scene,selected.graph.all.filter(row=>!row.removed));
    for (const file of fontPaths) add(file);
    const drawing=projectArt(directory,manifest);
    let {script,inputs,inputDigest}=await bundle(manifest.entry,drawing);
    const staged=levelDrawingModules(drawing.sources);
    if(staged)({script,inputs,inputDigest}=await bundle(manifest.entry,projectArt(directory,manifest,staged)));
    const pipeline=attachCodeVideoRuntimeInputs(resolveCodeVideoPipeline(createCodeVideoPipeline({directory,manifest,scene,fontPaths,mode}),{
      // Preview and still checks need the browser identity. Export also pins
      // the encoder so a later binary replacement cannot change the movie.
      encoder:mode==='export'
    }),{
      digest:combineCodeVideoInputDigests(art.inputDigest,inputDigest),inputs});
    const job = {project,revision,manifest,values,mode,only,timeoutMs,scene:{id:scene.id,
      width:scene.width,height:scene.height,fps:scene.fps,duration:selected.graph.duration},pipeline};
    return registerBuiltin({directory,script,inputs,assets,job,registry});
  } catch (error) { throw Error(project+' / '+(id??'默认合成')+' / '+error.message,{cause:error}); }
}

// Materialize only the requested saved version. Keep selected assets in the
// same immutable snapshot as the script even when another window keeps editing.
export function editionSnapshot(directory,snapshot,choice) {
  if(isMaster(choice))return snapshot;
  const {job,registry}=snapshot,{id}=job.scene;
  const {manifest,values}=projectView({manifest:job.manifest,values:job.values},id,choice);
  const scene=selectScene(manifest,id);
  const bound=validateProject(registry,manifest,values).get(id);
  const assets=new Map();
  function add(file) {
    const url=assetUrl(file);
    if(assets.has(url))return;
    let data=snapshot.assets.get(url);
    if(!data) {
      const type=mediaType(file);
      if(!type)throw Error('未知素材类型 '+file);
      data=[type,fs.readFileSync(assetFile(directory,(manifest.publicDir??'public')+'/'+file))];
    }
    assets.set(url,data);
  }
  for(const {asset} of activeAssetUses(scene,values,bound.graph))add(asset);
  for(const n of scene.objects) {
    try {
      if(n.font)add(n.font);
    } catch(err){throw Error(id+' / '+n.id+' / '+err.message,{cause:err});}
  }
  const fontPaths=collectCodeVideoFonts(scene,bound.graph.all.filter(row=>!row.removed));
  for(const file of fontPaths)add(file);
  const basePipeline=createCodeVideoPipeline({directory,manifest,scene,fontPaths,mode:job.mode});
  const pipeline={...basePipeline,renderer:{...basePipeline.renderer,
    ...(job.pipeline?.renderer?.identity?{identity:job.pipeline.renderer.identity}: {})},
    ...(job.pipeline?.runtimeInputs?{runtimeInputs:job.pipeline.runtimeInputs}: {})};
  pipeline.fingerprint=basePipeline.fingerprint;
  return {...snapshot,assets,job:{...job,manifest,values,pipeline,
    scene:{id,width:scene.width,height:scene.height,fps:scene.fps,duration:bound.graph.duration}}};
}

export async function renderExport({directory,id,...options}) {
  return renderSnapshot(await prepare({directory,id,mode:'export'}),options);
}

// Serve the resulting folder as an HTTP root. Only whitelisted project files
// and the compiled entry are included, with no runtime npm resolution.
export function publishPreview({script,assets,job},folder) {
  fs.mkdirSync(folder);
  for (const [url,[,data]] of assets) {
    const dest = path.join(folder,decodeURIComponent(url));
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,data);
  }
  fs.writeFileSync(path.join(folder,'app.js'),script);
  fs.writeFileSync(path.join(folder,'input.json'),JSON.stringify(job));
  fs.writeFileSync(path.join(folder,'index.html'),'<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>'+
    '<div id="stage"></div><script type="module">import "./app.js";await window.seekFrame(0)</script>');
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const [command,dest,id,frame,argument] = process.argv.slice(2);
  if (command==='export' && dest) {
    const controller=new AbortController();
    process.once('SIGINT',()=>controller.abort());
    const snapshot=await prepare({directory:argument?path.resolve(argument):root,id:id==='-'?undefined:id,mode:'export'});
    await deliver(snapshot,path.resolve(dest),{frame:frame===undefined||frame==='-'?undefined:Number(frame),
      signal:controller.signal,onProgress(stage,n,total){
        if (stage!=='frames'||n%30===0||n===total) console.log(stage,n+'/'+total);
      }});
    console.log(path.resolve(dest));
  } else if (command==='build') {
    const preview = await prepare({id});
    if (!dest) fs.mkdirSync(path.join(root,'dist'),{recursive:true});
    const dir = dest??path.join(root,'dist','preview-'+Date.now());
    publishPreview(preview,dir);
    console.log(dir);
  } else if (command==='still' && dest && frame!==undefined) {
    const snapshot = await prepare({mode:'check',id,only:argument});
    fs.writeFileSync(dest,await still(snapshot,Number(frame)),{flag:'wx'});
  } else throw Error('export output.mp4|output.png [scene|-] [frame|-] [directory] / build [directory] [scene] / still output.png scene frame [layer]');
}
