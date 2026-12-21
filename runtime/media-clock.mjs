// Presentation timestamps of a single continuous ISO BMFF video track.
// Leave fragmented files, edits and unsupported layouts on the explicit
// seconds/fps clock. Never interpret offsets as file paths or execute media.
function* boxes(data,name){
  if(!data)return;
  for(let p=0;p+8<=data.length;){
    let size=data.readUInt32BE(p),header=8;
    if(size===1){
      if(p+16>data.length)return;
      size=Number(data.readBigUInt64BE(p+8));header=16;
    }else if(size===0)size=data.length-p;
    if(size<header||size>data.length-p)return;
    if(data.toString('latin1',p+4,p+8)===name)yield data.subarray(p+header,p+size);
    p+=size;
  }
}
const box=(data,name)=>boxes(data,name).next().value;
function table(data,visit){
  if(!data||data.length<8||data.readUInt32BE(4)!==(data.length-8)/8)return false;
  for(let i=8;i<data.length;i+=8){
    const count=data.readUInt32BE(i),n=data[0]===1?data.readInt32BE(i+4):data.readUInt32BE(i+4);
    if(!count||!visit(count,n))return false;
  }
  return true;
}
export function mediaClock(bytes,duration){
  const movie=box(bytes,'moov');
  if(!movie||box(movie,'mvex'))return;
  const tracks=[...boxes(movie,'trak')].filter(t=>box(box(t,'mdia'),'hdlr')?.toString('latin1',8,12)==='vide');
  if(tracks.length!==1)return;
  const [track]=tracks,media=box(track,'mdia'),header=box(media,'mdhd');
  if(!header)return;
  const offset=header[0]===1?20:12;
  if(header.length<offset+4)return;
  const scale=header.readUInt32BE(offset);
  const samples=box(box(media,'minf'),'stbl');
  const times=box(samples,'stts'),composition=box(samples,'ctts');
  let length=0,ticks=0;
  if(!scale||!table(times,(count,delta)=>{
    length+=count;ticks+=count*delta;
    return length<=2_000_000&&delta>0&&Number.isSafeInteger(ticks);
  })||!length||ticks/scale>duration+.003)return;
  // An audio tail can extend the movie beyond the last video sample. Check
  // the video track's own duration, and reject trims or non-unit edit rates.
  const movieHeader=box(movie,'mvhd'),trackHeader=box(track,'tkhd');
  const edits=box(box(track,'edts'),'elst');
  if(edits||Math.abs(ticks/scale-duration)>.003){
    if(!movieHeader||!trackHeader)return;
    const m=movieHeader[0]===1?20:12,t=trackHeader[0]===1?28:20;
    if(movieHeader.length<m+4||trackHeader.length<t+(t===28?8:4))return;
    const units=movieHeader.readUInt32BE(m);
    const span=t===28?Number(trackHeader.readBigUInt64BE(t)):trackHeader.readUInt32BE(t);
    if(!units||Math.abs(span-units*ticks/scale)>1.01)return;
  }
  const starts=new Float64Array(length);
  let i=0,time=0;
  table(times,(count,delta)=>{
    for(let j=0;j<count;j++){starts[i++]=time;time+=delta;}
    return true;
  });
  if(composition){
    i=0;
    if(!table(composition,(count,shift)=>{
      if(i+count>length)return false;
      for(let j=0;j<count;j++)starts[i++]+=shift;
      return true;
    })||i!==length)return;
    starts.sort();
  }
  const zero=starts[0];
  if(edits){
    const wide=edits[0]===1;
    if(edits.length!==(wide?28:20)||edits.readUInt32BE(4)!==1||
      edits.readUInt32BE(edits.length-4)!==65536||
      (wide?Number(edits.readBigInt64BE(16)):edits.readInt32BE(12))!==zero)return;
  }
  for(let k=0;k<length;k++){
    starts[k]=(starts[k]-zero)/scale;
    if(k&&starts[k]<=starts[k-1]||starts[k]>=duration)return;
  }
  // Keep the public return type compatible with atTime and indexed callers.
  starts.duration=ticks/scale;
  return starts;
}
export function atTime(starts,seconds){
  let lo=0,hi=starts.length;
  while(lo+1<hi){
    const mid=(lo+hi)>>>1;
    if(starts[mid]<=seconds)lo=mid;
    else hi=mid;
  }
  return lo;
}
