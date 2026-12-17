// Use the audio clock for both the playhead and the speakers. The server mixes
// the current draft with the exact same sample mapping used for delivery.
export function soundtrack() {
  let context,source,cache,request;
  function stop() {
    request?.abort();
    request=undefined;
    if (source) { source.stop();source.disconnect();source=undefined; }
  }
  window.addEventListener('pagehide',()=>{stop();void context?.close();context=undefined;});
  async function start(data,offset,loop) {
    context??=new AudioContext({sampleRate:48000});
    request=new AbortController();
    const {signal}=request;
    const body=JSON.stringify(data);
    await context.resume();
    signal.throwIfAborted();
    if (body!==cache?.body) {
      const response=await fetch('/mix',{method:'POST',headers:{'content-type':'application/json'},body,signal});
      if (!response.ok) throw Error(await response.text());
      const buffer=await context.decodeAudioData(await response.arrayBuffer());
      signal.throwIfAborted();
      cache={body,buffer};
    }
    source=context.createBufferSource();
    source.buffer=cache.buffer;
    source.loop=loop();
    source.connect(context.destination);
    const time=context.currentTime;
    source.start(time,offset);
    return ()=>context.currentTime-time;
  }
  return {start,stop,repeat(enabled){if(source)source.loop=enabled;}};
}
