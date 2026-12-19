// A page retains at most twelve sampled thumbnails, never original video bytes.
const samples=new Map();
async function version(url,signal){
  try{
    const response=await fetch('/video-version'+url,{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
    if(response.ok){
      const {digest}=await response.json();
      if(typeof digest==='string'&&/^[0-9a-f]{64}$/.test(digest))return digest;
    }
  }catch{signal.throwIfAborted();}
}

export async function sampleVideo(url,reference,signal,decode){
  signal.throwIfAborted();
  const digest=await version(url,signal);
  signal.throwIfAborted();
  if(!digest)return decode(url);
  const key=JSON.stringify([url,reference,digest]);
  if(samples.has(key)){
    const hit=samples.get(key);
    samples.delete(key);
    samples.set(key,hit);
    return structuredClone(hit);
  }
  const result=await decode(url);
  signal.throwIfAborted();
  // A replacement during a seek must not populate the old video's entry.
  if(result.image?.length<=380000&&await version(url,signal)===digest){
    samples.set(key,structuredClone(result));
    if(samples.size>12)samples.delete(samples.keys().next().value);
  }
  return result;
}
