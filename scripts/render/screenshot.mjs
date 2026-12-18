import {crc32,inflateSync} from 'node:zlib';
import {PNG} from 'pngjs';

const signature=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const rgb8=Buffer.from([8,2,0,0,0]);
const end=Buffer.from('0000000049454e44ae426082','hex');

// Chromium's fast screenshot path emits non-interlaced RGB8 with the Up
// filter. Fuse unfiltering and RGBA expansion, preserving modulo-256 sums.
// Never use this shortcut for imported media or PNGs with ancillary chunks.
function opaqueScreenshot(bytes,width,height){
  if(bytes.length<57||!bytes.subarray(0,16).equals(signature)||
    bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height||
    !bytes.subarray(24,29).equals(rgb8)||crc32(bytes.subarray(12,29))!==bytes.readUInt32BE(29))return;
  const chunks=[];
  let pos=33;
  while(pos+12<bytes.length){
    const size=bytes.readUInt32BE(pos),next=pos+12+size;
    if(next>bytes.length-12||bytes.toString('latin1',pos+4,pos+8)!=='IDAT'||
      crc32(bytes.subarray(pos+4,next-4))!==bytes.readUInt32BE(next-4))return;
    chunks.push(bytes.subarray(pos+8,next-4));
    pos=next;
  }
  if(!chunks.length||!bytes.subarray(pos).equals(end))return;
  const length=(3*width+1)*height;
  const data=inflateSync(chunks.length===1?chunks[0]:Buffer.concat(chunks),{maxOutputLength:length});
  if(data.length!==length)return;
  const stride=width*4,rgba=Buffer.allocUnsafe(stride*height);
  let src=0,dst=0;
  for(let y=0;y<height;y++){
    const filter=data[src++];
    if(filter!==0&&filter!==2)return;
    const limit=dst+stride;
    if(filter===0||y===0){
      while(dst<limit){
        rgba[dst++]=data[src++];rgba[dst++]=data[src++];rgba[dst++]=data[src++];rgba[dst++]=255;
      }
    }else{
      let prev=dst-stride;
      while(dst<limit){
        rgba[dst++]=data[src++]+rgba[prev++];
        rgba[dst++]=data[src++]+rgba[prev++];
        rgba[dst++]=data[src++]+rgba[prev++];
        rgba[dst++]=255;prev++;
      }
    }
  }
  return rgba;
}

export function screenshotPixels(encoded,width,height){
  const bytes=Buffer.from(encoded.buffer,encoded.byteOffset,encoded.byteLength);
  const fast=opaqueScreenshot(bytes,width,height);
  if(fast)return fast;
  const image=PNG.sync.read(bytes);
  if(image.width!==width||image.height!==height)throw Error('截图尺寸与合成不一致');
  return image.data;
}
