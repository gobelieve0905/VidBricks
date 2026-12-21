import {rate,wave} from '../../../scripts/render/pcm.mjs';
import {mixAudio} from '../../../runtime/audio.mjs';

// Short PCM effects only. Inspect actual samples before trimming the attack.
// No file paths, external decoders or executable codecs from the catalogue.
export function analyzeCue(bytes){
  if(bytes.length>3<<20||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')return;
  let fmt,data;
  for(let p=12;p+8<=bytes.length;){
    const kind=bytes.toString('ascii',p,p+4),length=bytes.readUInt32LE(p+4);
    p+=8;
    if(p+length>bytes.length)return;
    if(kind==='fmt ')fmt=bytes.subarray(p,p+length);
    if(kind==='data')data=bytes.subarray(p,p+length);
    p+=length+(length%2);
  }
  if(!data||!fmt||fmt.length<16||fmt.readUInt16LE(0)!==1||fmt.readUInt16LE(14)!==16)return;
  const channels=fmt.readUInt16LE(2),hz=fmt.readUInt32LE(4),n=data.length/(channels*2);
  if(![1,2].includes(channels)||hz<8000||hz>96000||!Number.isInteger(n)||n>hz*4)return;
  const sample=(i,c)=>data.readInt16LE(2*(i*channels+c));
  const amplitude=new Float32Array(n);
  let peak=0,at=0,clips=0;
  for(let i=0;i<n;i++){
    const a=amplitude[i]=Math.max(Math.abs(sample(i,0)),Math.abs(sample(i,channels-1)));
    if(a>peak){peak=a;at=i;}
    if(a>=32767)clips++;
  }
  if(peak<256||clips>n*.002)return;
  const onset=amplitude.findIndex(v=>v>=peak*.05),end=amplitude.findLastIndex(v=>v>=peak*.01)+1;
  if(end-onset<hz*.012)return;
  let power=0,diff=0;
  for(let i=onset;i<end;i++)for(let c=0;c<channels;c++){
    power+=sample(i,c)**2;
    if(i>onset)diff+=(sample(i,c)-sample(i-1,c))**2;
  }
  const rms=Math.sqrt(power/((end-onset)*channels)),brightness=Math.sqrt(diff/power);
  if(rms<peak*.025||brightness<.002)return;
  const features={onset:onset/hz,attack:(at-onset)/hz,tail:(end-at)/hz,seconds:(end-onset)/hz,
    peak:peak/32768,rms:rms/32768,brightness};
  return {features,render(credit){
    const start=Math.max(0,onset-Math.round(hz*.002)),frames=Math.ceil((Math.min(n,end+hz*.004)-start)*rate/hz);
    const gain=Math.min(23000/peak,5700/rms);
    const samples=new Float32Array(frames*channels);
    for(let i=0;i<frames;i++){
      const pos=start+i*hz/rate,a=Math.floor(pos),b=Math.min(n-1,a+1);
      const fade=Math.min(1,(frames-1-i)/144,i/12);
      for(let c=0;c<channels;c++)samples[i*channels+c]=gain*fade*(sample(a,c)+(pos-a)*(sample(b,c)-sample(a,c)));
    }
    const wav=wave(samples,channels);
    // Keep provenance and the complete licence with the editable audio file.
    const note=Buffer.from(JSON.stringify(credit)+'\0');
    const info=Buffer.alloc(20+note.length+(note.length%2));
    info.write('LIST');info.writeUInt32LE(info.length-8,4);info.write('INFOICMT',8);
    info.writeUInt32LE(note.length,16);note.copy(info,20);
    wav.writeUInt32LE(wav.length+info.length-8,4);
    return Buffer.concat([wav,info]);
  }};
}

export function cueFit(features,query,seconds,fps){
  const {attack,tail,brightness}=features;
  if(features.seconds>seconds||attack>Math.min(.2,seconds*.65))return;
  if(/点击|按键|轻触|tap|click|碰撞|撞击|impact/i.test(query)&&(attack>Math.max(.045,1/fps)||tail>.35))return;
  if(/低沉|厚重|heavy|bass/i.test(query)&&brightness>.32||/清脆|明亮|bright/i.test(query)&&brightness<.09)return;
  return Math.round(10*(1-attack/seconds));
}

// Solo and full mix share the actual scene clock, anchor, parent gain and BGM.
export async function audition(snapshot,id,from,length,signal,decoder){
  const {job}=snapshot;
  const render=ids=>mixAudio({...snapshot,job:{...job,scene:{...job.scene,duration:length},
    componentExport:{offset:from,ids}}},{signal,decoder});
  const solo=await render([id]),mix=await render([]);
  const attack=Math.min(solo.length,Math.ceil(96000/job.scene.fps));
  let peak=0,first=0,power=0,bed=0;
  for(let i=0;i<mix.length;i++){
    if(!Number.isFinite(mix[i])||Math.abs(mix[i])>32112)return;
    const v=solo[i];
    peak=Math.max(peak,Math.abs(v));
    if(i<attack)first=Math.max(first,Math.abs(v));
    if(i<Math.max(attack,9600)){power+=v*v;bed+=(mix[i]-v)**2;}
  }
  if(peak<700||first<peak*.1||power<bed*.1||!power)return;
  return Math.min(5,Math.round(5*power/(bed+power)));
}
