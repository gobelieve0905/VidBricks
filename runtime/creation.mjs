import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {videoGuide} from '../src/video-guide.mjs';
import {hash,saveJson} from '../src/files.mjs';
import {rate,wave} from '../scripts/render/pcm.mjs';
import {listMedia,importMedia} from './media-library.mjs';
import {localFolder,readLocal,checkDocument,sampleDocument,backUp} from './trial.mjs';
import {format,storyboard,createDocument} from './src/story.mjs';

const guide=[
  '你是广告导演。依据随附制作 Skill 的设计、分层和动效原则，按 brief 和 settings 输出分镜数据。此步骤不使用工具，不输出代码，由编辑器制作独立图层、关键帧、动作音效并验证。',
  '输出 {"shots":[{"name":"镜头名","seconds":3,"brand":"品牌","title":"简短标题","body":"说明","price":"¥69","button":"立即选购","media":0,"background":"#fff8e9","ink":"#19291c","accent":"#c4dd86","layout":"hero","enter":"scaleIn","exit":"fadeOut","sound":"bell"}]}。',
  '逐镜头默认 groupBy 为 object，主体、衬色、音效和配乐一起移动。用户要求同类集中管理时才用 type。仅明确要求独立配乐时设置 music 为 independent，全片要求应用到每一镜。局部要求优先。仅有素材名称和类型，勿假定主体或透明区域。',
  '镜头数严格为 count，时长总和为 seconds。media 是 visuals 中从 0 开始的索引，按要求逐张选用，无图时 -1。品牌、价格等不编造，非必填文字无内容时为空字符串。布局用 hero、poster、split，色彩对比鲜明，主标题 12 字以内。enter 用 scaleIn 或 fadeIn，exit 用 scaleOut 或 fadeOut，sound 为 bell、pop、rise 或 none。'
].join('\n');

// Short original transients. Reuse one immutable asset per timbre in a run.
export function chime(kind) {
  const tau=Math.PI*2;
  const samples=new Float32Array(Math.ceil(.5*rate));
  for(let i=0;i<samples.length;i++) {
    const t=i/rate;
    const env=Math.min(1,t*180)*Math.exp(-10*t)*Math.min(1,(.5-t)*25);
    const tone=kind==='rise'?Math.sin(tau*(330*t+820*t*t)):kind==='pop'?
      Math.sin(tau*(190*t+5*(1-Math.exp(-30*t))))*Math.exp(-9*t):
      Math.sin(tau*660*t)+.35*Math.sin(tau*990*t);
    samples[i]=env*tone*7800;
  }
  return wave(samples);
}
const busy=new Set();
export async function creation(ctx,body) {
  const {action,id,doc,model,prompt}=body;
  const {directory,signal,state,ask,remember}=ctx;
  const file=path.join(localFolder(directory,'creation'),hash(id)+'.json');
  const digest=hash(JSON.stringify(doc));
  const existing=readLocal(file);
  const describe=run=>({run:run.run,prompt:run.prompt,settings:run.settings,files:run.files,shots:run.shots,
    done:run.parts.length,snapshot:run.snapshot,stale:run.digest!==digest});
  if(action==='resumeCreation')return {progress:existing&&describe(existing)};
  if(busy.has(file))throw Error('该合成正在生成，请稍后再试');
  busy.add(file);
  try {
    if(action==='plan') {
      if(typeof prompt!=='string'||!prompt.trim()||prompt.length>8000)throw Error('请填写要求，最多 8000 字');
      const settings=format(body.settings);
      const media=listMedia(directory,doc.manifest);
      if(!Array.isArray(body.files)||body.files.length>100)throw Error('请选择最多 100 个素材');
      const files=[...new Set(body.files)].map(key=>{
        const found=media.find(f=>f.path===key);
        if(!found)throw Error('请重新选择素材 '+key);
        return found;
      });
      if(files.filter(f=>f.kind==='audio').length>1)throw Error('请选择一条配乐，其他音轨可在生成后添加');
      const visuals=files.filter(f=>f.kind!=='audio').map(f=>({name:f.name,kind:f.kind}));
      const shots=await ask({...ctx,model},videoGuide('skill')+'\n'+guide,{brief:prompt,settings,visuals},
        result=>storyboard(result.shots,settings,files));
      signal.throwIfAborted();
      const run={run:randomUUID(),prefix:'ad-'+randomUUID().slice(0,8),digest,prompt,settings,files,shots,parts:[],
        snapshot:backUp(directory,doc,'生成前 · '+id)};
      saveJson(file,run);
      return {progress:describe(run)};
    }
    if(action!=='createShot'||!existing||existing.run!==body.run||existing.digest!==digest)
      throw Error('草稿或生成任务已变化，请重新规划');
    const run=existing;
    const index=run.parts.length;
    if(index!==body.done)throw Error('生成进度已变化，请重新打开任务');
    if(!index)run.shots=storyboard(body.shots??run.shots,run.settings,run.files);
    const shot=run.shots[index];
    let sound;
    if(shot) {
      if(shot.sound!=='none') {
        run.sounds??={};
        sound=run.sounds[shot.sound];
        if(!sound) {
          sound=await importMedia(directory,doc.manifest,'VidBricks-'+shot.sound+'.wav',Readable.from(chime(shot.sound)));
          run.sounds[shot.sound]=sound;
          saveJson(file,run);
        }
      }
      run.parts.push({kind:shot.sound,sound});
    }
    const next=createDocument(doc,id,run);
    checkDocument(directory,state,next,id);
    const current=shot??run.shots.at(-1);
    const at=Math.floor((current.from+current.to)/2);
    const image=await sampleDocument(directory,next,id,at,signal);
    signal.throwIfAborted();
    const finished=run.parts.length===run.shots.length;
    if(shot)saveJson(file,run);
    const progress=describe(run);
    if(!finished)return {progress,image,sound};
    if(shot)remember(directory,{action:'generate',prompt:run.prompt,composition:id,result:run.shots.map(s=>s.name)});
    return {progress,image,sound,next,compare:[await sampleDocument(directory,doc,id,at,signal),image],
      changes:run.shots.map(s=>({label:s.name+' · '+s.from+'–'+(s.to-1),after:[s.title,s.body,s.price,s.button].filter(Boolean).join(' · ')}))};
  } finally {busy.delete(file);}
}
