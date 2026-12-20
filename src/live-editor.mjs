export function connectEditor(request,read,apply){
  const windowId=crypto.randomUUID();
  let generation=0,previous,version,manifest,reply;
  async function tick(){
    try{
      const s=read();
      if(!s.values&&!reply)return;
      const msg=await request('/refine/sync',{windowId,composition:s.composition,dirty:s.dirty,reply});
      reply=undefined;
      if(!msg.id)return;
      const now=read();
      if(now.values!==previous||now.version!==version||now.manifest!==manifest){
        previous=now.values;version=now.version;manifest=now.manifest;generation++;
      }
      reply={id:msg.id};
      if(!now.values||now.locked)reply.error='VidBricks 正在编辑、预览或保存，请稍后重试';
      else if(msg.type==='snapshot')Object.assign(reply,now,{generation,production:true});
      else if(msg.type==='apply'){
        if(msg.generation!==generation||msg.composition!==now.composition||msg.base!==now.base)reply.error='窗口草稿已变化，请重新读取';
        else try{apply(msg.values,msg.manifest);reply.applied=true}catch(e){reply.error=e.message}
      }
    }catch{/* Disconnected VidBricks should remain editable. */}
    finally{setTimeout(tick,reply?25:500)}
  }
  void tick();
}
