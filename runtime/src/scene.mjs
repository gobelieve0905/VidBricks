import {isAssetPath} from '../../src/content.mjs';

export function assetUrl(file) {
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
        ![width,height,fps,duration??timing?.duration].every(n=>Number.isSafeInteger(n) && n>0))
      throw Error('合成尺寸、帧率、帧数或 Stage 无效 '+scene.id);
  }
  const scene = manifest.compositions.find(s=>s.id===id);
  if (!scene) throw Error('找不到合成 '+id);
  return scene;
}
