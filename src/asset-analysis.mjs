import fs from 'node:fs';
import {PNG} from 'pngjs';
import {assetFile,readProjectManifest} from './content-project.mjs';
import {listMedia} from '../runtime/media-library.mjs';

// Read bounded headers locally. Never evaluate SVG, project scripts, URLs,
// or instructions embedded in a media file.
function header(data,file){
  const svg=/\.svg$/i.test(file)&&data.toString('utf8',0,4096).match(/<svg\s[^>]*?\bviewBox\s*=\s*["']([^"']+)["']/i);
  if(svg){
    const bounds=svg[1].trim().split(/[\s,]+/).map(Number);
    if(bounds.length===4&&bounds.every(Number.isFinite)&&bounds[2]>0&&bounds[3]>0)
      return {viewBox:bounds,orientation:bounds[2]===bounds[3]?'square':bounds[2]>bounds[3]?'landscape':'portrait'};
  }
  if(data.length>=26&&data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&data.toString('ascii',12,16)==='IHDR')
    return {width:data.readUInt32BE(16),height:data.readUInt32BE(20),alphaChannel:[4,6].includes(data[25])};
  if(data.length>=10&&/^GIF8[79]a$/.test(data.toString('ascii',0,6)))
    return {width:data.readUInt16LE(6),height:data.readUInt16LE(8)};
  if(data[0]===255&&data[1]===216){
    for(let i=2;i+9<data.length&&data[i]===255;){
      if(data[i+1]===255){i++;continue}
      const size=data.readUInt16BE(i+2);
      if(size<2||data[i+1]===218)break;
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(data[i+1])&&size>=8)
        return {width:data.readUInt16BE(i+7),height:data.readUInt16BE(i+5)};
      i+=size+2;
    }
  }
  if(data.length>=44&&data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,16)==='WAVEfmt '){
    const bytes=data.readUInt32LE(28);
    for(let i=12;i+8<=data.length;){
      const size=data.readUInt32LE(i+4);
      if(bytes&&data.toString('ascii',i,i+4)==='data')
        return {seconds:size/bytes,channels:data.readUInt16LE(22),sampleRate:data.readUInt32LE(24)};
      i+=8+size+(size%2);
    }
  }
  return {};
}

// A transparent border can be much larger than the visible logo. Report
// actual nonzero alpha bounds, not a guessed subject or an inferred crop.
function alphaBounds(fd,bytes,info){
  if(!info.width||!info.height||info.width*info.height>4_000_000||bytes>8*1024*1024)return {};
  try{
    const data=Buffer.alloc(bytes);
    if(fs.readSync(fd,data,0,bytes,0)!==bytes)return {};
    const image=PNG.sync.read(data);
    let left=image.width,top=image.height,right=-1,bottom=-1,transparent=false;
    for(let y=0,i=3;y<image.height;y++)for(let x=0;x<image.width;x++,i+=4){
      const alpha=image.data[i];
      if(alpha<255)transparent=true;
      if(!alpha)continue;
      left=Math.min(x,left);right=Math.max(x,right);
      top=Math.min(y,top);bottom=Math.max(y,bottom);
    }
    return {transparent,visibleBox:right<0?null:[left,top,right-left+1,bottom-top+1]};
  }catch{return {pixelAnalysis:'unavailable'}}
}

export function describeAsset(root,manifest,item){
  const file=assetFile(root,(manifest.publicDir??'public')+'/'+item.path);
  const fd=fs.openSync(file,'r');
  try{
    const bytes=fs.fstatSync(fd).size;
    const data=Buffer.alloc(Math.min(bytes,65536));
    const info=header(data.subarray(0,fs.readSync(fd,data)),item.path);
    if(info.width&&info.height)info.orientation=info.width===info.height?'square':info.width>info.height?'landscape':'portrait';
    if(Object.hasOwn(info,'alphaChannel'))Object.assign(info,alphaBounds(fd,bytes,info));
    return {...item,bytes,...info};
  }finally{fs.closeSync(fd)}
}

export function inspectAssets(root,{offset=0,limit=30,query,kind}={},inventory){
  const manifest=readProjectManifest(root);
  if(!manifest)throw Error('缺少 VidBricks 工程清单');
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('素材分页参数无效');
  const needle=query?.trim().toLowerCase();
  const allowed=inventory&&new Map(inventory.map(f=>[f.path,f]));
  const files=listMedia(root,manifest).filter(f=>(!allowed||allowed.has(f.path))&&(!kind||f.kind===kind)&&
    (!needle||f.path.toLowerCase().includes(needle)||JSON.stringify(manifest.resources?.assets?.[f.path]??{}).toLowerCase().includes(needle)))
    .map(f=>({...f,source:f.path,...(allowed?{reference:!!allowed.get(f.path)?.reference,required:!!allowed.get(f.path)?.required}:{})}))
    .sort((a,b)=>a.path.localeCompare(b.path));
  return {total:files.length,offset,assets:files.slice(offset,offset+limit).map(item=>describeAsset(root,manifest,item))};
}
