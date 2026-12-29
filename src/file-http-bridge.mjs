import fs from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const safeToken=(a,b)=>{
  if(typeof a!=='string'||typeof b!=='string'||Buffer.byteLength(a)!==Buffer.byteLength(b))return false;
  return timingSafeEqual(Buffer.from(a),Buffer.from(b));
};

class FileResponse extends EventEmitter {
  constructor(){super();this.destroyed=false;this.headersSent=false;this.statusCode=200;this.headers={};this.chunks=[];}
  setHeader(name,value){this.headers[name]=Array.isArray(value)?value.map(String):String(value);return this;}
  getHeader(name){return this.headers[name]??this.headers[name.toLowerCase()];}
  writeHead(status,headers={}){this.statusCode=status;for(const [name,value] of Object.entries(headers))this.setHeader(name,value);this.headersSent=true;return this;}
  write(value){if(this.destroyed)return false;this.chunks.push(Buffer.isBuffer(value)?value:Buffer.from(String(value)));this.headersSent=true;return true;}
  end(value=''){if(value!==undefined&&value!=='')this.write(value);this.headersSent=true;this.emit('finish');return this;}
  destroy(error){this.destroyed=true;if(error)this.emit('error',error);this.emit('close');}
  body(){return Buffer.concat(this.chunks);}
}

function requestStream(record){
  const body=record.bodyEncoding==='base64'?Buffer.from(record.body??'','base64'):Buffer.from(record.body??'','utf8');
  const req=Readable.from(body.length?[body]:[]);
  req.method=record.method??'GET';
  req.url=record.url??'/';
  req.headers=Object.fromEntries(Object.entries(record.headers??{}).map(([name,value])=>[name.toLowerCase(),value]));
  return req;
}

export function startFileHttpBridge({directory,handle,token=randomBytes(32).toString('hex'),pollMs=25,maxBytes=96*1024*1024}={}){
  if(typeof directory!=='string'||typeof handle!=='function')throw Error('文件 HTTP 通道参数无效');
  fs.rmSync(directory,{recursive:true,force:true});
  const requests=path.join(directory,'requests'),responses=path.join(directory,'responses');
  fs.mkdirSync(requests,{recursive:true,mode:0o700});fs.mkdirSync(responses,{recursive:true,mode:0o700});
  let closed=false,busy=false;
  const processRequests=async()=>{
    if(closed||busy)return;busy=true;
    try{
      for(const name of fs.readdirSync(requests)){
        if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
        const file=path.join(requests,name),stat=fs.lstatSync(file,{throwIfNoEntry:false});
        if(!stat?.isFile())continue;
        let result;
        try{
          if(stat.size>maxBytes)throw Error('请求过大');
          const record=JSON.parse(fs.readFileSync(file,'utf8'));
          fs.rmSync(file,{force:true});
          if(!safeToken(record.token,token))throw Error('文件 HTTP 通道未授权');
          const req=requestStream(record);
          req.headers['x-vb-file-transport']='1';
          const res=new FileResponse();
          await handle(req,res);
          res.setHeader('x-vb-file-transport','1');
          const body=res.body();
          result={ok:true,status:res.statusCode,headers:res.headers,body:body.toString('base64'),bodyEncoding:'base64'};
        }catch(error){
          result={ok:false,error:String(error?.message??error).slice(0,1000)};
          fs.rmSync(file,{force:true});
        }
        const output=path.join(responses,name),temporary=output+'.tmp-'+randomUUID();
        try{fs.writeFileSync(temporary,JSON.stringify(result),{flag:'wx',mode:0o600});fs.renameSync(temporary,output);}
        finally{fs.rmSync(temporary,{force:true});}
      }
    }finally{busy=false;}
  };
  const timer=setInterval(()=>{processRequests().catch(()=>{});},pollMs);
  return {directory,token,close(){if(closed)return;closed=true;clearInterval(timer);fs.rmSync(directory,{recursive:true,force:true});}};
}

export async function requestFileHttp(info,{method='GET',url='/',headers={},body,signal}={}){
  if(info?.transport!=='file-bearer'||typeof info.directory!=='string'||typeof info.token!=='string')throw Error('文件 HTTP 通道信息无效');
  const requests=path.join(info.directory,'requests'),responses=path.join(info.directory,'responses');
  const name=randomUUID()+'.json',request=path.join(requests,name),response=path.join(responses,name),temporary=request+'.tmp-'+randomUUID();
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:ArrayBuffer.isView(body)?Buffer.from(body.buffer,body.byteOffset,body.byteLength):Buffer.from(String(body));
  try{
    const record={token:info.token,method,url,headers:{...headers,'x-vb-file-transport':'1'},...(bytes?{body:bytes.toString('base64'),bodyEncoding:'base64'}:{})};
    fs.writeFileSync(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});fs.renameSync(temporary,request);
    const deadline=Date.now()+(info.timeoutMs??30_000);
    for(;;){
      signal?.throwIfAborted();
      if(Date.now()>deadline)throw Error('文件 HTTP 通道响应超时');
      if(!fs.existsSync(info.directory))throw Error('文件 HTTP 通道已关闭');
      if(fs.existsSync(response)){
        const result=JSON.parse(fs.readFileSync(response,'utf8'));fs.rmSync(response,{force:true});
        if(!result.ok)throw Error(result.error||'文件 HTTP 请求失败');
        const data=Buffer.from(result.body??'',result.bodyEncoding==='base64'?'base64':'utf8');
        return {ok:result.status>=200&&result.status<300,status:result.status,headers:result.headers??{},body:data,
          text:async()=>data.toString('utf8'),json:async()=>JSON.parse(data.toString('utf8'))};
      }
      await delay(25);
    }
  }finally{fs.rmSync(temporary,{force:true});fs.rmSync(request,{force:true});fs.rmSync(response,{force:true});}
}

// Desktop WebViews use the same HTTP-shaped request contract without creating
// request/response files. The native host still forwards JSON over the child
// process stdin, while the editor handler runs entirely in memory.
export async function requestMemoryHttp(handle,{method='GET',url='/',headers={},body,signal}={}){
  if(typeof handle!=='function')throw Error('内存 HTTP 通道参数无效');
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:ArrayBuffer.isView(body)?
    Buffer.from(body.buffer,body.byteOffset,body.byteLength):Buffer.from(String(body));
  const record={method,url,headers:{...headers,'x-vb-file-transport':'1'},...(bytes?{body:bytes.toString('base64'),bodyEncoding:'base64'}:{})};
  const req=requestStream(record);
  req.headers['x-vb-file-transport']='1';
  const res=new FileResponse();
  const abort=()=>res.destroy();
  signal?.addEventListener('abort',abort,{once:true});
  try { await handle(req,res); }
  finally { signal?.removeEventListener('abort',abort); }
  res.setHeader('x-vb-file-transport','1');
  const data=res.body();
  return {ok:res.statusCode>=200&&res.statusCode<300,status:res.statusCode,headers:res.headers,body:data,
    text:async()=>data.toString('utf8'),json:async()=>JSON.parse(data.toString('utf8'))};
}
