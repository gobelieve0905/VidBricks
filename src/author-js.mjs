import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {parse} from '@babel/parser';
import {transform} from 'esbuild';
import puppeteer from 'puppeteer-core';
import {shellPath} from '../scripts/render/prepare.mjs';

const MiB=1024*1024,readLimit=128*MiB,writeLimit=32*MiB;
const areas=['assets','project','work'];
const fail=stderr=>({code:1,stdout:'',stderr});
const message=error=>error?.syscall?'脚本文件操作失败 '+error.code:String(error?.message??error).slice(0,2048);

// Resolve each component against this invocation's private copy. Reject links
// (including another name for the same inode), devices and Windows aliases.
function sandbox(root,signal){
  const original=fs.lstatSync(root);
  if(!original.isDirectory())throw Error('需要独立的脚本工作目录');
  root=fs.realpathSync(root);
  const staged=new Map();
  function lookup(name,dir=false,write=false){
    signal?.throwIfAborted();
    if(typeof name!=='string'||name.length>768||/[\\:*?"<>|\x00-\x1f]/.test(name))throw Error('无效的脚本路径');
    const parts=name.split('/');
    if(!areas.includes(parts[0])||(!dir&&parts.length<2)||parts.length>32||parts.some(p=>!p||p.startsWith('.')||/[ .]$/.test(p)||
      /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(p)))throw Error('请使用 assets/、project/ 或 work/ 下的相对路径');
    if(write&&parts[0]!=='work')throw Error('只能在 work/ 内写入');
    const current=fs.lstatSync(root);
    if(!current.isDirectory()||original.ino!==current.ino||original.dev!==current.dev)throw Error('工作目录已变化');
    let file=root,stat;
    for(let i=0;i<parts.length;i++){
      file=path.join(file,parts[i]);
      stat=fs.lstatSync(file,{throwIfNoEntry:false});
      if(stat&&(dir||i<parts.length-1?!stat.isDirectory():!stat.isFile()||stat.nlink!==1))
        throw Error('禁止链接、设备或路径类型冲突');
    }
    return {file,stat};
  }
  let calls=0,reads=0,writes=0,upload;
  function request({op,name,offset,length,data}){
    signal?.throwIfAborted();
    if(++calls>8192)throw Error('脚本文件操作过多，请分批处理');
    if(op==='list'){
      if(name===''||name==='.')return areas;
      const {file,stat}=lookup(name,true);
      const found=new Set();
      if(stat)for(const entry of fs.readdirSync(file,{withFileTypes:true})){
        if(entry.isDirectory()||entry.isFile()&&fs.lstatSync(path.join(file,entry.name)).nlink===1)found.add(entry.name);
      }
      for(const key of staged.keys())if(key.startsWith(name+'/'))found.add(key.slice(name.length+1).split('/')[0]);
      const list=[...found].sort();
      if(Buffer.byteLength(JSON.stringify(list))>MiB)throw Error('单个目录过大');
      return list;
    }
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<0)
      throw Error('字节区间必须是非负整数');
    if(op==='read'){
      const {file,stat}=lookup(name);
      const prior=staged.get(name);
      const size=prior?.length??stat?.size;
      if(size===undefined)throw Error('文件不存在');
      if(offset>size||length>MiB)throw Error('读取范围超限');
      const n=Math.min(length,size-offset);
      if((reads+=n)>2*readLimit)throw Error('本次读取量超过 256 MiB');
      const bytes=prior?prior.subarray(offset,offset+n):Buffer.alloc(n);
      if(!prior){
        const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants;
        const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
        try{
          const now=fs.fstatSync(fd);
          if(!now.isFile()||now.nlink!==1||stat.dev!==now.dev||stat.ino!==now.ino||stat.size!==now.size||
            fs.readSync(fd,bytes,0,n,offset)!==n)throw Error('读取时文件已变化');
        }finally{fs.closeSync(fd);}
      }
      return {size,data:bytes.toString('base64')};
    }
    if(op!=='write')throw Error('不支持此操作');
    lookup(name,false,true);
    if(length>writeLimit||typeof data!=='string'||data.length>2*MiB)throw Error('单文件最多写入 32 MiB');
    if(!offset){
      if((writes+=length)>4*writeLimit)throw Error('本次写入量超过 128 MiB');
      for(const prior of staged.keys())if(prior.startsWith(name+'/')||name.startsWith(prior+'/'))throw Error('路径类型冲突');
      upload={name,offset:0,bytes:Buffer.alloc(length)};
    }
    const bytes=Buffer.from(data,'base64');
    if(upload?.name!==name||upload.offset!==offset||upload.bytes.length!==length||
      bytes.length>MiB||offset+bytes.length>length)throw Error('写入分段错误');
    upload.offset+=bytes.copy(upload.bytes,offset);
    if(upload.offset===length){staged.set(name,upload.bytes);upload=undefined;}
    return bytes.length;
  }
  return {call(input){
    try{return {value:request(input)};}
    catch(error){return {error:message(error)};}
  },commit(){
    for(const [name,data] of staged){
      const {file}=lookup(name,false,true);
      fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
      lookup(name,false,true);
      const tmp=path.join(path.dirname(file),'.vb-'+randomUUID());
      try{
        fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
        fs.renameSync(tmp,file);
      }finally{fs.rmSync(tmp,{force:true});}
    }
  }};
}

// Runs inside a dedicated web worker in a fresh, opaque browser origin.
// Keep the transport in a private closure, separate from the author's scope.
function workerMain(main){
  self.onmessage=async({data:{port,args,limit}})=>{
    const send=port.postMessage.bind(port);
    self.onmessage=null;
    for(const obj of [self,WorkerGlobalScope.prototype,DedicatedWorkerGlobalScope.prototype]){
      for(const name of ['fetch','XMLHttpRequest','WebSocket','WebSocketStream','WebTransport','EventSource','Worker','SharedWorker',
        'importScripts','indexedDB','caches','navigator','BroadcastChannel','Notification','postMessage','close',
        'webkitRequestFileSystem','webkitRequestFileSystemSync','webkitResolveLocalFileSystemURL','webkitResolveLocalFileSystemSyncURL']){
        if(Object.hasOwn(obj,name))delete obj[name];
      }
    }
    let index=0,stdout='',stderr='',total=0,overflow=false;
    const encoder=new TextEncoder(),pending=new Map();
    port.onmessage=({data:{id,error,value}})=>{
      const job=pending.get(id);
      pending.delete(id);
      if(error)job.reject(Error(error));
      else job.resolve(value);
    };
    const call=(op,name,params={})=>new Promise((resolve,reject)=>{
      const id=++index;
      pending.set(id,{resolve,reject});
      send({id,op,name,...params},params.bytes?[params.bytes.buffer]:[]);
    });
    const writeBytes=(name,input)=>{
      const bytes=ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice():
        input instanceof ArrayBuffer?new Uint8Array(input.slice(0)):Array.isArray(input)?Uint8Array.from(input):null;
      if(!bytes||bytes.length>32*limit)throw Error('请传入不超过 32 MiB 的字节数组');
      return call('write',name,{bytes});
    };
    const vb={args,list:(name='.')=>call('list',name),writeBytes,
      readBytes:(name,offset=0,length)=>call('read',name,{offset,length}),
      readText:async name=>new TextDecoder().decode(await call('read',name,{offset:0})),
      writeText:(name,text)=>{
        if(typeof text!=='string')throw Error('请传入文本');
        return writeBytes(name,encoder.encode(text));
      }};
    function log(error,items){
      const line=items.map(item=>typeof item==='object'?JSON.stringify(item):String(item)).join(' ')+'\n';
      if((total+=encoder.encode(line).length)>limit){overflow=true;throw Error('脚本输出超过 1 MiB');}
      if(error)stderr+=line;else stdout+=line;
    }
    const info=(...items)=>log(false,items),warn=(...items)=>log(true,items);
    self.console={log:info,info,debug:info,warn,error:warn};
    try{
      const result=await main(vb,self.console);
      const output=JSON.stringify({code:0,stdout,stderr,result});
      if(overflow||encoder.encode(output).length>limit)throw Error('脚本输出超过 1 MiB');
      send({output});
    }catch(error){
      const reason=String(error?.message??error).slice(0,2048);
      send({output:JSON.stringify({code:1,stdout,stderr:stderr+reason})});
    }
  };
}

// This page runs only trusted code. Use a separate task queue to enforce
// deadlines and transfer fixed-size blocks across the DevTools boundary.
function supervise({script,args,limit,budget}){
  const url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
  const worker=new Worker(url);
  URL.revokeObjectURL(url);
  const {port1,port2}=new MessageChannel();
  async function request(input){
    const {error,value}=await globalThis.vbIO(input);
    if(error)throw Error(error);
    return value;
  }
  async function io({op,name,offset,length,bytes}){
    if(typeof name!=='string'||name.length>768)throw Error('无效路径');
    if(op==='list')return request({op,name});
    if(op==='read'){
      if(!Number.isSafeInteger(offset)||offset<0||length!==undefined&&(!Number.isSafeInteger(length)||length<0))
        throw Error('字节区间必须是非负整数');
      let result,n=0;
      do{
        const data=await request({op,name,offset:offset+n,length:Math.min(limit,(length??limit)-n)});
        if(!result){
          length=Math.min(length??data.size,data.size-offset);
          if(length>128*limit)throw Error('请用 offset 和 length 分段读取，每次最多 128 MiB');
          result=new Uint8Array(length);
        }
        const chunk=Uint8Array.fromBase64(data.data);
        if(!chunk.length&&length>n)throw Error('文件读取不完整');
        result.set(chunk,n);
        n+=chunk.length;
      }while(n<length);
      return result;
    }
    if(op!=='write'||!(bytes instanceof Uint8Array)||bytes.length>32*limit)throw Error('无效写入');
    for(let offset=0;offset<bytes.length||!offset;offset+=limit){
      await request({op,name,offset,length:bytes.length,data:bytes.subarray(offset,offset+limit).toBase64()});
    }
    return bytes.length;
  }
  return new Promise(resolve=>{
    let ended=false,tail=Promise.resolve();
    function finish(value){
      if(ended)return;
      ended=true;
      clearTimeout(timer);
      worker.terminate();
      port1.close();
      resolve(value);
    }
    const error=(stderr,code=1)=>finish(JSON.stringify({code,stdout:'',stderr}));
    const timer=setTimeout(()=>error('脚本运行超时',124),budget);
    worker.onerror=e=>error(String(e.message).slice(0,2048));
    port1.onmessage=({data})=>{
      tail=tail.then(async()=>{
        if(ended)return;
        if(typeof data.output==='string'){
          if(new TextEncoder().encode(data.output).length>limit)error('脚本输出超过 1 MiB');
          else finish(data.output);
          return;
        }
        try{
          const value=await io(data);
          port1.postMessage({id:data.id,value},value instanceof Uint8Array?[value.buffer]:[]);
        }catch(e){port1.postMessage({id:data.id,error:e.message});}
      });
    };
    worker.postMessage({port:port2,args,limit},[port2]);
  });
}

async function compile(source,language){
  if(!['javascript','typescript'].includes(language))throw Error('需要 javascript 或 typescript');
  if(typeof source!=='string'||Buffer.byteLength(source)>2*MiB)throw Error('脚本源码超过 2 MiB');
  const script=parse(source,{sourceType:'script',strictMode:true,allowReturnOutsideFunction:true,allowAwaitOutsideFunction:true,
    plugins:language==='typescript'?['typescript']:[]});
  const stack=[script.program];
  while(stack.length){
    const item=stack.pop();
    if(item.type==='Import'||item.type==='ImportExpression'||item.type==='TSImportType')throw Error('脚本不允许 import');
    for(const child of Object.values(item)){
      if(Array.isArray(child)){for(const node of child)if(node?.type)stack.push(node);}
      else if(child?.type)stack.push(child);
    }
  }
  const {code}=await transform('async function main(vb,console){\n'+source+'\n}',{
    loader:language==='typescript'?'ts':'js',target:'es2022',legalComments:'none',logLevel:'silent',tsconfigRaw:'{}'
  });
  return '"use strict";\n'+code+'\n('+workerMain.toString()+')(main);';
}

export async function runScript({root,language,source,args=[],signal,timeoutMs=30000}){
  signal?.throwIfAborted();
  let browser,closing;
  try{
    if(!Array.isArray(args)||Buffer.byteLength(JSON.stringify(args))>MiB)throw Error('args 需要不超过 1 MiB 的数组');
    const files=sandbox(root,signal);
    const script=await compile(source,language);
    signal?.throwIfAborted();
    const shell=shellPath();
    if(!shell||!/^chrome-headless-shell(\.exe)?$/.test(path.basename(shell))||!fs.lstatSync(shell,{throwIfNoEntry:false})?.isFile())
      return fail('请在工程库的「插件与工具」里准备离线渲染');
    const budget=Math.min(30000,Math.max(1,Number(timeoutMs)||30000));
    browser=await puppeteer.launch({headless:'shell',executablePath:shell,pipe:true,timeout:15000,protocolTimeout:budget+10000,
      args:['--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>','--host-resolver-rules=MAP * ~NOTFOUND',
        '--disable-background-networking','--disable-gpu','--js-flags=--max-old-space-size=128']});
    signal?.throwIfAborted();
    signal?.addEventListener('abort',close,{once:true});
    const page=await browser.newPage();
    await page.setOfflineMode(true);
    const policy="default-src 'none'; script-src 'none'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
    await page.goto('data:text/html,'+encodeURIComponent('<meta http-equiv="Content-Security-Policy" content="'+policy+'">'));
    await page.exposeFunction('vbIO',files.call);
    const reply=await page.evaluate(supervise,{script,args,limit:MiB,budget});
    signal?.throwIfAborted();
    if(typeof reply!=='string'||Buffer.byteLength(reply)>MiB)return fail('脚本输出超过 1 MiB');
    const output=JSON.parse(reply);
    if(output.code===0)files.commit();
    return output;
  }catch(error){
    signal?.throwIfAborted();
    return fail(message(error));
  }finally{
    signal?.removeEventListener('abort',close);
    await close();
  }
  function close(){return closing??=browser?.close().catch(()=>{});}
}
