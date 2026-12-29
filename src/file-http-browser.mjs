import fs from 'node:fs';
import path from 'node:path';

const escapeScript=value=>String(value??'').replace(/<\//g,'<\\/');
const escapeStyle=value=>String(value??'').replace(/<\//g,'<\\/');

export function browserRequestPath(url){
  const pathname=url.protocol==='file:'?url.pathname.replace(/^\/[A-Za-z]:/,''):url.pathname;
  return pathname+url.search;
}

// Build a browser page that speaks the same private file protocol as the Node
// client. A normal browser receives an explicit directory grant. The embedded
// WebView2 path uses its host's message channel and never opens a picker.
export function fileEditorHtml({token,language='zh',ticket='',sequence=0,script='',css='',icon='',claimEditor}={}){
  if(typeof token!=='string'||typeof claimEditor!=='string')throw Error('文件编辑器页面参数无效');
  const encodedIcon=Buffer.from(icon).toString('base64');
  const code=JSON.stringify(String(script)).replace(/<\//g,'<\\/');
  const claim=escapeScript(claimEditor);
  const lang=language==='en'?'en':'zh-CN';
  const title=language==='en'?'Connect VidBricks editor':'连接 VidBricks 编辑器';
  const choose=language==='en'?'Choose the private bridge folder':'选择私有文件通道目录';
  const hint=language==='en'?'Select the folder that contains requests and responses.':'选择包含 requests 和 responses 的目录。';
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${encodedIcon}"><style>${escapeStyle(css)}</style>
<body><main id="workspace"></main><section id="vidbricks-file-connect" style="position:fixed;inset:0;display:grid;place-items:center;background:#202027;color:#eee;font:15px system-ui;z-index:20"><div style="max-width:520px;padding:28px;border:1px solid #555;border-radius:12px;background:#2d2d35"><h1 style="margin-top:0">${title}</h1><p>${hint}</p><button id="vidbricks-file-choose" type="button">${choose}</button><p id="vidbricks-file-error" role="alert"></p></div></section>
<script type="module">
const token=${JSON.stringify(token)},editorCode=${code},boot=${JSON.stringify({ticket,sequence})};
const connect=document.querySelector('#vidbricks-file-connect'),button=document.querySelector('#vidbricks-file-choose'),errorBox=document.querySelector('#vidbricks-file-error');
const requestPath=${browserRequestPath.toString()};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const base64=bytes=>{let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(text);};
const decode=text=>{const raw=atob(text??'');const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return bytes;};
const webview=window.chrome?.webview;
const embeddedScheme=location.protocol==='vidbricks:';
const browserFetch=window.fetch.bind(window);
const pending=new Map();
const pendingSources=new WeakMap();
const imagePlaceholder='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const patchSource=(prototype,property,materialize)=>{
  const descriptor=Object.getOwnPropertyDescriptor(prototype,property);if(!descriptor?.set)return;
  Object.defineProperty(prototype,property,{configurable:true,get:descriptor.get,set(value){
    if(typeof value!=='string'||!value.startsWith('/assets/')){pendingSources.delete(this);return descriptor.set.call(this,value);}
    const target=this,pending=materialize(value).then(url=>{
      if(pendingSources.get(target)===pending)descriptor.set.call(target,url);
      return url;
    });
    pendingSources.set(target,pending);
    descriptor.set.call(target,prototype===HTMLImageElement.prototype?imagePlaceholder:'');
    pending.catch(()=>{});
  }});
};
const originalImageDecode=HTMLImageElement.prototype.decode;
HTMLImageElement.prototype.decode=async function(){
  const pending=pendingSources.get(this);
  if(pending)await pending;
  return originalImageDecode.call(this);
};
webview?.addEventListener('message',event=>{
  const result=typeof event.data==='string'?(()=>{try{return JSON.parse(event.data)}catch{return{}}})():event.data;
  const resolve=pending.get(result?.id);if(!resolve)return;pending.delete(result.id);resolve(result);
});
const nativeRequest=async(input,options={})=>{
  if(!webview){
    if(!embeddedScheme)throw Error(${JSON.stringify(language==='en'?'The embedded editor channel is unavailable.':'内置编辑器通道不可用。')});
    return browserFetch(input,options);
  }
  const url=new URL(typeof input==='string'?input:input.url,location.href),method=options.method||(typeof input==='object'&&input.method)||'GET';
  const headers=Object.fromEntries(new Headers(options.headers??(typeof input==='object'?input.headers:undefined)));
  const body=options.body??(typeof input==='object'?input.body:undefined);
  const bytes=body===undefined?undefined:new Uint8Array(await new Response(body).arrayBuffer());
  const id=crypto.randomUUID(),signal=options.signal;
  const result=await new Promise((resolve,reject)=>{
    const abort=()=>{
      pending.delete(id);
      try{webview.postMessage(JSON.stringify({type:'cancel',id,token}));}catch{}
      reject(signal.reason??Error('文件 HTTP 请求已取消'));
    };
    signal?.addEventListener('abort',abort,{once:true});
    pending.set(id,value=>{signal?.removeEventListener('abort',abort);resolve(value)});
    try{webview.postMessage(JSON.stringify({type:'fetch',id,token,method,url:requestPath(url),headers,...(bytes?{body:base64(bytes),bodyEncoding:'base64'}:{})}));}
    catch(error){pending.delete(id);signal?.removeEventListener('abort',abort);reject(error)}
  });
  if(!result?.ok)throw Error(result?.error??'文件 HTTP 请求失败');
  const payload=decode(result.body??'');
  return new Response(payload,{status:result.status,headers:{...(result.headers??{}),'x-vb-file-transport':'1'}});
};
async function connectFileSystem(){
  if(!window.showDirectoryPicker)throw Error(${JSON.stringify(language==='en'?'This browser does not support the File System Access API.':'当前浏览器不支持文件系统访问，请改用 Chrome 或 Edge。')});
  const root=await window.showDirectoryPicker({id:'vidbricks-editor-bridge',mode:'readwrite'});
  const requests=await root.getDirectoryHandle('requests');
  const responses=await root.getDirectoryHandle('responses');
  const request=async(input,options={})=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href),method=options.method||(typeof input==='object'&&input.method)||'GET';
    const headers=Object.fromEntries(new Headers(options.headers??(typeof input==='object'?input.headers:undefined)));
    const body=options.body??(typeof input==='object'?input.body:undefined);
    const bytes=body===undefined?undefined:new Uint8Array(await new Response(body).arrayBuffer());
    const id=crypto.randomUUID(),name=id+'.json';
    const file=await requests.getFileHandle(name,{create:true}),writer=await file.createWritable();
    const record={token,method,url:requestPath(url),headers};
    if(bytes){record.body=base64(bytes);record.bodyEncoding='base64';}
    await writer.write(JSON.stringify(record));await writer.close();
    const signal=options.signal,deadline=Date.now()+30000;
    for(;;){
      signal?.throwIfAborted();
      if(Date.now()>deadline)throw Error('文件 HTTP 通道响应超时');
      try{
        const result=JSON.parse(await (await (await responses.getFileHandle(name)).getFile()).text());
        const payload=decode(result.body??'');
        await responses.removeEntry(name);
        if(!result.ok)throw Error(result.error??'文件 HTTP 请求失败');
        return new Response(payload,{status:result.status,headers:{...result.headers,'x-vb-file-transport':'1'}});
      }catch(error){
        if(error?.name!=='NotFoundError'&&error?.code!=='ENOENT'&&!/not found/i.test(error?.message??''))throw error;
      }
      await delay(25);
    }
  };
  window.fetch=request;
  const probe=await request('/version');
  if(!probe.ok)throw Error(${JSON.stringify(language==='en'?'The file bridge did not return a valid editor response.':'文件通道没有返回有效的编辑器响应。')});
  const assetCache=new Map();
  const materialize=async value=>{
    if(typeof value!=='string'||!value.startsWith('/assets/'))return value;
    if(!assetCache.has(value))assetCache.set(value,request(value).then(response=>{if(!response.ok)throw Error('素材读取失败');return response.blob();}).then(blob=>URL.createObjectURL(blob)));
    return assetCache.get(value);
  };
  globalThis.__vidbricksAssetBlob=value=>materialize(value);
  globalThis.__vidbricksAssetReady=element=>pendingSources.get(element)??Promise.resolve();
  patchSource(HTMLImageElement.prototype,'src',materialize);patchSource(HTMLMediaElement.prototype,'src',materialize);
  connect.hidden=true;
  if(await (${claim})()){
    const blob=URL.createObjectURL(new Blob([editorCode],{type:'text/javascript'}));
    try{await import(blob);}finally{URL.revokeObjectURL(blob);}
  }
}
async function connectEmbedded(){
 if(!webview&&!embeddedScheme)return;
  try{
    window.fetch=nativeRequest;
    const probe=await nativeRequest('/version');
    if(!probe.ok)throw Error(${JSON.stringify(language==='en'?'The embedded editor did not return a valid response.':'内置编辑器没有返回有效的编辑器响应。')});
    const assetCache=new Map();
    const materialize=async value=>{
      if(typeof value!=='string'||!value.startsWith('/assets/'))return value;
      if(!assetCache.has(value))assetCache.set(value,nativeRequest(value).then(response=>{if(!response.ok)throw Error('素材读取失败');return response.blob();}).then(blob=>URL.createObjectURL(blob)));
      return assetCache.get(value);
    };
    globalThis.__vidbricksAssetBlob=value=>materialize(value);
    globalThis.__vidbricksAssetReady=element=>pendingSources.get(element)??Promise.resolve();
    patchSource(HTMLImageElement.prototype,'src',materialize);patchSource(HTMLMediaElement.prototype,'src',materialize);
    connect.hidden=true;
    if(await (${claim})()){
      const blob=URL.createObjectURL(new Blob([editorCode],{type:'text/javascript'}));
      try{await import(blob);}finally{URL.revokeObjectURL(blob);}
    }
  }catch(error){errorBox.textContent=error?.message??String(error);}
}
if(webview||embeddedScheme)connectEmbedded();
else button.addEventListener('click',()=>connectFileSystem().catch(error=>{errorBox.textContent=error?.message??String(error);}));
</script></body></html>`;
}

export function writeFileEditorPage(options={}){
  if(typeof options.directory!=='string')throw Error('文件编辑器目录无效');
  const browser=path.join(options.directory,'browser');
  fs.mkdirSync(browser,{recursive:true,mode:0o700});
  const file=path.join(browser,'index.html');
  fs.writeFileSync(file,fileEditorHtml(options),{mode:0o600});
  return file;
}
