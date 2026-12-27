import {rasterType} from '../../../src/image-type.mjs';
import {aiRequestBytes} from '../../../src/project-size.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,modal} from './forms.mjs';
import {imageZoom} from './zoom.mjs';
import {imageOrder} from './chat-image-order.mjs';

const suffixes={'image/png':['.png'],'image/jpeg':['.jpg','.jpeg'],'image/webp':['.webp']};
const formats=Object.keys(suffixes),extensions=[...Object.values(suffixes).flat(),'.jfif','.jpe'];
function suffix(name){
  const i=name.lastIndexOf('.');
  return i<0?'':name.slice(i).toLowerCase();
}
// OS file associations and clipboard MIME hints vary. Keep candidate images
// private to the message until the user explicitly imports the decoded file.
function canAttach({type,name}){
  const ext=suffix(name);
  return formats.includes(type)||extensions.includes(ext)||/^image\/(x-png|jpg|pjpeg|x-webp)$/.test(type)||
    !ext&&(!type||type==='application/octet-stream');
}
function importName({name,mimeType}){
  const ext=suffix(name),valid=suffixes[mimeType];
  if(valid.includes(ext))return name;
  const base=extensions.includes(ext)?name.slice(0,-ext.length):name;
  return (base||'image')+valid[0];
}
const tooLarge=()=>ui('图片超出本次请求容量，请分次发送或导入工程素材。','Images exceed the request size. Send separately or import as project media.');

// Capture the bytes once, in input order. A late read may finish after a
// queue, removal or chat switch. It must never attach to the next draft.
function prepare(file){
  const name=file.name;
  const ready=new Promise(resolve=>{
    const reader=new FileReader();
    reader.onerror=reader.onabort=()=>resolve();
    reader.onload=async()=>{
      try{
        const data=reader.result.slice(reader.result.indexOf(',')+1);
        const mimeType=rasterType(Uint8Array.from(atob(data.slice(0,24)),c=>c.charCodeAt(0)));
        if(!mimeType)return resolve();
        const src='data:'+mimeType+';base64,'+data;
        const image=new Image();
        image.src=src;
        await image.decode();
        resolve({src,block:{name,mimeType,data}});
      }catch{resolve();}
    };
    try{reader.readAsDataURL(file);}catch{resolve();}
  });
  return {name,bytes:4*Math.ceil(file.size/3),ready};
}

export async function imagePayload(rows,signal){
  signal.throwIfAborted();
  const images=Promise.all(rows.map(async row=>{
    const value=await row.ready;
    if(!value)throw Error(ui('图片无法读取，请移除后重新添加 · ','Cannot read image. Remove it and attach again · ')+row.name);
    return value.block;
  }));
  // Stop waiting immediately but keep the original bytes for an explicit retry.
  let onAbort;
  const stopped=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true});
  });
  try{return await Promise.race([images,stopped]);}
  finally{signal.removeEventListener('abort',onAbort);}
}

function decodeBytes(data){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
  const binary=atob(data),bytes=new Uint8Array(binary.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}

function preview(rows,index,importImage,attach){
  const title=attach?ui('回复图片','Reply images'):ui('本次附图','Attached images');
  const box=modal('chatImagePreview',title,'image');
  box.dialog.ariaLabel=attach?title:ui('预览附图','Preview attachments');
  const image=el('img'),caption=el('span');
  const {setReady,dispose}=imageZoom(box,image);
  box.dialog.addEventListener('close',dispose,{once:true});
  const prev=button(ui('上一张','Previous'),()=>show(index-1));
  const next=button(ui('下一张','Next'),()=>show(index+1));
  const save=button(ui('转为工程素材引用','Import and reference'),()=>{
    box.dialog.close();void importImage(rows[index]);
  });
  save.id='chatImportImage';
  const download=button(ui('下载原图','Download original'),()=>{
    const link=el('a');
    link.download=rows[index].name;link.href=image.src;
    link.click();
  });
  const use=button(ui('附到下一条','Attach to draft'),()=>{
    box.dialog.close();attach(rows[index]);
  });
  download.id='chatDownloadImage';use.id='chatAttachReply';
  let generation=0;
  async function show(i){
    if(i<0||i>=rows.length)return;
    const ticket=++generation;
    index=i;
    const row=rows[i];
    prev.disabled=i===0;next.disabled=i===rows.length-1;
    caption.title=caption.textContent=(i+1)+' / '+rows.length+' · '+row.name;
    setReady(false);
    image.alt=row.name;image.removeAttribute('src');box.warn('');
    save.disabled=download.disabled=use.disabled=true;
    const value=await row.ready;
    if(ticket!==generation||!box.dialog.open)return;
    if(value){
      image.src=value.src;
      try{
        await image.decode();
        if(ticket!==generation||!box.dialog.open)return;
        setReady(true);
        caption.title+=' · '+image.naturalWidth+' × '+image.naturalHeight;
        save.disabled=download.disabled=use.disabled=false;
        return;
      }catch{if(ticket!==generation||!box.dialog.open)return;}
    }
    box.warn(ui('图片无法读取','Cannot read image'));
  }
  box.main.append(image);
  box.footer.append(caption);
  if(rows.length>1)box.footer.append(prev,next);
  if(attach){
    const actions=el('div','replyActions');
    actions.append(download,use,save);
    box.footer.append(actions);
  }else box.footer.append(save);
  box.dialog.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.shiftKey||event.altKey||event.metaKey||event.ctrlKey||event.isComposing)return;
    if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
      event.preventDefault();void show(index+(event.key==='ArrowRight'?1:-1));
    }
  });
  void show(index);box.show();
}

// Keep received files in this chat's memory only. Views get temporary URLs
// that are released on disposal, even if the user keeps the chat draft.
function replies(store,lifetime,attach,importReferences){
  const files=store.replyFiles??=new Map(),urls=new Map();
  lifetime.addEventListener('abort',()=>{
    for(const url of urls.values())URL.revokeObjectURL(url);
    urls.clear();
  },{once:true});
  function receive({id,items}){
    if(typeof id!=='string'||!Array.isArray(items))return;
    files.set(id,items.map(({data,mimeType,issue},i)=>{
      if(issue||!formats.includes(mimeType)||typeof data!=='string')return {issue:issue||'format'};
      const name='VidBricks-'+id.slice(0,8)+'-'+(i+1)+'.'+mimeType.split('/')[1];
      try{return {file:new File([decodeBytes(data)],name,{type:mimeType})};}
      catch{return {issue:'format'};}
    }));
  }
  function gallery({id,count}){
    const images=files.get(id);
    if(!images||images.length!==count)return;
    const figure=el('figure','chatReplyImages'),grid=el('div','replyGrid'),rows=[];
    for(const [i,{file,issue}] of images.entries()){
      const error=el('span','replyInfo',(i+1)+' · '+(issue==='size'?
        ui('超出单次回图容量，请在原生客户端查看。','Too large to display. Check the native client.'):
        issue==='unavailable'?ui('未收到图片数据，请在原生客户端查看。','No image data received. Check the native client.'):
          ui('图片格式不支持或文件损坏。','Damaged or unsupported image.')));
      if(!file){grid.append(error);continue;}
      if(!urls.has(file))urls.set(file,URL.createObjectURL(file));
      const src=urls.get(file),index=rows.length;
      rows.push({file,name:file.name,ready:Promise.resolve({src})});
      const img=el('img'),view=button('',()=>preview(rows,index,row=>importReferences([row.file]),row=>attach([row.file])));
      img.loading='lazy';img.decoding='async';
      img.onerror=()=>view.replaceWith(error);
      img.alt=ui('回复图片 ','Reply image ')+(i+1);
      view.title=view.ariaLabel=ui('预览、下载或引用图片 ','Preview, download or use image ')+(i+1);
      img.src=src;view.append(img);grid.append(view);
    }
    figure.append(grid);
    if(rows.length)figure.append(el('figcaption','replyInfo',
      ui('图片仅保留在此页面。点击预览，刷新前请下载或导入。','Kept in this tab. Open to preview. Download or import before reloading.')));
    return figure;
  }
  return {receive,gallery};
}

export function chatImages({store,prompt,composer,warn,change,importReferences,lifetime}){
  const picker=el('input'),list=el('ol','chatImages');
  list.ariaLabel=ui('本次附图，不加入工程','Chat images, not imported into the project');
  picker.type='file';picker.accept=[...formats,...extensions].join(',');picker.multiple=true;picker.hidden=true;
  picker.id='chatImageFiles';
  let current;
  const order=imageOrder(list,composer,lifetime,(from,to)=>{
    if(!current||current!==store.chatImages)return;
    const rows=current.slice();
    rows.splice(to,0,...rows.splice(from,1));
    store.chatImages=current=rows;
    return rows;
  });
  function removeRow(row){
    if(!store.chatImages?.includes(row))return;
    store.chatImages=store.chatImages.filter(item=>item!==row);
    if(!store.chatImages.length&&!store.attachment)delete store.requireInline;
    change();prompt.focus();
  }
  async function importImage(row){
    const value=await row.ready;
    if(!value||!store.chatImages?.includes(row))return;
    const {data,mimeType}=value.block;
    const file=new File([decodeBytes(data)],importName(value.block),{type:mimeType});
    if(await importReferences([file]))removeRow(row);
  }
  function draw(){
    const rows=store.chatImages;
    list.hidden=!rows?.length;
    if(rows===current)return;
    order.reset();current=rows;list.replaceChildren();
    for(const row of rows??[]){
      const item=el('li'),img=el('img');
      img.alt=row.name;img.width=60;img.height=52;img.draggable=false;
      const view=button('',()=>preview(current,current.indexOf(row),importImage));
      view.append(img);
      const remove=button('×',()=>removeRow(row));
      remove.dataset.removeImage='';
      item.append(view);
      if(rows.length>1)order.enable(item,view);
      item.append(remove);list.append(item);
      void row.ready.then(value=>{
        if(value)img.src=value.src;
        else{
          view.textContent=ui('无效图片','Invalid');
          view.ariaLabel=view.title=ui('无法读取 · ','Cannot read · ')+row.name;
          item.classList.add('invalid');
        }
      });
    }
    if(rows)order.number(rows);
  }
  function add(files){
    if(!files.length)return;
    const rows=store.chatImages??[];
    const bytes=rows.reduce((n,row)=>n+row.bytes,0)+files.reduce((n,file)=>n+4*Math.ceil(file.size/3),0);
    if(bytes>aiRequestBytes){warn(tooLarge());return;}
    store.chatImages=[...rows,...files.map(prepare)];
    warn('');change();prompt.focus();
    list.scrollLeft=list.scrollWidth;
  }
  picker.onchange=()=>{add([...picker.files]);picker.value='';};
  prompt.addEventListener('paste',event=>{
    const files=[...event.clipboardData?.files??[]].filter(file=>canAttach(file)||file.type.startsWith('image/'));
    if(prompt.disabled||!files.length)return;
    if(!event.clipboardData.getData('text/plain'))event.preventDefault();
    event.stopPropagation();add(files);
  });
  composer.addEventListener('dragover',event=>{
    if(!event.dataTransfer.types.includes('Files')||event.defaultPrevented)return;
    event.preventDefault();event.dataTransfer.dropEffect='copy';
    composer.classList.add('fileHover');
  });
  composer.addEventListener('dragleave',event=>{
    if(!composer.contains(event.relatedTarget))composer.classList.remove('fileHover');
  });
  composer.addEventListener('drop',event=>{
    composer.classList.remove('fileHover');
    if(event.defaultPrevented||!event.dataTransfer.files.length)return;
    event.preventDefault();event.stopPropagation();
    if(prompt.disabled||prompt.closest('[inert]'))return;
    const files=[...event.dataTransfer.files];
    add(files.filter(canAttach));
    const media=files.filter(file=>!canAttach(file));
    if(media.length)void importReferences(media);
  });
  return {picker,list,draw,choose:()=>picker.click(),...replies(store,lifetime,add,importReferences)};
}
