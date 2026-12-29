import {frameDecoder} from '../media-frames.ts';
// Only the isolated frame receives executable drawing bytes. The parent
// accepts completion/error notifications over a private port, never commands.
export function drawingPreview(surface,load){
  let active,sequence=0,seek;
  const assetBridge=`
let __vidbricksPort;
let __vidbricksResolvePort;
const __vidbricksPortReady=new Promise(resolve=>{__vidbricksResolvePort=resolve;});
const __vidbricksAssets=new Map();
const __vidbricksPending=new WeakMap();
const __vidbricksImagePlaceholder='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const __vidbricksAsset=async value=>{
  if(typeof value!=='string'||!value.startsWith('/assets/'))return value;
  if(!__vidbricksPort)await __vidbricksPortReady;
  if(!__vidbricksAssets.has(value))__vidbricksAssets.set(value,new Promise((resolve,reject)=>{
    const id=globalThis.crypto?.randomUUID?.()??Date.now()+'-'+Math.random().toString(16).slice(2);
    const done=event=>{if(event.data?.type!=='vidbricks-asset-result'||event.data.id!==id)return;__vidbricksPort.removeEventListener('message',done);if(!event.data.ok)reject(Error(event.data.error||'素材读取失败'));else resolve(URL.createObjectURL(new Blob([event.data.body],{type:event.data.mime||'application/octet-stream'})));};
    __vidbricksPort.addEventListener('message',done);__vidbricksPort.postMessage({type:'vidbricks-asset',id,path:value});
  }));
  return __vidbricksAssets.get(value);
};
globalThis.__vidbricksAssetBlob=__vidbricksAsset;
globalThis.__vidbricksAssetReady=element=>__vidbricksPending.get(element)??Promise.resolve();
const __vidbricksFetch=globalThis.fetch;
globalThis.fetch=async(input,options)=>{const value=typeof input==='string'?input:input?.url;if(typeof value==='string'&&value.startsWith('/assets/'))return __vidbricksFetch(await __vidbricksAsset(value),options);return __vidbricksFetch(input,options);};
const __vidbricksPatch=(prototype,property,placeholder)=>{const descriptor=Object.getOwnPropertyDescriptor(prototype,property);if(!descriptor?.set)return;Object.defineProperty(prototype,property,{configurable:true,get:descriptor.get,set(value){if(typeof value!=='string'||!value.startsWith('/assets/')){__vidbricksPending.delete(this);return descriptor.set.call(this,value);}const target=this;const pending=__vidbricksAsset(value).then(url=>{if(__vidbricksPending.get(target)===pending)descriptor.set.call(target,url);return url;});__vidbricksPending.set(target,pending);descriptor.set.call(target,placeholder);pending.catch(()=>{});}});};
__vidbricksPatch(HTMLImageElement.prototype,'src',__vidbricksImagePlaceholder);__vidbricksPatch(HTMLMediaElement.prototype,'src','');
const __vidbricksDecode=HTMLImageElement.prototype.decode;
HTMLImageElement.prototype.decode=async function(){const pending=__vidbricksPending.get(this);if(pending&&__vidbricksPort)await pending;return __vidbricksDecode.call(this);};
addEventListener('message',event=>{if(!event.ports?.[0])return;__vidbricksPort=event.ports[0];__vidbricksPort.start?.();__vidbricksResolvePort?.();__vidbricksResolvePort=undefined;});`;
  const decoder=frameDecoder(true);
  function close(){
    seek?.abort();decoder.close();
    if(!active)return;
    active.cancel?.();
    active.port?.close();
    active.frame.remove();
    active=null;
  }
  async function mount(view,manifest){
    const script=await load(manifest);
    if(active!==view)return;
    const {frame}=view;
    const media=location.origin+'/assets/';
    const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: "+media+"; font-src data: blob: "+media+"; media-src blob: "+media+"; base-uri 'none'; form-action 'none'";
    const {port1,port2}=new MessageChannel();
    view.port=port1;
    const ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('TSX 预览初始化超时')),12000);
      view.cancel=()=>{clearTimeout(timer);resolve();};
      port1.onmessage=({data})=>{
        if(data?.ready){clearTimeout(timer);resolve();}
      };
      port1.addEventListener('message',async({data})=>{
        if(data?.type!=='vidbricks-asset'||typeof data.path!=='string')return;
        try{
          if(!data.path.startsWith('/assets/'))throw Error('素材路径无效');
          const response=await fetch(data.path),body=await response.arrayBuffer();
          port1.postMessage({type:'vidbricks-asset-result',id:data.id,ok:response.ok,body,mime:response.headers.get('content-type')||'application/octet-stream',error:response.ok?undefined:'素材读取失败'},[body]);
        }catch(error){port1.postMessage({type:'vidbricks-asset-result',id:data.id,ok:false,error:String(error?.message??error)});}
      });
      port1.start?.();
      frame.onload=()=>{
        frame.onload=null;
        frame.contentWindow.postMessage('stage','*',[port2]);
      };
    });
    frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><style>body{margin:0;overflow:hidden}</style><div id="stage"></div><script>'+assetBridge.replace(/<\/script/gi,'<\\/script')+'</script><script type="module">'+script.replace(/<\/script/gi,'<\\/script')+'</script>';
    surface.insertBefore(frame,surface.querySelector('#hits'));
    return ready;
  }
  async function paint({manifest,values,id,at,solo,playing,settings,visuals=[]}){
    const serial=++sequence;
    if(!active||active.art!==manifest.art){
      close();
      const frame=document.createElement('iframe');
      frame.title='VidBricks TSX';
      frame.setAttribute('sandbox','allow-scripts');
      frame.referrerPolicy='no-referrer';
      frame.style.cssText='position:absolute;inset:0;width:100%;height:100%;border:none;pointer-events:none';
      active={frame,art:manifest.art};
      active.ready=mount(active,manifest);
    }
    const view=active;
    await view.ready;
    if(view!==active||serial!==sequence)return;
    view.cancel?.();
    // Decode on the trusted side. Transfer only local frame pixels to the
    // sandbox, without granting its scripts access to project files or APIs.
    seek?.abort();
    const controller=seek=new AbortController();
    if(view.manifest!==manifest||view.values!==values)decoder.close();
    let frames;
    try{
      frames=await decoder.sample(visuals,settings.fps,controller.signal,settings.timeoutMs,settings.previewScale);
    }catch(err){if(controller.signal.aborted)return;throw err;}
    if(view!==active||serial!==sequence)return;
    const doc=view.manifest===manifest&&view.values===values?undefined:{manifest,values};
    view.manifest=manifest;view.values=values;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('TSX 预览渲染超时')),12000);
      view.cancel=()=>{clearTimeout(timer);resolve();};
      view.port.onmessage=({data})=>{
        if(data?.serial!==serial)return;
        clearTimeout(timer);
        if(data.error)reject(Error(data.error));else resolve(data.bounds);
      };
      view.port.postMessage({serial,doc,id,at,solo,playing,settings:{...settings,frames}});
    });
  }
  return {paint,close};
}
