export function connectEditor(request,read,apply,applyDrawing,readDrawing,beforeApply){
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
      else if(msg.type==='snapshot'){
        try{
          const pending=msg.includeArt&&readDrawing?await readDrawing(now):undefined;
          const after=read();
          if(after.locked||after.manifest!==now.manifest||after.values!==now.values||after.version!==now.version||after.base!==now.base)
            throw Error('读取绘制期间窗口已变化，请重读');
          Object.assign(reply,now,{generation,production:true,soundTransfer:!!applyDrawing,
            sources:Array.isArray(pending)?pending:pending?.sources,sounds:pending?.sounds});
        }catch(error){reply.error=error.message;}
      }
      else if(msg.type==='apply'){
        if(msg.generation!==generation||msg.composition!==now.composition||msg.base!==now.base)reply.error='窗口草稿已变化，请重新读取';
        else try{
          const checkpoint=beforeApply?await beforeApply(now):undefined;
          let prepared;
          if(msg.drawing||msg.sounds){
            prepared=await applyDrawing(msg,now);
            const after=read();
            if(after.locked||after.manifest!==now.manifest||after.values!==now.values||after.base!==now.base||after.version!==now.version)
              throw Error('准备绘制期间草稿已变化，请重新读取');
          }
          apply(msg.values,msg.manifest,prepared?.sounds);reply.applied=true;
          if(checkpoint)reply.checkpoint=checkpoint;
        }catch(e){reply.error=e.message}
      }
    }catch{/* Disconnected VidBricks should remain editable. */}
    finally{setTimeout(tick,reply?25:500)}
  }
  void tick();
}
