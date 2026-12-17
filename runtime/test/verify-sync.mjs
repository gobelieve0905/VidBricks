import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {prepare,still} from '../host.mjs';
import {mixAudio} from '../audio.mjs';

const folder=path.resolve(process.argv[2]);
const file=path.join(folder,'tide.mp4');
const snapshot=await prepare({directory:path.join(folder,'潮汐')});
const ff=(args,input)=>execFileSync('ffmpeg',['-v','error',...args,'pipe:1'],{input,maxBuffer:8e6});
const audio=ff(['-i',file,'-map','0:a:0','-f','s16le']);
const pcm=new Int16Array(audio.buffer,audio.byteOffset,audio.length/2);
const [video,bed,exit]=await Promise.all(['sea','bed','exit'].map(id=>mixAudio(snapshot,{solo:[id]})));
const report={bells:[],rgb:{},audio:{}};
const frames=[0,40,80,120,160,200];
const power=(track,start,count)=>Math.sqrt(track.subarray(start*3200,(start+count)*3200)
  .reduce((sum,v)=>sum+v*v,0)/(count*3200));
for (const at of frames) {
  // Source bells are one second apart. Stretching 180 frames to 240
  // should put each decoded attack exactly forty composition frames apart.
  const residual=Float32Array.from(video.subarray(at*3200,(at+8)*3200),(_,i)=>{
    const n=at*3200+i;
    return pcm[n]-bed[n]-exit[n];
  });
  assert(power(residual,0,2)>1800);
  if (at) assert(power(video,at-2,2)<250);
  report.bells.push({frame:at,rms:Math.round(power(residual,0,2))});
}
assert.deepEqual(bed.subarray(0,120*3200),bed.subarray(120*3200));
assert.equal(power(exit,0,210),0);
assert(power(exit,210,2)>1500);
const full=await mixAudio(snapshot);
let cross=0,aa=0,bb=0;
for (let i=0;i<full.length;i++) {
  assert(Math.abs(full[i]-video[i]-bed[i]-exit[i])<.01);
  aa+=pcm[i]**2;bb+=full[i]**2;cross+=pcm[i]*full[i];
}
report.audio.correlation=cross/Math.sqrt(aa*bb);
assert(report.audio.correlation>.98);
for (const f of [0,40,120,200,210,239]) {
  const rgb=['-frames:v','1','-pix_fmt','rgb24','-f','rawvideo'];
  const ref=ff(['-i','pipe:0',...rgb],await still(snapshot,f));
  const output=ff(['-i',file,'-vf','select=eq(n\\,'+f+')',...rgb]);
  assert.equal(ref.length,640*360*3);
  assert.equal(output.length,ref.length);
  const error=ref.reduce((sum,v,i)=>sum+Math.abs(v-output[i]),0)/ref.length;
  assert(error<=6,'RGB '+f+' error '+error);
  report.rgb[f]=error;
}
fs.writeFileSync(path.join(folder,'sync.json'),JSON.stringify(report,null,2));
console.log(report);
