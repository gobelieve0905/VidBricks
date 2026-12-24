import {frameDecoder} from '../media-frames.ts';
// Only the isolated frame receives executable drawing bytes. The parent
// accepts completion/error notifications over a private port, never commands.
export function drawingPreview(surface,load){
  let active,sequence=0,seek;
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
      frame.onload=()=>{
        frame.onload=null;
        frame.contentWindow.postMessage('stage','*',[port2]);
      };
    });
    frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><style>body{margin:0;overflow:hidden}</style><div id="stage"></div><script type="module">'+script.replace(/<\/script/gi,'<\\/script')+'</script>';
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
