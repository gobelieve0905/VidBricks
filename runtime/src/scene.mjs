import {isAssetPath} from '../../src/content.mjs';

// Only URLs minted by the current stage may bypass project path resolution.
const frameUrls=new Set();
export function frameUrl(blob){
  const url=URL.createObjectURL(blob);
  frameUrls.add(url);
  return {url,release(){frameUrls.delete(url);URL.revokeObjectURL(url);}};
}

export function assetUrl(file) {
  if(frameUrls.has(file))return file;
  if (!isAssetPath(file)) throw Error('无效素材路径 '+file);
  return '/assets/'+file.split('/').map(encodeURIComponent).join('/');
}

// A project chooses data and a known entry, never an arbitrary script to run.
export function selectScene(manifest,id) {
  if (manifest.runtimeVersion!==1 || manifest.entry!=='src/index.tsx')
    throw Error('不支持的运行时版本或入口 '+manifest.runtimeVersion+' / '+manifest.entry);
  if (!manifest.compositions?.length) throw Error('工程缺少合成');
  for (const scene of manifest.compositions) {
    const {width,height,fps,duration,timing} = scene;
    if (scene.layerVersion!==1) throw Error('需要图层接口 v1 '+scene.id);
    if (scene.layerEntry!=='src/Stage.tsx' ||
        !Number.isFinite(fps)||fps<=0||![width,height,duration??timing?.duration].every(n=>Number.isSafeInteger(n) && n>0))
      throw Error('合成尺寸、帧率、帧数或 Stage 无效 '+scene.id);
  }
  const scene = manifest.compositions.find(s=>s.id===id);
  if (!scene) throw Error('找不到合成 '+id);
  return scene;
}

// Use identical framing in the replacement dialog, live stage and export.
export function mediaStyle(crop){
  const point=(crop?.x??50)+'% '+(crop?.y??50)+'%';
  const x=crop?.zoom??100,y=crop?.zoomY??x;
  return {width:'100%',height:'100%',objectFit:crop?.fit??'cover',objectPosition:point,
    transform:x===100&&y===100?'none':'scale('+x/100+','+y/100+')',transformOrigin:point};
}
