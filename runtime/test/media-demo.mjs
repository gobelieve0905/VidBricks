import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {wave,rate} from '../../scripts/render/pcm.mjs';
import {editLayers} from '../../src/layers.mjs';
import {audioScene} from './fixtures.mjs';

const base={positions:{},landings:{},scales:{},timing:{}};
const asset=(kind,file)=>({asset:{kind,default:file,options:[{name:file,path:file}]}});
const sound=(seconds,fn)=>wave(Float32Array.from({length:rate*seconds},(_,i)=>fn(i/rate)*32767));
const sine=(hz,t)=>Math.sin(2*Math.PI*hz*t);
const note=(hz,t)=>sine(hz,t)*Math.min(1,100*t)*Math.exp(-4*t);
const save=(file,v)=>fs.writeFileSync(file,JSON.stringify(v,null,2)+'\n');

export function project(directory,scene,values=base) {
  fs.mkdirSync(path.join(directory,'public'),{recursive:true});
  const componentVersions=Object.fromEntries(scene.objects.map(o=>[o.component,1]));
  save(path.join(directory,'remotion-agent-project.json'),{runtimeVersion:1,contentVersion:1,entry:'src/index.tsx',
    componentVersions,compositions:[{layerEntry:'src/Stage.tsx',...scene}]});
  save(path.join(directory,'remotion-agent-refine.json'),values);
}
export function eventFixture(directory,change) {
  const scene=structuredClone(audioScene);
  scene.objects[0].size=[180,70];
  scene.objects[0].props={tint:'#ff914e'};
  project(directory,scene,editLayers(scene,base,{challenge:{out:177,...change}}));
  fs.writeFileSync(path.join(directory,'public/tap.wav'),sound(.2,t=>.45*sine(880,t)));
}

// Original procedural sunset, six seconds of source video with a bell every second.
// The composition stretches it to eight seconds over a four-second looping bed.
export function demo(directory) {
  const scene={id:'Tide',width:640,height:360,fps:30,duration:240,layerVersion:1,animationVersion:1,objects:[
    {id:'sea',name:'海面 · 视频与原声',component:'Video',pivot:[320,180],from:0,to:180,timeMode:'stretch',
      props:{volume:65,trimBefore:0},content:asset('video','sea.webm')},
    {id:'title',name:'潮汐 · 标题',component:'Title',pivot:[320,76],size:[460,52],from:0,to:240,link:'title',
      animation:{enter:{type:'fadeIn',duration:23},exit:{type:'fadeOut',duration:30}},
      content:{text:'潮 汐    /    T I D E',color:'#fff4dc'}},
    {id:'bed',name:'配乐 · 循环',component:'Music',audio:true,pivot:[0,0],from:0,to:240,
      props:{loop:true,trimBefore:0},content:asset('audio','bed.wav')},
    {id:'exit',name:'退场 · 双音',component:'AgentSfx',audio:true,pivot:[0,0],from:210,to:240,
      anchor:'title',link:'title',related:true,sync:'exit',content:asset('audio','exit.wav')}
  ]};
  project(directory,scene,editLayers(scene,base,{sea:{out:240},bed:{opacity:65}}));
  const file=name=>path.join(directory,'public',name);
  const bass=[146.83,110,130.81,98],keys=[293.66,440,587.33,659.25,329.63,440,523.25,392];
  fs.writeFileSync(file('bed.wav'),sound(4,t=>.26*note(bass[Math.floor(t)],t%1)+
    .20*note(keys[Math.floor(t*2)],t%.5)+.07*note(keys[Math.floor(t*2)]*1.5,t%.5)));
  fs.writeFileSync(file('exit.wav'),sound(1,t=>.25*note(1174.66,t)+(t>.16?.25*note(1760,t-.16):0)));
  fs.writeFileSync(file('bell.wav'),sound(6,t=>.24*note(880,t%1)+.07*note(1320,t%1)));
  const w=640,h=360,frames=Buffer.alloc(w*h*3*180);
  for(let f=0,i=0;f<180;f++) {
    const t=f/30;
    for(let y=0;y<h;y++) {
      const a=y/215,r=37+a*200,g=36+a*103,b=87+a*14;
      for(let x=0;x<w;x++) {
        const sun=(x-320)**2+(y-193+8*t)**2<53**2;
        const sea=y>215;
        const ripple=Math.sin(y*3.2+t*3+Math.sin(x*.02+y*.7-t*2)*2);
        const wave=sea && y>242+10*Math.sin(x/65-t*1.5)+6*Math.cos(x/39+t);
        const deep=sea && y>292+15*Math.sin(x/93+t*1.5);
        const light=sea&&Math.abs(x-320+16*ripple)<45+(y-215)*.25&&ripple>.63+(y-215)*.002;
        const color=light?[250,164,108]:deep?[15,32,61]:wave?[25,57,87]:sea?[38,81,105]:
          sun?[255,225,152]:[r,g,b];
        for (const value of color) frames[i++]=value;
      }
    }
  }
  execFileSync('ffmpeg',['-v','error','-f','rawvideo','-pix_fmt','rgb24','-s','640x360','-r','30','-i','pipe:0',
    '-i',file('bell.wav'),'-c:v','libvpx-vp9','-pix_fmt','yuv420p','-speed','6','-threads','3','-c:a','libopus',file('sea.webm')],{input:frames});
  fs.unlinkSync(file('bell.wav'));
}
if (import.meta.main) demo(path.resolve(process.argv[2]));
