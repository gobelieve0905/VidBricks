import {ui} from '../../../src/language.mjs';
import {addLayer} from '../insert.mjs';
import {assetUrl} from '../scene.mjs';
import {icon} from './icons.mjs';

const dragType='application/x-vidbricks-media';
const mediaName=/\.(?:avif|gif|jpe?g|png|svg|webp|m4v|mov|mp4|webm|aac|flac|m4a|mp3|ogg|opus|wav)$/i;
export async function dimensions(file) {
  const tag=document.createElement(file.kind==='image'?'img':file.kind);
  const event=file.kind==='image'?'load':'loadedmetadata';
  tag.preload='metadata';
  const done=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(ui('读取素材超时','Media metadata timeout'))),12000);
    tag.addEventListener(event,()=>{clearTimeout(timer);resolve();},{once:true});
    tag.onerror=()=>{clearTimeout(timer);reject(Error(ui('无法预览素材','Unsupported media')+' · '+file.name));};
  });
  tag.src=assetUrl(file.path);
  try {
    await done;
    return {duration:tag.duration,width:tag.naturalWidth||tag.videoWidth,height:tag.naturalHeight||tag.videoHeight};
  } finally {tag.onerror=null;tag.removeAttribute('src');}
}

export function insertTools({get,scene,controls,read,occupied,pause,select,change,error,updateLibrary}) {
  const actions=get('insertTools');
  const picker=document.createElement('input');
  picker.type='file';picker.id='importFiles';picker.multiple=true;picker.accept='image/*,audio/*,video/*';picker.hidden=true;
  actions.append(picker);
  const notice=get('importStatus');
  function hint(text='') {notice.hidden=!text;notice.textContent=text;}
  function button(id,label,glyph,fn) {
    const button=document.createElement('button');
    button.id=id;button.title=button.dataset.command=label;
    button.innerHTML=icon(glyph,15);
    button.append(label);button.onclick=fn;actions.append(button);
  }
  async function create(kind,{file,frame=read().frame,pivot}={}) {
    if(occupied())return;
    pause();
    try {
      const size=file?await dimensions(file):{};
      if(occupied())return;
      const {doc,id}=addLayer(read().current,scene.id,{kind,file,frame,pivot,...size});
      change(doc);
      select([id],frame);
      hint();
    }catch(err){error(err);}
  }
  button('importMedia',ui('导入','Import'),'folder',()=>picker.click());
  button('insertText',ui('文字','Text'),'text',()=>create('text'));
  button('insertRect',ui('矩形','Rect'),'shape',()=>create('rectangle'));
  button('insertDisc',ui('椭圆','Oval'),'circle',()=>create('ellipse'));
  const add=get('addAsset');
  add.onclick=()=>{
    const file=updateLibrary.file(add.dataset.path);
    if(file){get('preview').close();void create(file.kind,{file});}
  };
  async function upload(files) {
    pause();
    const failed=[],imported=[];
    for (const [index,file] of files.entries()) {
      try {
        if(!mediaName.test(file.name))throw Error(ui('不支持的格式','Unsupported format'));
        hint(ui('正在导入','Importing')+' '+(index+1)+' / '+files.length);
        const response=await fetch('/import',{method:'POST',headers:{'Content-Type':'application/octet-stream',
          'X-Name':encodeURIComponent(file.name),'X-VidBricks-Version':read().version},body:file});
        if(!response.ok)throw Error(await response.text());
        imported.push(await response.json());
      } catch(err){failed.push(file.name+' · '+err.message);}
    }
    if (imported.length)updateLibrary.add(imported);
    hint(failed.join(' / ')||(imported.length===1?imported[0].name:imported.length+ui(' 个素材',' media files'))+
      ui(' 已入库，拖到画布或时间轴使用',' added. Drag to the canvas or timeline.'));
    return {imported,failed};
  }
  picker.onchange=()=>{const list=[...picker.files];picker.value='';if(list.length)void upload(list);};
  function dropZone(node,type,handler) {
    const area=type==='Files'?get('library'):node;
    node.addEventListener('dragover',event=>{
      if (!event.dataTransfer.types.includes(type)) return;
      event.preventDefault();event.dataTransfer.dropEffect='copy';area.classList.add('drop-target');
    });
    const clear=()=>area.classList.remove('drop-target');
    node.addEventListener('dragleave',e=>{if(!node.contains(e.relatedTarget))clear();});
    window.addEventListener('dragend',clear);
    node.addEventListener('drop',event=>{
      clear();
      if (!event.dataTransfer.types.includes(type)) return;
      event.preventDefault();handler(event);
    });
  }
  dropZone(get('library'),'Files',e=>void upload([...e.dataTransfer.files]));
  for(const name of ['dragover','drop'])window.addEventListener(name,e=>{
    if(e.dataTransfer.types.includes('Files')) {
      if(!e.defaultPrevented&&name==='drop') hint(ui('请先拖入左侧素材库','Drop files into the library first'));
      e.preventDefault();
    }
  });
  for(const name of ['surface','timeline'])dropZone(get(name),dragType,e=>{
    const file=updateLibrary.file(e.dataTransfer.getData(dragType));
    if(!file)return;
    const box=get('surface').getBoundingClientRect();
    const pivot=[Math.round((e.clientX-box.left)*scene.width/box.width),Math.round((e.clientY-box.top)*scene.height/box.height)];
    void create(file.kind,name==='timeline'?{file,frame:controls.frameAt(e.clientX)}:{file,pivot});
  });
  return {create,upload};
}
export function draggableAsset(card,file) {
  card.draggable=true;
  card.ondragstart=event=>{
    event.dataTransfer.effectAllowed='copy';
    event.dataTransfer.setData(dragType,file.path);
  };
}
