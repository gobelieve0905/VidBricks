// Shared browser / Node renderer. Note rows: start, length, MIDI, gain, end MIDI.
// Music uses beats, effects use seconds. All randomness is local to a render.
const rate=48000,tau=Math.PI*2;
export const presets=['coin','jump','impact','sweep','reward','arcade','dream'];
export function score(style){
  const fx={
    coin:[['bell',[[0,.11,83,.5],[.09,.48,88,.65]]]],
    jump:[['pulse',[[0,.29,54,.42,82]]]],
    impact:[['sine',[[0,.42,54,.9,21]]],['noise',[[0,.25,70,.45]]]],
    sweep:[['noise',[[0,.51,35,.54,96]],.25],['sine',[[.12,.4,48,.23,80]],.18]],
    reward:[['bell',[60,64,67,72,76,79,84].map((n,i)=>[i*.083,.86,n,.45])]]
  };
  if(Object.hasOwn(fx,style))return {kind:'sfx',tracks:fx[style].map(([wave,notes,attack])=>({wave,notes,attack}))};
  const soft=style==='dream',bass=[],lead=[],keys=[],drum=[],hat=[];
  const melody=soft?[76,0,72,74,0,79,0,0]:[76,79,81,0,84,81,0,79];
  for(const [bar,root] of [33,29,36,31,33,29,38,31].entries()){
    const chord=[root,root+([33,38].includes(root)?3:4),root+7];
    for(let i=0;i<8;i++){
      const at=bar*4+i/2;
      if(i%2===0)bass.push([at,.86,root+(i===6?7:0),.29]);
      keys.push([at,.72,chord[i%3]+24,.16]);
      const note=melody[i];
      if(note)lead.push([at,melody[i+1]===0?.82:.39,bar%2?chord[(i+bar)%3]+36:note+(bar===4?-5:0),.22]);
      if(i%4===0||i===5&&!soft)drum.push([at,.39,47,.6,25]);
      if(i%2)hat.push([at,.105,100,soft?.035:.09]);
    }
  }
  return {kind:'music',bpm:soft?96:128,beats:32,tracks:[
    {wave:'sine',notes:bass},{wave:soft?'bell':'pulse',notes:lead},
    {wave:'bell',notes:keys},{wave:'sine',notes:drum},{wave:'noise',notes:hat}]};
}
function num(x,min,max){
  if(!Number.isFinite(x)||x<min||x>max)throw Error('音频参数范围 '+min+' – '+max);
  return x;
}
// One editable asset per authored voice. Preserve a common end time so
// looping stems keep their phase even when their final notes differ.
export function stems(recipe){
  const {tracks}=recipe;
  // Arrangement splits each voice into a single-track synth call.
  if(!Array.isArray(tracks)||!tracks.length)throw Error('至少需要一条声部');
  if(tracks.length===1)return [recipe];
  const seconds=recipe.seconds??(recipe.kind==='sfx'?tracks.reduce((end,t)=>
    t.notes.reduce((max,[at,len])=>Math.max(max,at+len),end),0):undefined);
  return tracks.map(track=>({...recipe,...(seconds==null?{}:{seconds}),tracks:[track]}));
}
export function synth(recipe){
  const {kind,tracks,bpm=120,transpose=0,gain=1,seed=1}=recipe;
  const music=kind==='music';
  if(!['music','sfx'].includes(kind)||!Array.isArray(tracks)||!tracks.length||tracks.length>32)throw Error('需要 music 或 sfx 和 1–32 条声部');
  const unit=music?60/num(bpm,40,240):1;
  const cycle=music?num(recipe.beats,.25,512)*unit:0;
  let random=num(seed,0,4294967295)>>>0,tail=0,count=0;
  num(transpose,-24,24);num(gain,0,2);
  const hz=n=>440*2**((num(n,0,127)+transpose-69)/12);
  const voices=[];
  for(const {wave,notes,attack=.003,decay=wave==='bell'?5:1,brightness=.7} of tracks){
    if(!['sine','triangle','pulse','bell','noise','saw'].includes(wave)||!Array.isArray(notes))throw Error('不支持的波形或音符');
    num(attack,0,10);num(decay,0,40);num(brightness,0,1);
    for(const [at,len,pitch,volume=.3,end=pitch] of notes){
      const start=num(at,0,512)*unit,d=num(len,.001,512)*unit;
      if(++count>8192||music&&start>=cycle)throw Error('音符过多或起点超出乐段');
      tail=Math.max(tail,start+d);
      voices.push({wave,start,d,f:hz(pitch),to:hz(end),volume:num(volume,0,1),attack,decay,brightness});
    }
  }
  const seconds=num(recipe.seconds??(cycle||tail),.01,60);
  const samples=new Float32Array(Math.round(rate*seconds));
  let work=0;
  for(const {wave,start,d,f,to,volume,attack,decay,brightness} of voices){
    for(let offset=start;offset<seconds;offset+=cycle||seconds){
      const first=Math.round(offset*rate),length=Math.min(samples.length-first,Math.round(d*rate));
      if((work+=length)>rate*360)throw Error('音频复音超出预算');
      let low=0;
      for(let i=0;i<length;i++){
        const t=i/rate,u=t/d,p=tau*t*(f+(to-f)*u/2),s=Math.sin(p);
        let x=s;
        if(wave==='bell')x+=.36*Math.sin(2.003*p)+.15*Math.sin(4.01*p);
        if(wave==='pulse')x=Math.tanh(2*s);
        if(wave==='triangle')x=Math.asin(s)*2/Math.PI;
        if(wave==='saw')x=2*((p/tau)%1)-1;
        if(wave==='noise')x=(random=(Math.imul(random,1664525)+1013904223)>>>0)/2147483648-1;
        low+=(x-low)*(.02+.98*brightness);
        samples[first+i]+=low*volume*Math.exp(-decay*u)*Math.min(1,t/Math.max(.001,attack),(length-i)/480);
      }
    }
  }
  if(!work)throw Error('没有可播放的音符');
  return encode(samples,recipe,gain*(music?.38:.72));
}

// RIFF readers skip the optional vbS1 chunk. Preserve the score across resource exchanges.
function encode(samples,recipe,level){
  const json=new TextEncoder().encode(JSON.stringify(recipe));
  if(json.length>262144)throw Error('音频配方超过 256 KiB');
  const end=44+samples.length*2,bytes=new Uint8Array(end+8+json.length+(json.length%2));
  const view=new DataView(bytes.buffer);
  const tag=(i,name)=>bytes.set(new TextEncoder().encode(name),i);
  const size=(i,n)=>view.setUint32(i,n,true);
  tag(0,'RIFF');size(4,bytes.length-8);tag(8,'WAVEfmt ');size(16,16);
  view.setUint16(20,1,true);view.setUint16(22,1,true);
  size(24,rate);size(28,rate*2);
  view.setUint16(32,2,true);view.setUint16(34,16,true);
  tag(36,'data');size(40,end-44);
  samples.forEach((v,i)=>view.setInt16(44+2*i,Math.round(30000*Math.tanh(v*level)),true));
  tag(end,'vbS1');size(end+4,json.length);bytes.set(json,end+8);
  return bytes;
}
export function readScore(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const at=44+view.getUint32(40,true);
  if(at+8>bytes.length||view.getUint32(at)!==0x76625331)throw Error('此文件没有 VidBricks 声音配方');
  const size=view.getUint32(at+4,true);
  if(size>262144||at+8+size>bytes.length)throw Error('音频配方损坏');
  return JSON.parse(new TextDecoder().decode(bytes.subarray(at+8,at+8+size)));
}
