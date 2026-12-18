import {ui} from '../../../src/language.mjs';
import {addLayer} from '../insert.mjs';
import {assetUrl} from '../scene.mjs';
import {icon} from './icons.mjs';

export const resourceType='application/x-vidbricks-resources';
const dragType='application/x-vidbricks-media';
const mediaName=/\.(?:avif|gif|jpe?g|png|svg|webp|m4v|mov|mp4|webm|aac|flac|m4a|mp3|ogg|opus|wav)$/i;
// Capture entries before the drop event ends. Directory readers return batches.
export async function collectMedia(transfer) {
  const files=[],failed=[];
  let skipped=0;
  const items=[...(transfer.items??[])].filter(item=>item.kind==='file');
  const roots=items.length?items.map(item=>item.webkitGetAsEntry?.()??item.getAsFile()):[...transfer.files];
  async function visit(entry) {
    try {
      if(!entry)throw Error(ui('无法读取素材','Unreadable item'));
      if(entry.isDirectory){
        const reader=entry.createReader();
        while(true){
          const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
          if(!batch.length)break;
          for(const child of batch)await visit(child);
        }
      }else if(!mediaName.test(entry.name))skipped++;
      else files.push(entry.isFile?await new Promise((resolve,reject)=>entry.file(resolve,reject)):entry);
    }catch(err){failed.push((entry?.name??'')+' · '+err.message);}
  }
  for(const root of roots)await visit(root);
  return {files,failed,skipped};
}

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
  function create(kind) {
    if(occupied()||get('viewport').classList.contains('proposal'))return;
    pause();
    try {
      const {frame,current}=read();
      const {doc,id}=addLayer(current,scene.id,{kind,frame});
      change(doc);
      select([id],frame);
      hint();
    }catch(err){error(err);}
  }
  const folder=picker.cloneNode();
  folder.id='importFolder';folder.removeAttribute('accept');folder.webkitdirectory=true;
  actions.append(folder);
  const menu=document.createElement('div');
  menu.id='importMenu';menu.popover='auto';
  for(const [target,label] of [[picker,ui('导入文件','Import files')],[folder,ui('导入文件夹','Import folder')]]){
    const option=document.createElement('button');
    option.textContent=label;
    option.onclick=()=>{menu.hidePopover();target.click();};
    menu.append(option);
  }
  button('importMedia',ui('导入','Import'),'folder',null);
  const trigger=get('importMedia');
  trigger.popoverTargetElement=menu;
  get('importSlot').append(trigger);
  document.body.append(menu);
  button('insertText',ui('文字','Text'),'text',()=>create('text'));
  button('insertRect',ui('矩形','Rect'),'shape',()=>create('rectangle'));
  button('insertDisc',ui('椭圆','Oval'),'circle',()=>create('ellipse'));
  const add=get('addAsset');
  add.onclick=()=>{
    const file=updateLibrary.file(add.dataset.path);
    if(file){get('preview').close();void insert([file]);}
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
  async function importBatch(source){
    hint(ui('正在扫描素材…','Scanning media…'));
    try{
      const {files,failed,skipped}=await collectMedia(source);
      const {imported,failed:errors}=files.length?await upload(files):{imported:[],failed:[]};
      const count=failed.length+errors.length;
      const summary=ui('已导入 '+imported.length+'，跳过 '+skipped+'，失败 '+count,
        imported.length+' imported, '+skipped+' skipped, '+count+' failed');
      hint([!files.length&&!count?ui('未找到支持的素材','No supported media'):null,
        summary,failed[0]??errors[0]].filter(Boolean).join(' · '));
    }catch(err){hint(err.message);}
  }
  folder.onchange=()=>{
    const files=[...folder.files];folder.value='';
    if(files.length)void importBatch({files});
  };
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
  dropZone(get('library'),'Files',e=>void importBatch(e.dataTransfer));
  for(const name of ['dragover','drop'])window.addEventListener(name,e=>{
    if(e.dataTransfer.types.includes('Files')) {
      if(!e.defaultPrevented&&name==='drop') hint(ui('请先拖入素材库','Drop files into the library first'));
      e.preventDefault();
    }
  });
  async function insert(files,{frame=read().frame,pivot}={}){
    if(occupied()||!files.length||get('viewport').classList.contains('proposal'))return;
    pause();
    try{
      const generation=read().generation,sizes=[];
      for(const file of files)sizes.push(await dimensions(file));
      if(occupied()||read().generation!==generation)throw Error(ui('工程已变更，请重新添加','Project changed, add again'));
      let doc=read().current;
      const ids=[];
      for(const [i,file] of files.entries()){
        const result=addLayer(doc,scene.id,{kind:file.kind,file,frame,pivot,...sizes[i]});
        doc=result.doc;ids.push(result.id);
      }
      change(doc);select(ids,frame);updateLibrary.record(files);hint();
    }catch(err){error(err);}
  }
  for(const name of ['surface','timeline']){
    const place=e=>{
      if(get('viewport').classList.contains('proposal'))return;
      const items=readResources(e.dataTransfer);
      const timeline=name==='timeline',frame=timeline?controls.frameAt(e.clientX):undefined;
      const box=get('surface').getBoundingClientRect();
      const pivot=[Math.round((e.clientX-box.left)*scene.width/box.width),Math.round((e.clientY-box.top)*scene.height/box.height)];
      if(items.length&&items.every(t=>t.type==='component')){
        const parts=items.map(t=>updateLibrary.components().find(c=>c.key===t.key));
        if(parts.every(Boolean))updateLibrary.copy(parts,frame??read().frame,timeline?undefined:pivot);
        return;
      }
      const files=items.length?items.map(t=>t.type==='asset'&&updateLibrary.file(t.key)):[updateLibrary.file(e.dataTransfer.getData(dragType))];
      if(!files.every(Boolean))return;
      const hit=!timeline&&!e.altKey&&e.target.closest('[data-hit]')?.dataset.hit;
      if(hit&&files.length===1&&read().bound.graph.nodes.get(hit)?.content?.asset?.kind===files[0].kind){
        updateLibrary.replace([hit],files[0]);return;
      }
      void insert(files,timeline?{frame}:{pivot});
    };
    dropZone(get(name),resourceType,place);
    dropZone(get(name),dragType,e=>{if(!e.dataTransfer.types.includes(resourceType))place(e);});
  }
  return {create,upload,insert};
}
export function dragResources(event,items){
  event.dataTransfer.effectAllowed='copy';
  event.dataTransfer.setData(resourceType,JSON.stringify(items.map(({type,key})=>({type,key}))));
  if(items.length===1&&items[0].path)event.dataTransfer.setData(dragType,items[0].path);
}
export function readResources(transfer){
  try{
    const items=JSON.parse(transfer.getData(resourceType));
    if(Array.isArray(items)&&items.every(t=>typeof t?.key==='string'&&['asset','component'].includes(t.type)))return items;
  }catch{}
  return [];
}
