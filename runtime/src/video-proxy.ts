// Cache decoded source pixels, before the layer crop/transform. No transcoding,
// frame-rate conversion or writes to the project. A miss always uses the video.
export function videoProxies(budget=48*1024*1024){
  const recent=new Map<number,ImageBitmap>();
  let source='',bytes=0,generation=0,busy=false;
  function reset(){
    generation++;
    for(const bitmap of recent.values())bitmap.close();
    recent.clear();source='';bytes=0;
  }
  function select(src:string){
    if(src!==source){reset();source=src;}
  }
  function read(src:string,seconds:number){
    select(src);
    const hit=recent.get(seconds);
    if(hit){recent.delete(seconds);recent.set(seconds,hit);}
    return hit;
  }
  function warm(video:HTMLVideoElement,seconds:number){
    if(busy||!source||recent.has(seconds)||typeof requestIdleCallback!=='function'||
      typeof createImageBitmap!=='function')return;
    const pixels=video.videoWidth*video.videoHeight;
    if(!pixels||pixels*4>budget||pixels<1920*1080&&video.duration<60)return;
    const epoch=generation;
    busy=true;
    requestIdleCallback(async()=>{
      try{
        if(epoch!==generation||video.getAttribute('src')!==source||video.error||video.seeking||
          video.readyState<2||Math.abs(video.currentTime-seconds)>1e-6)return;
        const bitmap=await createImageBitmap(video);
        const size=bitmap.width*bitmap.height*4;
        if(epoch!==generation||size>budget){bitmap.close();return;}
        recent.set(seconds,bitmap);bytes+=size;
        while(bytes>budget||recent.size>12){
          const key=recent.keys().next().value!,old=recent.get(key)!;
          bytes-=old.width*old.height*4;
          recent.delete(key);old.close();
        }
      }catch{ /* Optional speculation must never block a seek. */ }
      finally{busy=false;}
    });
  }
  return {read,warm,reset};
}
