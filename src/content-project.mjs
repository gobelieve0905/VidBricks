import fs from 'node:fs';
import path from 'node:path';
import {sourceText} from './files.mjs';
import {contentVersion, isAssetPath, validateContentDefinition} from './content.mjs';

export function readProjectManifest(root) {
  const text = sourceText(root, 'remotion-agent-project.json');
  return text ? JSON.parse(text) : null;
}

export function checkProjectContent(root, manifest) {
  const definitions = new Map();
  if (manifest.contentVersion !== undefined && manifest.contentVersion !== contentVersion) throw Error('不支持的内容接口版本');
  const publicDir = manifest.publicDir ?? 'public';
  let publicRoot = root;
  if (manifest.contentVersion === contentVersion) {
    if (!isAssetPath(publicDir)) throw Error('素材目录必须是工程内的相对路径');
    for (const part of publicDir.split('/')) {
      publicRoot = path.join(publicRoot, part);
      const stat = fs.lstatSync(publicRoot, {throwIfNoEntry: false});
      if (stat?.isSymbolicLink() || (stat && !stat.isDirectory())) throw Error('素材目录不能是文件或符号链接');
    }
  }
  for (const composition of manifest.compositions ?? []) {
    for (const object of composition.objects ?? []) {
      if (object.content === undefined) continue;
      if (manifest.contentVersion !== contentVersion) throw Error('请声明内容接口版本');
      validateContentDefinition(object.content);
      definitions.set(object.id, object);
      for (const option of object.content.asset?.options ?? []) {
        let current = publicRoot;
        const parts = option.path.split('/');
        for (const [index, part] of parts.entries()) {
          current = path.join(current, part);
          const stat = fs.lstatSync(current, {throwIfNoEntry: false});
          if (stat?.isSymbolicLink() || !(index === parts.length - 1 ? stat?.isFile() : stat?.isDirectory())) {
            throw Error(`找不到工程素材或经过符号链接：${option.path}`);
          }
        }
      }
    }
  }
  return definitions;
}
