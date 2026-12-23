import {crc32} from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {assetFile,pendingAsset} from '../src/content-project.mjs';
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
function item(file,fonts=false) {
  const kind=mediaType(file)?.split('/')[0];
  if ((!['image','video','audio'].includes(kind)&&!(fonts&&kind==='font'))||!isAssetPath(file)) return;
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
export function listMedia(root,manifest,{fonts=false}={}) {
  const dir=folder(root,publicPath(manifest),false);
  const result=[];
  function visit(current,prefix) {
    for (const file of fs.readdirSync(current,{withFileTypes:true})) {
      const name=prefix+file.name;
      if (!isAssetPath(name)) continue;
      if (file.isDirectory()) visit(path.join(current,file.name),name+'/');
      else if(file.isFile()&&item(name,fonts)) result.push(item(name,fonts));
    }
  }
  if(dir)visit(dir,'');
  // Only expose pending assets referenced by this version of the document.
  const known=new Set(result.map(f=>f.path));
  for(const scene of manifest.compositions??[])for(const row of scene.objects??[]){
    for(const {path:name} of row.content?.asset?.options??[]){
      if(known.has(name)||!item(name,fonts)||!pendingAsset(root,publicPath(manifest)+'/'+name))continue;
      known.add(name);
      result.push(item(name,fonts));
    }
  }
  return result;
}

// Index only imported media, never drawings, linked files or stock assets.
// Key cached digests by file identity and change time, not just a filename.
const digests=new Map(),publishing=new Map();
async function duplicate(dir,manifest,file,size,digest,fonts){
  const type=mediaType(file);
  for(const entry of await fs.promises.readdir(dir,{withFileTypes:true})){
    const relative='Media/'+entry.name;
    if(!entry.isFile()||!item(relative,fonts)||mediaType(entry.name)!==type||
      manifest.resources?.assets?.[relative]?.removed)continue;
    const target=path.join(dir,entry.name);
    try{
      const stat=await fs.promises.lstat(target,{bigint:true});
      if(!stat.isFile()||Number(stat.size)!==size)continue;
      const key=[target,stat.dev,stat.ino,stat.ctimeNs,stat.mtimeNs,stat.size].join('|');
      let value=digests.get(key);
      if(!value){
        const hash=createHash('sha256');
        for await(const chunk of fs.createReadStream(target,{flags:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)}))hash.update(chunk);
        value=hash.digest('hex');
        const after=await fs.promises.lstat(target,{bigint:true});
        if(after.ino!==stat.ino||after.ctimeNs!==stat.ctimeNs||after.mtimeNs!==stat.mtimeNs||
          after.size!==stat.size||!after.isFile())continue;
        if(digests.size>=2048)digests.delete(digests.keys().next().value);
        digests.set(key,value);
      }
      if(value===digest)return item(relative,fonts);
    }catch(error){
      if(!['ENOENT','EACCES','EBUSY','EPERM','ELOOP'].includes(error.code))throw error;
    }
  }
}
// A browser may display partially decoded PNGs. Verify chunk boundaries and
// checksums before publishing, without allocating a buffer based on image size.
async function checkPng(file,size){
  const fail=()=>{throw Error('图片不完整或已损坏。请重新下载，或用图片编辑器另存为 PNG 后再导入。');};
  const handle=await fs.promises.open(file,'r');
  const buffer=Buffer.allocUnsafe(65536);
  let at=0,hasPixels=false;
  async function read(length){
    if(at+length>size)fail();
    let n=0;
    while(n<length){
      const {bytesRead}=await handle.read(buffer,n,length-n,at+n);
      if(!bytesRead)fail();
      n+=bytesRead;
    }
    at+=length;
    return buffer.subarray(0,length);
  }
  try{
    if((await read(8)).toString('hex')!=='89504e470d0a1a0a')fail();
    while(at<size){
      const header=await read(8);
      let remaining=header.readUInt32BE(0);
      const type=header.toString('latin1',4);
      if(at===16&&(type!=='IHDR'||remaining!==13))fail();
      if(type==='IDAT'&&remaining)hasPixels=true;
      if(type==='IEND'&&remaining)fail();
      let crc=crc32(header.subarray(4));
      while(remaining){
        const chunk=await read(Math.min(remaining,buffer.length));
        crc=crc32(chunk,crc);
        remaining-=chunk.length;
      }
      if((await read(4)).readUInt32BE(0)!==crc)fail();
      if(type==='IEND'&&hasPixels)return;
    }
    fail();
  }finally{await handle.close();}
}

export async function importMedia(root,manifest,name,stream,{reuse=true,fonts=false,approval,canPublish}={}) {
  const file=name.normalize('NFC');
  if (!item(file,fonts)||file.length>150||Buffer.byteLength(file)>225||/[\/<>"|*]/.test(file)||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(file)) throw Error('请使用有效的图片、视频或音频文件名');
  const dir=folder(root,publicPath(manifest)+'/Media',true);
  const temp=path.join(dir,'.'+randomUUID()+'.part');
  const extension=path.extname(file),base=file.slice(0,-extension.length);
  const hash=reuse&&createHash('sha256');
  let size=0,lock,release;
  try {
    await pipeline(stream,async function*(source){
      for await (const chunk of source) {
        size+=chunk.length;
        if(size>1024**3)throw Error('单个素材不能超过 1 GiB');
        if(hash)hash.update(chunk);
        yield chunk;
      }
    },fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
    if (!size) throw Error('不能导入空文件');
    if(approval&&!await approval)throw Error('检查未完成，请重新导入。');
    if(extension.toLowerCase()==='.png')await checkPng(temp,size);
    if(hash){
      const digest=hash.digest('hex');
      lock=dir+'|'+digest;
      while(publishing.has(lock))await publishing.get(lock);
      publishing.set(lock,new Promise(done=>{release=done;}));
      const match=await duplicate(dir,manifest,file,size,digest,fonts);
      if(match)return {...match,reused:true};
    }
    if(canPublish&&!canPublish())throw Error('编辑会话已失效，请重新导入');
    for (let i=1;i<=9999;i++) {
      const filename=base+(i===1?'':' ('+i+')')+extension;
      try {
        fs.linkSync(temp,path.join(dir,filename));
        return item('Media/'+filename,fonts);
      } catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw Error('同名素材过多，请重命名');
  } finally {
    if(release){publishing.delete(lock);release();}
    fs.rmSync(temp,{force:true});
  }
}

export function readMedia(root,manifest,url) {
  if(!url.startsWith('/assets/'))return;
  const file=decodeURIComponent(url.slice(8));
  if(!item(file,true)||assetUrl(file)!==url)return;
  return [mediaType(file),fs.readFileSync(assetFile(root,publicPath(manifest)+'/'+file))];
}

// Fingerprint the same source served by the editor. Prepared assets are
// immutable buffers. For library-only videos stream bytes without staging them.
const preparedHashes=new WeakMap();
export async function videoVersion(root,manifest,assets,url,signal){
  if(!url.startsWith('/assets/'))return;
  const file=decodeURIComponent(url.slice(8));
  if(item(file)?.kind!=='video'||assetUrl(file)!==url)return;
  const buffer=assets.get(url)?.[1];
  if(Buffer.isBuffer(buffer)){
    if(!preparedHashes.has(buffer))preparedHashes.set(buffer,createHash('sha256').update(buffer).digest('hex'));
    return preparedHashes.get(buffer);
  }
  const location=assetFile(root,publicPath(manifest)+'/'+file);
  const digest=createHash('sha256');
  for await(const chunk of fs.createReadStream(location,{signal}))digest.update(chunk);
  return digest.digest('hex');
}
