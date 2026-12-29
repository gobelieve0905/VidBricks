import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const sameToken=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));

export class FileMcpServerTransport {
  constructor(){this.pending=undefined;this.closed=false;}
  async start(){}
  async close(){this.closed=true;this.pending?.reject(Error('MCP 文件通道已关闭'));this.pending=undefined;this.onclose?.();}
  async send(message){
    const pending=this.pending;
    if(!pending)return;
    try{
      await pending.reply(message);
      if(message?.id===pending.id){this.pending=undefined;pending.resolve();}
    }catch(error){this.pending=undefined;pending.reject(error);}
  }
  async receive(message,reply){
    if(this.closed)throw Error('MCP 文件通道已关闭');
    if(message&&typeof message==='object'&&Object.hasOwn(message,'id')){
      if(this.pending)throw Error('MCP 文件通道正在处理另一个请求');
      return new Promise((resolve,reject)=>{
        this.pending={id:message.id,reply,resolve,reject};
        try{this.onmessage?.(message);}catch(error){this.pending=undefined;reject(error);}
      });
    }
    this.onmessage?.(message);
  }
}

export class FileMcpClientTransport {
  constructor({directory,token,timeoutMs=30_000}={}){
    if(typeof directory!=='string'||typeof token!=='string'||!token)throw Error('MCP 文件通道信息无效');
    this.directory=directory;this.token=token;this.timeoutMs=timeoutMs;this.closed=false;this.busy=false;
  }
  async start(){
    if(this.closed)throw Error('MCP 文件通道已关闭');
    fs.mkdirSync(path.join(this.directory,'requests'),{recursive:true,mode:0o700});
  }
  async send(message){
    if(this.closed)throw Error('MCP 文件通道已关闭');
    if(this.busy)throw Error('MCP 文件通道暂不支持并发请求');
    this.busy=true;
    const id=randomUUID(),name=id+'.json';
    const requests=path.join(this.directory,'requests'),responses=path.join(this.directory,'responses');
    const request=path.join(requests,name),response=path.join(responses,name),temporary=request+'.tmp-'+randomUUID();
    try{
      fs.writeFileSync(temporary,JSON.stringify({token:this.token,message}),{flag:'wx',mode:0o600});fs.renameSync(temporary,request);
      const deadline=Date.now()+this.timeoutMs;
      for(;;){
        if(Date.now()>deadline)throw Error('MCP 文件通道响应超时');
        if(!fs.existsSync(this.directory))throw Error('MCP 文件通道已关闭');
        if(fs.existsSync(response)){
          const value=JSON.parse(fs.readFileSync(response,'utf8'));fs.rmSync(response,{force:true});
          if(!value.ok)throw Error(value.error||'MCP 文件请求失败');
          for(const message of value.messages??(value.message?[value.message]:[]))this.onmessage?.(message);
          return;
        }
        await delay(20);
      }
    }finally{this.busy=false;fs.rmSync(temporary,{force:true});fs.rmSync(request,{force:true});fs.rmSync(response,{force:true});}
  }
  async close(){this.closed=true;this.onclose?.();}
}

export async function createMcpFileBridge({directory,token,handle,pollMs=20,maxBytes=8_000_000}={}){
  if(typeof directory!=='string'||typeof token!=='string'||typeof handle!=='function')throw Error('MCP 文件桥接参数无效');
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
        let output;
        try{
          if(stat.size>maxBytes)throw Error('MCP 请求过大');
          const input=JSON.parse(fs.readFileSync(file,'utf8'));fs.rmSync(file,{force:true});
          if(!sameToken(input.token,token)||!input.message||typeof input.message!=='object')throw Error('MCP 文件连接未授权');
          const messages=[];
          await handle(input.message,value=>{messages.push(value);});
          output={ok:true,...messages.length?{messages}:{}};
        }catch(error){output={ok:false,error:String(error?.message??error).slice(0,900)};fs.rmSync(file,{force:true});}
        const response=path.join(responses,name),temporary=response+'.tmp-'+randomUUID();
        try{fs.writeFileSync(temporary,JSON.stringify(output),{flag:'wx',mode:0o600});fs.renameSync(temporary,response);}finally{fs.rmSync(temporary,{force:true});}
      }
    }finally{busy=false;}
  };
  const timer=setInterval(()=>{processRequests().catch(()=>{});},pollMs);
  return {directory,token,async close(){if(closed)return;closed=true;clearInterval(timer);fs.rmSync(directory,{recursive:true,force:true});}};
}
