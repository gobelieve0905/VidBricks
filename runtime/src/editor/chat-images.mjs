import {rasterType} from '../../../src/image-type.mjs';
import {aiRequestBytes} from '../../../src/project-size.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,modal} from './forms.mjs';

const formats=['image/png','image/jpeg','image/webp'];
const canAttach=file=>formats.includes(file.type)||!file.type&&/\.(png|jpe?g|webp)$/i.test(file.name);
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

function preview(rows,index,importImage){
  const box=modal('chatImagePreview',ui('本次附图','Attached images'),'image');
  box.dialog.ariaLabel=ui('预览附图','Preview attachments');
  const image=el('img'),caption=el('span');
  const prev=button(ui('上一张','Previous'),()=>show(index-1));
  const next=button(ui('下一张','Next'),()=>show(index+1));
  const save=button(ui('转为工程素材引用','Import and reference'),()=>{
    box.dialog.close();void importImage(rows[index]);
  });
  save.id='chatImportImage';
  async function show(i){
    if(i<0||i>=rows.length)return;
    index=i;
    const row=rows[i];
    prev.disabled=i===0;next.disabled=i===rows.length-1;
    caption.textContent=(i+1)+' / '+rows.length+' · '+row.name;
    image.alt=row.name;image.removeAttribute('src');box.warn('');save.disabled=true;
    const value=await row.ready;
    if(i!==index)return;
    if(value){image.src=value.src;save.disabled=false;}
    else box.warn(ui('图片无法读取','Cannot read image'));
  }
  box.main.append(image);
  box.footer.append(caption);
  if(rows.length>1)box.footer.append(prev,next);
  box.footer.append(save);
  box.dialog.addEventListener('keydown',event=>{
    if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
      event.preventDefault();void show(index+(event.key==='ArrowRight'?1:-1));
    }
  });
  void show(index);box.show();
}

export function chatImages({store,prompt,composer,warn,change,importReferences}){
  const picker=el('input'),list=el('ol','chatImages');
  list.ariaLabel=ui('本次附图，不加入工程','Chat images, not imported into the project');
  picker.type='file';picker.accept=formats.join(',');picker.multiple=true;picker.hidden=true;
  picker.id='chatImageFiles';
  let current;
  function removeRow(row){
    if(!store.chatImages?.includes(row))return;
    store.chatImages=store.chatImages.filter(item=>item!==row);
    if(!store.chatImages.length&&!store.attachment)delete store.requireInline;
    change();prompt.focus();
  }
  async function importImage(row){
    const value=await row.ready;
    if(!value||!store.chatImages?.includes(row))return;
    const {data,mimeType,name}=value.block;
    const file=new File([decodeBytes(data)],name||'image.'+mimeType.split('/')[1],{type:mimeType});
    if(await importReferences([file]))removeRow(row);
  }
  function draw(){
    const rows=store.chatImages;
    list.hidden=!rows?.length;
    if(rows===current)return;
    current=rows;list.replaceChildren();
    for(const [i,row] of (rows??[]).entries()){
      const item=el('li'),img=el('img');
      img.alt=row.name;img.width=60;img.height=52;
      const view=button('',()=>preview(rows,i,importImage));
      view.ariaLabel=view.title=ui('预览 ','Preview ')+(i+1)+' · '+row.name;
      view.append(img);
      const remove=button('×',()=>removeRow(row));
      remove.ariaLabel=remove.title=ui('移除 ','Remove ')+(i+1)+' · '+row.name;
      remove.dataset.removeImage='';
      item.append(view,remove);list.append(item);
      void row.ready.then(value=>{
        if(value)img.src=value.src;
        else{
          view.textContent=ui('无效图片','Invalid');
          view.ariaLabel=view.title=ui('无法读取 · ','Cannot read · ')+row.name;
          item.classList.add('invalid');
        }
      });
    }
  }
  function add(files){
    if(!files.length)return;
    if(!files.every(canAttach)){
      warn(ui('请附加 PNG、JPEG 或 WebP 图片，其他文件可导入工程。','Attach PNG, JPEG or WebP images. Import other files as project media.'));
      return;
    }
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
  return {picker,list,draw,choose:()=>picker.click()};
}
