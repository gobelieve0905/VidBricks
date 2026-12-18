import {crc32,deflateRawSync,inflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';

export const digest=data=>createHash('sha256').update(data).digest('hex');
const limit=64*1024*1024;
const filename=Buffer.from('manifest.json');
// V1 is a single, fixed-name ZIP member. No archive path is ever extracted.
export function pack(data){
  const payload=JSON.stringify(data);
  const raw=Buffer.from(JSON.stringify({schema:1,sha256:digest(payload),data}));
  if(raw.length>limit)throw Error('资源合集超过 64 MiB，请拆分导出');
  const bytes=deflateRawSync(raw,{level:4});
  const local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt16LE(33,12);
  local.writeUInt32LE(crc32(raw),14);local.writeUInt32LE(bytes.length,18);
  local.writeUInt32LE(raw.length,22);local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);
  local.copy(central,6,4,30);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+filename.length,12);
  end.writeUInt32LE(local.length+filename.length+bytes.length,16);
  return Buffer.concat([local,filename,bytes,central,filename,end]);
}
export function unpack(bytes){
  const offset=30+filename.length,end=bytes.length-22;
  if(bytes.length<128||bytes.length>limit||bytes.readUInt32LE()!==0x04034b50||
    bytes.readUInt32LE(end)!==0x06054b50||bytes.readUInt16LE(end+10)!==1||
    bytes.readUInt32LE(6)!==8*65536||bytes.readUInt32LE(26)!==filename.length||
    !bytes.subarray(30,offset).equals(filename))throw Error('不支持的资源包格式');
  const central=offset+bytes.readUInt32LE(18);
  if(central!==bytes.readUInt32LE(end+16)||central+46+filename.length!==end||
    bytes.readUInt32LE(central)!==0x02014b50||!bytes.subarray(central+46,end).equals(filename)||
    !bytes.subarray(4,30).equals(bytes.subarray(central+6,central+32)))throw Error('资源包目录损坏');
  const raw=inflateRawSync(bytes.subarray(offset,central),{maxOutputLength:limit});
  if(raw.length!==bytes.readUInt32LE(22)||crc32(raw)!==bytes.readUInt32LE(14))throw Error('资源包损坏');
  const {schema,sha256,data}=JSON.parse(raw,(k,v)=>{
    if(['__proto__','constructor','prototype'].includes(k))throw Error('非法资源字段');
    return v;
  });
  if(schema!==1||digest(JSON.stringify(data))!==sha256)throw Error('资源包版本或校验失败');
  return data;
}
