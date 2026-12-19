import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Only package-owned bytes. The editor bundle may contain private project art.
export function buildIdentity(runtime=import.meta.dirname){
  const parent=path.dirname(runtime);
  const version=JSON.parse(fs.readFileSync(path.join(parent,'package.json'),'utf8')).version;
  if(!/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/.test(version))throw Error('版本号无效');
  const source=path.basename(parent)==='agent'?'desktop':
    path.basename(path.dirname(parent))==='node_modules'?'npm':
    fs.existsSync(path.join(parent,'.git'))?'source':'package';
  const digest=createHash('sha256');
  const modules=[];
  for(const [name,file] of Object.entries({host:'editor.mjs',editor:'src/editor/index.mjs',notes:'src/editor/notes.mjs',
    history:'src/editor/version-panel.mjs',store:'version-store.mjs',usage:'../src/model-usage.mjs'})){
    const target=path.join(runtime,file);
    if(!fs.lstatSync(target,{throwIfNoEntry:false})?.isFile())continue;
    digest.update(name).update(fs.readFileSync(target));modules.push(name);
  }
  return {source,version,build:digest.digest('hex').slice(0,12),modules};
}

export function describeBuild(info,sequence){
  return 'VidBricks '+info.version+' · '+info.source+' · '+info.build+' · p'+sequence+' · '+info.modules.join('/');
}
