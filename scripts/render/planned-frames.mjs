import assert from 'node:assert/strict';
import {seekAndCapture} from './surface.mjs';

// The DOM has already been committed at this source time, with fonts, fitting
// and image decoding complete. No markup from a user-supplied renderer qualifies.
export function plannedFrames({plan,info,width,height,timing,record,profile,signal,decode}){
  const {timings}=record;
  const renderer=info.renderer.shell;
  const outstanding=new Map(),fresh=new WeakSet();
  let lastKey,previous,spare,consumed,closed=false;
  let tail=Promise.resolve();
  record.cachedFrames=record.capturedFrames=0;
  async function capture(page,i){
    const start=performance.now(),f=timing.frame(i);
    try{
      signal?.throwIfAborted();
      const result=await page.evaluate(seekAndCapture,{f,index:i,width,height,mode:'screen',dependencies:true,profile});
      if(profile)timings.frames[i]={...result.metrics,evaluateMs:performance.now()-start};
      const key=plan.key(result,renderer);
      const hit=key&&plan.cache.read(key);
      if(hit){
        if(!fresh.has(hit))record.cachedFrames++;
        return {i,key,encoded:hit,start,hit:true};
      }
      let task=key&&outstanding.get(key);
      if(!task){
        task=(async()=>{
          const t=performance.now();
          const encoded=await page.screenshot({type:'png',optimizeForSpeed:true});
          if(profile)timings.frames[i].screenshotMs=performance.now()-t;
          assert.equal(await page.evaluate(()=>document.body.dataset.frame),String(f));
          timings.pngBytes+=encoded.byteLength;
          record.capturedFrames++;
          return encoded;
        })();
        if(key)outstanding.set(key,task);
      }
      return {i,key,encoded:await task,start};
    }catch(error){return {error};}
  }
  // Only the ordered consumer owns the previous frame and decoder. No page
  // can overwrite a buffer still in the encoder pipe.
  async function finish({i,key,encoded,start,hit}){
    if(key&&key===lastKey){
      outstanding.delete(key);
      record.reusedFrames=(record.reusedFrames??0)+1;
      return {i,repeat:true,bytes:previous,ms:performance.now()-start};
    }
    const t=performance.now();
    const recycle=spare;
    spare=undefined;
    const frame=await decode(encoded,recycle);
    if(profile)timings.frames[i].decodeAndWorkerHashMs=performance.now()-t;
    if(key&&!hit){fresh.add(encoded);plan.cache.put(key,encoded);}
    if(key)outstanding.delete(key);
    previous=frame.bytes;lastKey=key;
    return {...frame,i,ms:performance.now()-start};
  }
  return {
    schedule(page,i){
      const captured=capture(page,i);
      // Decoding starts as soon as both the PNG and the ordered decoder
      // are ready. It can overlap the previous write, even on a cache hit.
      const done=tail=Promise.all([tail,captured]).then(([last,next])=>{
        if(last?.error)return last;
        if(next.error||closed)return next;
        signal?.throwIfAborted();
        return finish(next);
      }).catch(error=>({error}));
      return {captured,done};
    },
    consume(frame){
      // This runs after the preceding write callback, never on capture.
      if(!frame.repeat){spare=consumed;consumed=frame.bytes;}
    },
    close(){closed=true;}
  };
}
