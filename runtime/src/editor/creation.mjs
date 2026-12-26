import {reviewColumns,maxShotProbes} from '../creation-limits.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,input} from './forms.mjs';
import {assetUrl} from '../scene.mjs';
// The overlay belongs to a single chat. Never mount generated code in the editor
// or replace the editable document before the full proposal is ready.
function stagePreview(viewport){
  const layer=el('div','stagePreview'),canvas=el('canvas'),caption=el('span');
  const bar=el('div','stagePreviewBar');
  let timer,serial=0,original=false;
  const toggle=button('',()=>{original=!original;sync();});
  function sync(){
    toggle.hidden=!canvas.width;
    toggle.textContent=original?ui('查看进度','Show progress'):ui('查看原稿','Show original');
    layer.classList.toggle('showFrames',!!canvas.width&&!original);
  }
  bar.append(caption,toggle);layer.append(canvas,bar);
  layer.onpointerdown=e=>e.stopPropagation();
  function clear(){
    serial++;clearInterval(timer);layer.remove();canvas.width=0;original=false;caption.title='';
  }
  function start(){
    clear();sync();
    caption.textContent=ui('正在准备素材，等待首版画面','Preparing media · Waiting for first preview');
    viewport.append(layer);
  }
  function pending(status,reason,revision){
    serial++;clearInterval(timer);
    caption.title=reason?[revision,reason].filter(Boolean).join(' · '):'';
    caption.textContent=(canvas.width?ui('保留上次画面 · ','Previous view · '):'')+
      (status==='incomplete'?(reason?reason.slice(0,54)+(reason.length>54?'…':''):ui('等待可渲染的工作稿','Waiting for a renderable draft')):ui('正在更新工作稿','Updating draft'));
  }
  function show(src,frames,label,draft){
    if(!Array.isArray(frames)||!frames.length||frames.length>maxShotProbes+48||!frames.every(Number.isFinite))return;
    const id=++serial,image=new Image();
    image.onload=()=>{
      if(id!==serial)return;
      const cols=reviewColumns(frames.length),rows=Math.ceil(frames.length/cols);
      const w=image.width/cols,h=image.height/rows;
      if(!Number.isInteger(w)||!Number.isInteger(h)||!w||!h)return;
      clearInterval(timer);
      canvas.width=w;canvas.height=h;sync();
      const context=canvas.getContext('2d');
      let i=draft?0:Math.floor(frames.length/2);
      caption.title=draft?ui('未验收工作稿 ','Unchecked draft ')+draft.revision+' · '+new Date(draft.updated).toLocaleTimeString():'';
      function draw(){
        context.clearRect(0,0,w,h);
        context.drawImage(image,(i%cols)*w,Math.floor(i/cols)*h,w,h,0,0,w,h);
        caption.textContent=label+(draft||frames.length>1?ui(' · 第 '+frames[i]+' 帧',' · Frame '+frames[i]):'')+(frames.length>1?' · '+(i+1)+' / '+frames.length:'');
        i=(i+1)%frames.length;
      }
      draw();
      if(frames.length>1&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
        timer=setInterval(()=>{if(layer.isConnected&&!original&&!document.hidden)draw();},1400);
    };
    image.onerror=()=>{if(id===serial&&draft)pending('incomplete');};
    image.src=src;
  }
  return {start,show,pending,clear,hide:()=>layer.remove(),resume:()=>viewport.append(layer)};
}

export function creationTools({ctx,store={},chat,footer,prompt,mode,lifetime,warn,safe,mediaChanged}) {
  const {upload,updateLibrary}=ctx;
  const stage=stagePreview(ctx.get('viewport'));
  let showing=false;
  function report(event){
    if(event.phase!=='stagePreview')return chat.report(event);
    if(lifetime.aborted)return;
    if(!showing){stage.start();showing=true;}
    stage.show('data:'+event.mimeType+';base64,'+event.image,event.frames,
      event.source?ui('查看素材 · ','Source · ')+event.source:ui('工作稿','Working draft'));
  }
  function clearStage(){showing=false;stage.clear();}
  lifetime.addEventListener('abort',clearStage);
  const picker=el('input'),media=el('section','chatMedia'),files=el('div','briefMedia');
  picker.type='file';picker.id='briefFiles';picker.hidden=true;picker.multiple=true;picker.accept='image/*,audio/*,video/*';
  const search=el('input');search.type='search';search.placeholder=ui('搜索项目素材','Search project media');
  search.ariaLabel=search.placeholder;
  const chosen=new Set(store.files);
  media.append(search,el('small','',ui('模型可自行读取引用的原件和视频帧。勾选必用以直接使用原件。','The agent can inspect references and choose video frames. Check Required to use an original.')),files);
  function showFiles(){
    files.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const file of updateLibrary.files()){
      if(![file.name,file.path].join(' ').toLowerCase().includes(query))continue;
      const row=el('div','chatFile'),box=input(chosen.has(file.path),'checkbox');
      box.value=file.path;
      const image=file.kind==='image'?el('img'):el('span','',file.kind==='audio'?'♫':'▶');
      if(file.kind==='image'){image.src=assetUrl(file.path);image.alt='';image.loading='lazy';}
      const use=button('',()=>{
        prompt.dispatchEvent(new CustomEvent('resources',{detail:[{type:'asset',key:file.path}]}));
        prompt.focus();
      });
      use.title=ui('引用 ','Reference ')+file.path;
      use.append(image,el('span','',file.name));
      const required=el('label');required.append(box,ui('必用','Required'));
      row.append(use,required);files.append(row);
      box.onchange=()=>{if(box.checked)chosen.add(file.path);else chosen.delete(file.path);mediaChanged(file.path);};
    }
    if(!files.childElementCount)files.append(el('small','',ui('没有匹配的素材','No matching media')));
  }
  search.oninput=showFiles;
  const importReferences=safe(async list=>{
    if(!list.length)return;
    const {imported,failed}=await upload(list);
    prompt.dispatchEvent(new CustomEvent('resources',{detail:imported.map(file=>({type:'asset',key:file.path}))}));
    prompt.focus();warn(failed.join(' · '));
  });
  picker.onchange=()=>{const list=[...picker.files];picker.value='';return importReferences(list);};
  prompt.addEventListener('paste',event=>{
    const images=[...event.clipboardData?.files??[]].filter(file=>file.type.startsWith('image/'));
    if(!images.length||prompt.disabled)return;
    event.preventDefault();event.stopPropagation();void importReferences(images);
  });
  prompt.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
  prompt.addEventListener('drop',e=>{
    if(e.defaultPrevented||prompt.disabled||!e.dataTransfer.files.length)return;
    e.preventDefault();e.stopPropagation();void importReferences([...e.dataTransfer.files]);
  });
  footer.append(picker);
  return {enabled:()=>mode.value==='generate',report,clearStage,
    hideStage:stage.hide,showStage:()=>{if(showing)stage.resume();},
    media,showFiles,upload:()=>picker.click(),
    required:()=>[...chosen],removeRequired:path=>{chosen.delete(path);showFiles();mediaChanged();},
    selection:()=>({files:[...chosen]}),
    setFiles:paths=>{chosen.clear();for(const path of paths)chosen.add(path);mediaChanged();}};
}
