import {imageBlock} from './agent-delivery.mjs';
import {rasterType} from './image-type.mjs';
import {aiRequestBytes} from './project-size.mjs';

// Only explicit public image blocks. Never follow file paths, resource links,
// URLs, or other transport metadata returned by a client.
function unpack({data,mimeType},remaining){
  if(typeof data!=='string'||!data)return {issue:'unavailable'};
  const prefix=/^data:(image\/[a-z0-9.+-]+);base64,/i.exec(data);
  if(prefix)data=data.slice(prefix[0].length);
  if(data.length>remaining)return {issue:'size'};
  const actual=rasterType(Buffer.from(data.slice(0,24),'base64'));
  if(!actual||mimeType!=null&&mimeType!==actual||prefix&&prefix[1]!==actual||
    !imageBlock({data,mimeType:actual}))return {issue:'format'};
  return {data,mimeType:actual};
}

// Opt-in, per task. Chunks append in message order. A full message replaces
// its own chunks, even when the final revision no longer has pictures.
export function replyImages(capacity=aiRequestBytes){
  const messages=new Map();
  let remaining=capacity;
  function add(blocks,key=Symbol(),replace=false){
    if(!Array.isArray(blocks))return;
    const rows=messages.get(key)??[];
    if(replace){
      for(const row of rows)remaining+=row.data?.length??0;
      rows.length=0;
    }
    for(const block of blocks){
      if(block?.type!=='image')continue;
      const audience=block.annotations?.audience;
      if(audience!=null&&(!Array.isArray(audience)||!audience.includes('user')))continue;
      const row=unpack(block,remaining);
      remaining-=row.data?.length??0;
      rows.push(row);
    }
    if(rows.length)messages.set(key,rows);
    else messages.delete(key);
  }
  return {add,values:()=>Array.from(messages.values()).flat()};
}
