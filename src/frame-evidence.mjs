import {PNG} from 'pngjs';
import {hash} from './files.mjs';

// Only the renderer's full PNGs are used as change evidence. Source media,
// isolated layers and crops remain available for inspection in the ledger.
export function croppedView(d){
  const box=d.box??d.crop;
  return !!(d.cropped||box&&(box.x||box.y||box.width!==d.width||box.height!==d.height));
}

function pixels(image,w,h){
  if(typeof image.data!=='string'||!image.data||image.mimeType&&image.mimeType!=='image/png'||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)
    ||w<=0||h<=0||w*h>16_777_216)return;
  try{
    const bytes=Buffer.from(image.data,'base64');
    // Check the actual IHDR before allocating the decoded buffer.
    if(bytes.readUInt32BE(16)!==w||bytes.readUInt32BE(20)!==h)return;
    const {data}=PNG.sync.read(bytes);
    for(let i=3;i<data.length;i+=4)if(data[i]===0)data[i-1]=data[i-2]=data[i-3]=0;
    return hash(data);
  }catch{return undefined;}
}

// O(1) reordering/eviction, including long streams at capacity. Entries own
// no encoded image data, and a frame may occur at several resolutions.
function queue(){
  let first,last;
  return {
    size:0,
    remove(entry=first){
      if(entry.prev)entry.prev.next=entry.next;
      else first=entry.next;
      if(entry.next)entry.next.prev=entry.prev;
      else last=entry.prev;
      this.size--;
      entry.queue=entry.prev=entry.next=undefined;
      return entry;
    },
    add(entry){
      entry.queue?.remove(entry);
      if(last)last.next=entry;
      else first=entry;
      entry.prev=last;
      entry.queue=this;
      last=entry;
      this.size++;
    },
    clear(){first=last=undefined;this.size=0;}
  };
}

export function frameEvidenceIndex(maxFingerprints=65_536){
  const versions=new Map(),cold=queue(),active=queue(),decoded=new Map();
  const limit=Math.max(2,maxFingerprints),protectedLimit=Math.min(limit-2,Math.floor(limit*.75));
  let version=0,evicted=0,unreadable=0;
  const key=(composition,revision)=>JSON.stringify([composition,revision]);
  function protect(entry){
    active.add(entry);
    if(active.size>protectedLimit)cold.add(active.remove());
  }
  function record(d,images){
    if(!d.composition||!d.revision||d.asset||d.layer||d.final===false||d.status==='preview'||croppedView(d))return;
    const id=key(d.composition,d.revision),view=JSON.stringify([d.width??d.w,d.height??d.h,d.w,d.h,d.fps,d.clock]);
    const views=versions.get(id)??new Map(),track=views.get(view)??{id,view,frames:new Map(),maxEdge:Math.max(d.w,d.h)};
    const invalid=new Set();
    for(const [i,{frame}] of d.frames.entries()){
      const image=images[i];
      if(!image||!Number.isSafeInteger(frame)||frame<0)continue;
      const encoded=JSON.stringify([d.w,d.h,image.mimeType,hash(typeof image.data==='string'?image.data:'')]);
      let digest=decoded.get(encoded);
      if(!digest){
        digest=pixels(image,d.w,d.h);
        if(!digest){unreadable++;invalid.add(i);continue;}
        decoded.set(encoded,digest);
        if(decoded.size>512)decoded.delete(decoded.keys().next().value);
      }
      const prior=track.frames.get(frame);
      if(prior){
        if(prior.digest!==digest){prior.digest=digest;version++;}
        prior.queue.add(prior);
        continue;
      }
      const entry={track,frame,digest};
      track.frames.set(frame,entry);
      views.set(view,track);
      versions.set(id,views);
      cold.add(entry);
      version++;
      if(cold.size+active.size>limit){
        const first=cold.remove(),old=first.track;
        old.frames.delete(first.frame);
        if(!old.frames.size){
          const group=versions.get(old.id);
          group.delete(old.view);
          if(!group.size)versions.delete(old.id);
        }
        evicted++;
      }
    }
    return invalid;
  }
  function inspect(composition,revision,frames,accept=()=>true){
    const wanted=new Set(frames);
    if(wanted.size<2)return {status:'insufficient'};
    const requested=[...wanted].sort((a,b)=>a-b);
    const views=versions.get(key(composition,revision)),missing=new Set(requested);
    let status='incompatible',most=0,maxEdge;
    for(const track of views?.values()??[]){
      // Probe the smaller side to avoid scanning a long film for a short
      // review, or all requested frames for each single-use viewport.
      const map=track.frames;
      const ordered=map.size<requested.length?[...map.keys()].filter(f=>wanted.has(f)).sort((a,b)=>a-b):requested.filter(f=>map.has(f));
      if(ordered.length>most){most=ordered.length;maxEdge=track.maxEdge;}
      for(const f of ordered)missing.delete(f);
      if(ordered.length<2)continue;
      const differences=ordered.map((f,i)=>i>0&&map.get(f).digest!==map.get(ordered[i-1]).digest);
      if(differences.some(Boolean)){
        if(accept(ordered,differences)){
          if(ordered.length<=protectedLimit)for(const frame of ordered)protect(map.get(frame));
          return {status:'changed'};
        }
        status='subject';
      }else if(status==='incompatible')status='unchanged';
    }
    if(!missing.size)return status==='subject'||most===requested.length?{status}:{status:'incompatible',maxEdge};
    // Re-reading just the missing frames must not evict their counterparts.
    if(requested.length<=limit)for(const track of views?.values()??[]){
      const map=track.frames;
      for(const frame of map.size<requested.length?map.keys():requested){
        const entry=map.get(frame);
        if(entry?.queue===cold&&wanted.has(frame))cold.add(entry);
      }
    }
    return {status:'missing',missing:[...missing],...(maxEdge?{maxEdge}:{})};
  }
  function reset(){
    for(const map of [versions,cold,active,decoded])map.clear();
    evicted=unreadable=0;
    version++;
  }
  const diagnostics=()=>evicted||unreadable?{frameEvidence:{evicted,unreadable}}:{};
  return {record,inspect,reset,diagnostics,version:()=>version};
}
