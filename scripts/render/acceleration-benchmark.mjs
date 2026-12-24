// Development probes only. Never select a production codec from a device name.
import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {streamEncoder} from './encoder.mjs';
import {wave,rate} from './pcm.mjs';
import {withPage} from './browser.mjs';
import {windowsEncoder} from './prepare.mjs';

const width=1280,height=720,count=60,fps=30,channels=2;
const median=times=>times.toSorted((a,b)=>a-b)[1];
async function* frames(){
  for(let i=0;i<count;i++){
    const data=Buffer.allocUnsafe(width*height*4);
    const pixels=new Uint32Array(data.buffer,data.byteOffset,width*height);
    for(let y=0;y<height;y++){
      const offset=(i*11+y)%width;
      pixels.fill(0xff365c91,y*width,y*width+offset);
      pixels.fill(0xff683926,y*width+offset,(y+1)*width);
      for(let x=(i*9+y)%31;x<width;x+=31)pixels[y*width+x]=0xfff6e9eb;
    }
    yield data;
  }
}
async function measure(raw,ffmpeg,codec,round){
  const temp=path.join(raw,codec+'-'+round+'.mp4');
  const {command,args,verify}=streamEncoder({raw,temp,width,height,count,fps,channels});
  const candidate=['-v','error','-nostdin','-f','rawvideo','-pixel_format','rgba',
    '-video_size',width+'x'+height,'-framerate',String(fps),'-i','pipe:0','-i',path.join(raw,'audio.wav'),
    '-vf','scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v',codec,...(codec==='h264_videotoolbox'?['-allow_sw','0']:[]),
    '-b:v',String(width*height*6),'-bf','0','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
    '-c:a','aac','-b:a','192k','-movie_timescale',String(rate),'-movflags','+faststart+write_colr',temp];
  const start=performance.now(),baseline=codec==='default';
  const child=spawn(baseline?command:ffmpeg,baseline?args:candidate,
    {windowsHide:true,timeout:60000,stdio:['pipe','ignore','pipe']});
  let error='';
  child.stderr.on('data',chunk=>{error+=chunk;});
  const closed=new Promise((resolve,reject)=>{
    child.on('error',reject);
    child.on('close',code=>code===0?resolve():reject(Error(error||'encoder exit '+code)));
  });
  const [exit,input]=await Promise.allSettled([closed,pipeline(frames(),child.stdin)]);
  if(exit.status==='rejected')throw exit.reason;
  if(input.status==='rejected')throw input.reason;
  const ms=performance.now()-start;
  await verify();
  const digest=execFileSync(ffmpeg,['-v','error','-i',temp,'-map','0:v','-pix_fmt','yuv420p',
    '-f','hash','-hash','sha256','-'],{windowsHide:true,timeout:30000,encoding:'utf8'}).trim();
  return {ms,digest};
}

async function codecs(raw){
  const mac=process.platform==='darwin';
  const ffmpeg=mac?process.env.VIDBRICKS_BENCH_FFMPEG:windowsEncoder().executable;
  if(!ffmpeg||!path.isAbsolute(ffmpeg))return {skipped:'Requires an absolute VIDBRICKS_BENCH_FFMPEG path on macOS'};
  fs.mkdirSync(raw);
  fs.writeFileSync(path.join(raw,'audio.wav'),wave(new Float32Array(rate*channels*count/fps),channels));
  const targets=['default',...(mac?['h264_videotoolbox']:['h264_nvenc','h264_qsv','h264_amf'])];
  const records={},failures={};
  for(let round=0;round<4;round++){
    for(const codec of round%2?targets.toReversed():targets){
      if(failures[codec])continue;
      try{
        const result=await measure(raw,ffmpeg,codec,round);
        if(round)(records[codec]??=[]).push(result);
      }catch(error){failures[codec]=error.message.slice(0,250);}
    }
  }
  const result={};
  for(const codec of targets){
    const runs=records[codec];
    result[codec]=failures[codec]?{error:failures[codec]}:{wallMedianMs:median(runs.map(r=>r.ms)),
      sameDecodedPixels:runs.every((r,i)=>r.digest===records.default?.[i]?.digest)};
  }
  return result;
}

// Include the readback fence in both paths. Merely queuing GPU work does
// not measure completed composites. Compare every channel, including alpha.
async function graphics(){
  let report;
  await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width,height}}},async({page})=>{
    report=await page.evaluate(({width:w,height:h})=>{
      const gl=document.createElement('canvas').getContext('webgl2');
      const ext=gl?.getExtension('WEBGL_debug_renderer_info');
      const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;
      if(typeof OffscreenCanvas!=='function')return {renderer,available:false};
      const layer=new OffscreenCanvas(w,h),source=layer.getContext('2d');
      source.fillStyle='#133654';source.fillRect(0,0,w,h);
      for(let i=0;i<2000;i++){
        source.fillStyle=i%2?'#e1694c':'#65beed';
        source.fillRect(i*79%w,i*31%h,15,25);
      }
      const pixels=source.getImageData(0,0,w,h);
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');
      const samples=[[],[]];
      for(let n=0;n<4;n++){
        let reference;
        for(const texture of n%2?[1,0]:[0,1]){
          const start=performance.now();
          for(let f=0;f<30;f++){
            if(texture)ctx.drawImage(layer,0,0);else ctx.putImageData(pixels,0,0);
            ctx.fillStyle='#ffbb2280';ctx.fillRect(f*7,50,300,150);
          }
          const data=ctx.getImageData(0,0,w,h).data;
          if(n)samples[texture].push(performance.now()-start);
          if(reference&&!data.every((v,i)=>reference[i]===v))return {renderer,equal:false};
          reference=data;
        }
      }
      return {renderer,equal:true,putMs:samples[0].sort((a,b)=>a-b)[1],textureMs:samples[1].sort((a,b)=>a-b)[1]};
    },{width,height});
  });
  return report;
}

export async function accelerationBenchmark(home){
  return {graphics:await graphics(),encoders:await codecs(path.join(home,'hardware'))};
}
