// One observation channel may see pixels from a scoped edit or the exact final
// candidate, without mounting the original project in its workspace.
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {z} from 'zod';
import {auditFields} from '../../src/production-transport.mjs';
import {observationTools,observationQuery,pickQuery} from '../../src/agent-observe.mjs';

export async function withObservationChannel(read,signal,run){
  const token=randomUUID();
  const server=http.createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/'||req.headers.authorization!=='Bearer '+token||req.headers.origin){
      res.writeHead(403).end();return;
    }
    const cancel=new AbortController();
    res.on('close',()=>cancel.abort());
    try{
      let body='';
      for await(const chunk of req.setEncoding('utf8')){
        body+=chunk;
        if(body.length>4_000_000)throw Error('选帧请求过长，请分段读取');
      }
      const {name,args}=JSON.parse(body);
      if(name==='video_check'&&read.check){
        const {review,...asyncFields}=auditFields;
        const query=z.object({...asyncFields,render:z.boolean().optional(),
          frames:z.array(z.number().int().nonnegative()).min(1).optional()}).strict().parse(args);
        const result=await read.check(query,AbortSignal.any([signal,cancel.signal]));
        res.end(JSON.stringify(result));return;
      }
      if(!Object.hasOwn(observationTools,name))throw Error('未知预览请求');
      const query=observationQuery(name,observationTools[name].schema.strict().parse(args));
      const result=await read(name==='video_pick'?'video_frames':name,name==='video_pick'?
        pickQuery(query):query,AbortSignal.any([signal,cancel.signal]),{preview:name==='video_pick'});
      res.end(JSON.stringify(result));
    }catch(error){res.writeHead(400).end(JSON.stringify({error:error.message}));}
  });
  server.listen(0,'127.0.0.1');
  try{
    await once(server,'listening');
    return await run(server.address().port+':'+token);
  }finally{server.close();server.closeAllConnections();}
}
export async function requestObservation(name,args,signal){
  const [port,token]=process.env.VIDBRICKS_OBSERVE.split(':');
  const response=await fetch('http://127.0.0.1:'+Number(port)+'/',{method:'POST',redirect:'error',
    headers:{authorization:'Bearer '+token},body:JSON.stringify({name,args}),signal});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  return data;
}
