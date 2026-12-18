import {crc32,inflateSync} from 'node:zlib';
import {endianness} from 'node:os';
import {PNG} from 'pngjs';

const littleEndian=endianness()==='LE';
const signature=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const rgb8=Buffer.from([8,2,0,0,0]);
const end=Buffer.from('0000000049454e44ae426082','hex');

// Chromium's fast screenshot path emits non-interlaced RGB8 with the Up
// filter. Fuse unfiltering and RGBA expansion, preserving modulo-256 sums.
// Never use this shortcut for imported media or PNGs with ancillary chunks.
function opaqueScreenshot(bytes,width,height,reusable){
  if(!littleEndian||bytes.length<57||!bytes.subarray(0,16).equals(signature)||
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
  const data=inflateSync(chunks.length===1?chunks[0]:Buffer.concat(chunks),{maxOutputLength:length,chunkSize:Math.max(64,Math.min(length+1,8*1024*1024))});
  if(data.length!==length)return;
  const rgba=reusable?.length===width*height*4&&reusable.byteOffset%4===0
    ?reusable:Buffer.allocUnsafe(width*height*4);
  const pixels=new Uint32Array(rgba.buffer,rgba.byteOffset,width*height);
  const input=new DataView(data.buffer,data.byteOffset,data.byteLength);
  let src=0,dst=0;
  for(let y=0;y<height;y++){
    const filter=data[src++];
    if(filter!==0&&filter!==2)return;
    const limit=dst+width;
    if(filter===0||y===0){
      for(;dst<limit;dst++,src+=3)
        pixels[dst]=data[src]|(data[src+1]<<8)|(data[src+2]<<16)|0xff000000;
    }else{
      // RGB rows are unaligned. Mask R/B separately from G so each channel
      // wraps independently. The fourth byte of the load never contributes.
      for(;dst<limit-1;dst++,src+=3){
        const delta=input.getUint32(src,true),above=pixels[dst-width];
        const rb=((delta&0xff00ff)+(above&0xff00ff))&0xff00ff;
        const green=((delta&0xff00)+(above&0xff00))&0xff00;
        pixels[dst]=rb|green|0xff000000;
      }
      // A three-byte tail avoids reading beyond the last scanline.
      const prev=pixels[dst-width];
      const r=data[src++]+(prev&255),g=data[src++]+((prev>>>8)&255),b=data[src++]+((prev>>>16)&255);
      pixels[dst++]=(r&255)|((g&255)<<8)|((b&255)<<16)|0xff000000;
    }
  }
  return rgba;
}

export function screenshotPixels(encoded,width,height,reusable){
  const bytes=Buffer.from(encoded.buffer,encoded.byteOffset,encoded.byteLength);
  const fast=opaqueScreenshot(bytes,width,height,reusable);
  if(fast)return fast;
  const image=PNG.sync.read(bytes);
  if(image.width!==width||image.height!==height)throw Error('截图尺寸与合成不一致');
  return image.data;
}
