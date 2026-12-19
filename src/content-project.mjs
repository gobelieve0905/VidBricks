import {validateResources} from './resources.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {sourceText} from './files.mjs';
import {contentVersion, isAssetPath, validateContentDefinition} from './content.mjs';

export function readProjectManifest(root) {
  const text = sourceText(root, 'vidbricks-project.json');
  return text ? JSON.parse(text) : null;
}

// Pending historical assets are addressable only by their project-local path.
const staged=new Map();
export function stageAsset(root,name,resolve){
  staged.set(path.resolve(root,name),{root,resolve});
}
export function releaseAssets(root){
  for(const [key,row] of staged)if(row.root===root)staged.delete(key);
}
export function pendingAsset(root,name){
  const row=staged.get(path.resolve(root,name));
  return row?.root===root?row.resolve:undefined;
}
export function assetFile(root,relative) {
  if (!isAssetPath(relative)) throw Error('素材必须是工程内的相对路径');
  let current = root;
  const parts = relative.split('/');
  for (const [index,part] of parts.entries()) {
    current = path.join(current,part);
    const stat = fs.lstatSync(current,{throwIfNoEntry:false});
    if(!stat){
      const row=staged.get(path.resolve(root,relative));
      if(row)return row.resolve();
    }
    if (stat?.isSymbolicLink() || !(index===parts.length-1 ? stat?.isFile() : stat?.isDirectory()))
      throw Error(`找不到工程素材或经过符号链接：${relative}`);
  }
  return current;
}

export function checkProjectContent(root, manifest) {
  const definitions = new Map();
  if (manifest.contentVersion !== undefined && manifest.contentVersion !== contentVersion) throw Error('不支持的内容接口版本');
  const publicDir = manifest.publicDir ?? 'public';
  let publicRoot = root;
  const resources=validateResources(manifest.resources);
  if (manifest.contentVersion === contentVersion||resources.size) {
    if (!isAssetPath(publicDir)) throw Error('素材目录必须是工程内的相对路径');
    for (const part of publicDir.split('/')) {
      publicRoot = path.join(publicRoot, part);
      const stat = fs.lstatSync(publicRoot, {throwIfNoEntry: false});
      if (stat?.isSymbolicLink() || (stat && !stat.isDirectory())) throw Error('素材目录不能是文件或符号链接');
    }
  }
  for(const file of resources)assetFile(publicRoot,file);
  for (const composition of manifest.compositions ?? []) {
    for (const object of composition.objects ?? []) {
      if (object.content === undefined) continue;
      if (manifest.contentVersion !== contentVersion) throw Error('请声明内容接口版本');
      validateContentDefinition(object.content,['Artwork','Video'].includes(object.component));
      definitions.set(object.id, object);
      for (const option of object.content.asset?.options ?? []) {
        try { assetFile(publicRoot,option.path); }
        catch (error) { throw Error(`${error.message}（${composition.id} / ${object.id}）`,{cause:error}); }
      }
    }
  }
  return definitions;
}
