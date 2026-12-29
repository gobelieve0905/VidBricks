import {randomUUID} from 'node:crypto';

// Keep the claim alive with the HTTP connection. Background tabs don't need
// timers and a duplicated tab cannot inherit its parent's sessionStorage key.
export function editorSession(){
  let owner,epoch=0;
  function accept(req,res){
    if(owner)return res.writeHead(409).end();
    const key=randomUUID();
    epoch++;
    owner=key;
    if(req.headers['x-vb-file-transport']==='1'){
      res.writeHead(200,{'content-type':'text/plain','x-editor-session':key});
      return res.end(' ');
    }
    const ping=setInterval(()=>res.write(' '),15000);
    ping.unref();
    res.once('close',()=>{clearInterval(ping);if(owner===key)owner=undefined;});
    res.writeHead(200,{'content-type':'text/plain','x-editor-session':key});
    res.write(' ');
  }
  return {accept,active:()=>!!owner,epoch:()=>epoch,release:()=>{owner=undefined;},allows:req=>(!epoch||!!owner)&&req.headers['x-editor-session']===owner};
}

// Embedded before the patchable editor bundle. A busy page is not a failed
// update and must never participate in hotfix rollback or Agent registration.
export async function claimEditor(){
  const http=window.fetch.bind(window);
  const controller=new AbortController();
  let leaving=false;
  addEventListener('pagehide',()=>{leaving=true;controller.abort();});
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  const blocked=message=>{
    document.title='VidBricks';
    const box=document.createElement('section');
    box.style.cssText='padding:48px;color:#eee;background:#202027;font:15px system-ui';
    box.textContent=message;
    const retry=document.createElement('button');
    retry.textContent=document.documentElement.lang.startsWith('en')?'Retry':'重试';
    retry.style.marginLeft='16px';
    retry.onclick=()=>location.reload();
    box.append(retry);
    document.body.replaceChildren(box);
  };
  const en=document.documentElement.lang.startsWith('en');
  let response;
  for(let n=0;n<4;n++){
    response=await http('/editor-session',{signal:controller.signal});
    if(response.status!==409)break;
    await new Promise(resolve=>setTimeout(resolve,90));
  }
  const key=response.headers.get('x-editor-session');
  if(!response.ok||!key){
    blocked(en?'This project is already open. Return to its editor.':'此工程已打开，请回到原编辑器。');
    return false;
  }
  window.fetch=(input,options)=>{
    if(typeof input!=='string'||!input.startsWith('/')||options?.method!=='POST'||
       new URL(input,location.href).origin!==location.origin)return http(input,options);
    const headers=new Headers(options.headers);
    headers.set('x-editor-session',key);
    return http(input,{...options,headers});
  };
  if(response.headers.get('x-vb-file-transport')==='1')return true;
  void (async()=>{
    const stream=response.body.getReader();
    try{while(!(await stream.read()).done){ /* connection owned by this document */ }}
    catch{/* page closed or server restarted */}
    if(leaving)return;
    window.dispatchEvent(new Event('vidbricks-disconnected'));
    blocked(en?'Editor disconnected. Reconnect before editing.':'编辑器连接已断开，请重新连接后编辑。');
  })();
  return true;
}
