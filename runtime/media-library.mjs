import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {assetFile} from '../src/content-project.mjs';
import {isAssetPath} from '../src/content.mjs';
import {assetUrl} from './src/scene.mjs';

export const mime = {
  svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',
  avif:'image/avif',webp:'image/webp',mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',
  wav:'audio/wav',aac:'audio/aac',flac:'audio/flac',m4a:'audio/mp4',mp3:'audio/mpeg',ogg:'audio/ogg',
  opus:'audio/ogg',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf'
};
export function mediaType(file) {
  const extension=path.extname(file).slice(1).toLowerCase();
  return Object.hasOwn(mime,extension)?mime[extension]:null;
}
const publicPath=manifest=>manifest.publicDir??'public';
function item(file) {
  const kind=mediaType(file)?.split('/')[0];
  if (!['image','video','audio'].includes(kind)||!isAssetPath(file)) return;
  return {path:file,kind,name:path.posix.basename(file)};
}
function folder(root,relative,create) {
  if (!isAssetPath(relative)) throw Error('无效素材目录');
  let current=root;
  for (const part of relative.split('/')) {
    current=path.join(current,part);
    if (create&&!fs.existsSync(current)) fs.mkdirSync(current);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if (!stat) return null;
    if (!stat.isDirectory()) throw Error('素材目录不能经过符号链接');
  }
  return current;
}

// The media folder is the library. Importing never mutates the timeline or its
// revision, and removing the last instance never removes an imported file.
export function listMedia(root,manifest) {
  const dir=folder(root,publicPath(manifest),false);
  const result=[];
  function visit(current,prefix) {
    for (const file of fs.readdirSync(current,{withFileTypes:true})) {
      const name=prefix+file.name;
      if (!isAssetPath(name)) continue;
      if (file.isDirectory()) visit(path.join(current,file.name),name+'/');
      else if(file.isFile()&&item(name)) result.push(item(name));
    }
  }
  if(dir)visit(dir,'');
  return result;
}

export async function importMedia(root,manifest,name,stream) {
  const file=name.normalize('NFC');
  if (!item(file)||file.length>150||Buffer.byteLength(file)>225||/[\/<>"|*]/.test(file)||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(file)) throw Error('请使用有效的图片、视频或音频文件名');
  const dir=folder(root,publicPath(manifest)+'/Media',true);
  const temp=path.join(dir,'.'+randomUUID()+'.part');
  const extension=path.extname(file),base=file.slice(0,-extension.length);
  let size=0;
  try {
    await pipeline(stream,async function*(source){
      for await (const chunk of source) {
        size+=chunk.length;
        if(size>1024**3)throw Error('单个素材不能超过 1 GiB');
        yield chunk;
      }
    },fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
    if (!size) throw Error('不能导入空文件');
    for (let i=1;i<=9999;i++) {
      const filename=base+(i===1?'':' ('+i+')')+extension;
      try {
        fs.linkSync(temp,path.join(dir,filename));
        return item('Media/'+filename);
      } catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw Error('同名素材过多，请重命名');
  } finally {fs.rmSync(temp,{force:true});}
}

export function readMedia(root,manifest,url) {
  if(!url.startsWith('/assets/'))return;
  const file=decodeURIComponent(url.slice(8));
  if(!item(file)||assetUrl(file)!==url)return;
  return [mediaType(file),fs.readFileSync(assetFile(root,publicPath(manifest)+'/'+file))];
}
