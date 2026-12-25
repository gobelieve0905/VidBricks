import {sampleVideo} from './video-samples.mjs';
import {assetUrl} from '../scene.mjs';
import {aiService,modelPicker} from './assistant.mjs';
import {waveform} from './media-inspect.mjs';
import {button,el,input,field,modal} from './forms.mjs';
import {ui} from '../../../src/language.mjs';
import {editResources} from '../../../src/resources.mjs';
import {isMaster} from '../editions.mjs';

function load(tag,event,signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const controller=new AbortController(),options={signal:controller.signal};
    const finish=err=>{clearTimeout(timer);signal.removeEventListener('abort',fail);controller.abort();err?reject(err):resolve();};
    const fail=()=>finish(Error(ui('素材取样失败，可关闭预览图再试','Sampling failed. Try without images.')));
    const timer=setTimeout(fail,10000);
    tag.addEventListener(event,()=>finish(),options);
    tag.addEventListener('error',fail,options);
    signal.addEventListener('abort',fail,options);
  });
}
export async function sample(item,visual,signal,reference=false){
  signal.throwIfAborted();
  const {path,kind}=item;
  const row={path,usage:item.rows.slice(0,5).map(n=>n.name)};
  if(kind==='audio'){
    try{
      const {duration,levels}=await waveform(path);
      row.duration=duration;row.levels=levels.map(v=>Math.round(v*100));
    }catch{} // Filename and known layer uses remain available.
    return row;
  }
  if(!visual)return row;
  const video=kind==='video',url=assetUrl(path);
  const decode=source=>sampleFrames(source,video,reference,signal);
  const frames=video?await sampleVideo(url,reference,signal,decode):await decode(url);
  return {...row,...frames};
}

async function sampleFrames(source,video,reference,signal){
  const row={},node=el(video?'video':'img');
  try{
    const ready=load(node,video?'loadeddata':'load',signal);
    node.muted=true;node.src=source;
    await ready;
    const canvas=el('canvas'),ctx=canvas.getContext('2d');
    const w=row.width=node.naturalWidth||node.videoWidth,h=row.height=node.naturalHeight||node.videoHeight;
    const scale=Math.min(1,(video?224:448)/Math.max(w,h));
    const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
    const times=video?(reference?[.01,.06,.14,.26,.42,.60,.80,.96]:[.1,.5,.9]):[0];
    const columns=Math.min(4,times.length);
    canvas.width=width*columns;canvas.height=height*Math.ceil(times.length/columns);
    ctx.fillStyle='#808080';ctx.fillRect(0,0,canvas.width,canvas.height);
    if(video){
      row.duration=node.duration;
      row.times=times.map(t=>Number((node.duration*t).toFixed(3)));
    }
    let last;
    for(let i=0;i<times.length;i++){
      if(video){
        const done=load(node,'seeked',signal);
        node.currentTime=node.duration*times[i];await done;
      }
      const x=width*(i%columns),y=height*Math.floor(i/columns);
      ctx.drawImage(node,x,y,width,height);
      if(video&&reference){
        const pixels=ctx.getImageData(x,y,width,height).data;
        if(last){
          let delta=0,n=0;
          for(let j=0;j<pixels.length;j+=32){
            for(let k=0;k<3;k++)delta+=Math.abs(pixels[j+k]-last[j+k]);
            n+=3;
          }
          (row.change??=[]).push(Math.round(delta/n/255*100));
        }
        last=pixels;
      }
    }
    row.image=canvas.toDataURL('image/jpeg',.78).split(',')[1];
    return row;
  }finally{node.removeAttribute('src');}
}

export function analyzeSelection({read,change,pause},items){
  if(!isMaster(read().choice))throw Error(ui('请在母版中整理资源','Organize in the master'));
  if(!items.length)throw Error(ui('请选择素材','Select media files'));
  pause();
  const api=aiService(read),box=modal('organizeAssets',ui('AI 素材整理','AI organization'),'spark');
  api.questionHost=box.dialog;
  const {generation}=read(),controller=new AbortController();
  const images=input(true,'checkbox'),opt=el('label','withImages'),list=el('div','assetReview');
  opt.append(images,ui('附带图片缩略图及视频抽帧','Include thumbnails and sampled video frames'));
  const model=modelPicker(api,box.warn);
  const note=el('p','',ui('将向所选模型发送文件名、引用图层名和音频波形摘要。确认后只修改显示信息，不移动源文件。','Shares file names, layer names and audio levels with the selected model. Only display metadata changes.'));
  box.main.append(field('model',ui('模型','Model'),model),opt,note,list);
  for(const item of items)list.append(el('small','',item.path));
  const review=[];
  const apply=button(ui('应用所选','Apply selected'),box.safe(()=>{
    if(read().generation!==generation)throw Error(ui('工程已变化，请重新分析','Project changed. Analyze again.'));
    const chosen=review.filter(r=>r.checked.checked);
    if(!chosen.length)throw Error(ui('请选择建议','Select suggestions'));
    change(editResources(read().current,data=>{
      for(const {path,name,folder,meta} of chosen){
        if(!name.value.trim()||!folder.value.trim())throw Error(ui('请填写名称和分类','Enter a name and folder'));
        data.assets[path]={...data.assets[path],...meta,name:name.value.trim(),folder:folder.value.trim(),
          tags:[...new Set([...data.assets[path]?.tags??[],...meta.tags])]};
      }
    }));
    box.dialog.close();
  }),'primary');
  apply.hidden=true;
  const start=button(ui('分析','Analyze')+' · '+items.length,box.safe(async()=>{
    box.main.inert=true;start.disabled=true;apply.hidden=true;
    const {signal}=controller;
    try{
      const result={items:[]};
      for(let offset=0;offset<items.length;offset+=12){
        const payload=[];
        for(const item of items.slice(offset,offset+12)){
          box.warn(ui('正在取样 ','Sampling ')+(offset+payload.length+1)+' / '+items.length);
          payload.push(await sample(item,images.checked,signal));
        }
        box.warn(ui('分析中…','Analyzing…'));
        const batch=await api({action:'organize',items:payload,model:model.value,language:document.documentElement.lang},signal);
        result.items.push(...batch.items);
      }
      signal.throwIfAborted();list.replaceChildren();review.length=0;
      for(const {path,meta} of result.items){
        const checked=input(true,'checkbox'),name=input(meta.name),folder=input(meta.folder);
        const row=el('div'),caption=el('label','withImages');
        caption.append(checked,path);row.append(caption,field('name',ui('名称','Name'),name),
          field('folder',ui('文件夹','Folder'),folder),el('small','',meta.usage+' · '+meta.tags.join(' / ')));
        list.append(row);review.push({checked,path,meta,name,folder});
      }
      box.warn('');apply.hidden=false;
    }finally{box.main.inert=false;start.disabled=false;}
  }));
  box.footer.append(start,apply);
  box.dialog.addEventListener('close',()=>controller.abort(),{once:true});
  box.show();
}
