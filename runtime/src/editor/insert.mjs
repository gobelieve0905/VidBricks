import {compatibleMedia} from './library-model.mjs';
import {ui} from '../../../src/language.mjs';
import {addLayer} from '../insert.mjs';
import {assetUrl} from '../scene.mjs';
import {modal,el,button as action} from './forms.mjs';
import {icon} from './icons.mjs';

export const resourceType='application/x-vidbricks-resources';
const dragType='application/x-vidbricks-media';
const mediaName=/\.(?:avif|gif|jpe?g|png|svg|webp|m4v|mov|mp4|webm|aac|flac|m4a|mp3|ogg|opus|wav)$/i;
const sourcePaths=new WeakMap();
function sourcePath(file){return file.webkitRelativePath||sourcePaths.get(file)||file.name;}

// Only change the copy sent to /import. Keep the original path for diagnostics.
export function importName(name){
  const safe=name.normalize('NFC').trim().replace(/[\\/:?<>"|*\x00-\x1f\x7f]/g,'_');
  if(safe.startsWith('.'))throw Error(ui('文件名以点开头，请去掉开头的点','Remove the leading dot from the filename'));
  if(safe.length>150||new TextEncoder().encode(safe).length>225)
    throw Error(ui('文件名太长，请缩短名称后再导入。','Shorten the filename to 150 characters and 225 UTF-8 bytes or fewer'));
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(safe)?'_'+safe:safe;
}

function showReport(summary,failed,renamed){
  const view=modal('importReport',ui('导入详情','Import details'),'folder');
  view.main.append(el('strong','',summary));
  for(const [title,rows] of [[ui('导入失败','Failed'),failed],[ui('入库时已改名，原文件未变','Renamed copies · originals unchanged'),renamed]]){
    if(!rows.length)continue;
    const list=el('ol');
    for(const row of rows)list.append(el('li','',row));
    view.main.append(el('h3','',title),list);
  }
  view.footer.append(action(ui('关闭','Close'),()=>view.dialog.close()));
  view.show();
}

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
      else {
        const file=entry.isFile?await new Promise((resolve,reject)=>entry.file(resolve,reject)):entry;
        if(entry.fullPath)sourcePaths.set(file,entry.fullPath.replace(/^\//,''));
        files.push(file);
      }
    }catch(err){failed.push((entry?.fullPath||entry?.name||ui('未知文件','Unknown file'))+' · '+err.message);}
  }
  for(const root of roots)await visit(root);
  return {files,failed,skipped};
}

// For constant-rate MP4 tracks, use nearby sync samples to avoid decoding
// hundreds of intervening frames. This is only a hint, never a validity test.
function syncSamples(data){
  const view=new DataView(data);
  function box(start,end,type){
    for(let i=0;i<256&&start+8<=end;i++){
      const length=view.getUint32(start);
      if(length<8||start+length>end)return;
      if(view.getUint32(start+4)===type)return [start+8,start+length];
      start+=length;
    }
  }
  let area=[0,data.byteLength];
  for(const type of [0x7472616b,0x6d646961,0x6d696e66,0x7374626c]){ // trak/mdia/minf/stbl
    area=box(...area,type);
    if(!area)return;
  }
  const times=box(...area,0x73747473),sync=box(...area,0x73747373); // stts, stss
  if(!times||!sync||times[1]-times[0]<16||sync[1]-sync[0]<8||view.getUint32(times[0]+4)!==1)return;
  const frames=view.getUint32(times[0]+8),count=view.getUint32(sync[0]+4);
  if(!frames||count>8192||sync[0]+8+4*count>sync[1])return;
  return Array.from({length:count},(_,i)=>(view.getUint32(sync[0]+8+4*i)-1)/frames);
}

function probeTimes(duration,samples){
  const near=ratio=>{
    const target=duration*ratio;
    let best=target,distance=Math.min(4,duration*.07);
    for(const fraction of samples??[]){
      const time=fraction*duration+.15;
      if(Math.abs(time-target)<distance){
        best=time;
        distance=Math.abs(time-target);
      }
    }
    return best;
  };
  const middle=near(.5),late=near(.85);
  const points=[middle,near(.75),late,duration-Math.min(.15,duration*.05)];
  return points.filter((t,i)=>!i||t>points[i-1]+.001);
}

// The player can silently shorten a truncated file. Check declared sizes
// without loading the media payload. Stop walking fragmented containers early.
async function checkLength(file,ext){
  const incomplete=()=>{throw Error(ui('文件结尾缺少内容。请重新下载或复制完整文件后再导入。','The end of the file is missing. Download or copy the full file and try again.'));};
  if(ext==='wav'){
    const header=new DataView(await file.slice(0,12).arrayBuffer());
    if(header.byteLength===12&&header.getUint32(0)===0x52494646){
      const size=header.getUint32(4,true);
      if(size!==0xffffffff&&size+8>file.size)incomplete();
    }
  }
  if(!['mp4','m4v','mov','m4a'].includes(ext))return;
  let offset=0,samples;
  for(let i=0;i<32&&offset+8<=file.size;i++){
    const header=new DataView(await file.slice(offset,offset+16).arrayBuffer());
    let size=header.getUint32(0);
    if(!size)break; // Extends to EOF.
    if(size===1){
      if(header.byteLength<16)incomplete();
      size=Number(header.getBigUint64(8));
    }
    if(size<8||size>file.size-offset)incomplete();
    if(header.getUint32(4)===0x6d6f6f76&&size<=512*1024&&file.size>=parallelImportBytes){ // moov
      samples=syncSamples(await file.slice(offset+8,offset+size).arrayBuffer());
    }
    offset+=size;
  }
  return samples;
}

const parallelImportBytes=8*1024*1024;
const timedMedia=/\.(?:mp4|m4v|mov|webm|wav|aac|flac|m4a|mp3|ogg|opus)$/i;
export async function checkImport(file){
  const ext=file.name.split('.').pop().toLowerCase();
  const video=['mp4','m4v','mov','webm'].includes(ext);
  const timed=timedMedia.test(file.name);
  const samples=timed?await checkLength(file,ext):undefined;
  const media=document.createElement(video?'video':timed?'audio':'img');
  const url=URL.createObjectURL(file);
  let timer;
  try{
    if(timed){
      media.preload='auto';
      media.muted=true;
    }
    await new Promise((resolve,reject)=>{
      let point=0;
      const fail=()=>{
        if(!point)return reject(Error(ui('无法读取素材。文件可能已损坏或格式不受支持，请重新下载或转换格式后再导入。','Cannot read this file. Download it again or convert it to a supported format.')));
        const seconds=Math.floor(point);
        const time=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
        reject(Error(ui(`播放到 ${time} 附近时无法继续。请重新下载，或从原文件重新导出后再导入。`,
          `Playback failed near ${time}. Download the file again or export a new copy from the original.`)));
      };
      timer=setTimeout(()=>reject(Error(ui('读取时间过长。请检查文件是否已下载完成，再试一次。','Reading timed out. Finish downloading the file and try again.'))),30000);
      media.onerror=fail;
      if(timed){
        media.onloadeddata=()=>{
          const d=media.duration;
          if(!Number.isFinite(d)||d<=0||(video&&!media.videoWidth))return fail();
          // Fixed work per clip. Stay inside the final frame and avoid seeking
          // to the same timestamp on very short clips.
          const points=probeTimes(d,samples);
          const advance=()=>{
            if(media.error)return fail();
            if(media.seeking)return;
            if(media.readyState<2){media.oncanplay=advance;return;}
            media.oncanplay=null;
            const next=points.shift();
            if(next===undefined)return resolve();
            point=next;
            try{media.currentTime=point;}catch{fail();}
          };
          media.onseeked=advance;
          advance();
        };
      }else media.onload=()=>media.naturalWidth&&media.naturalHeight?resolve():fail();
      media.src=url;
    });
  }finally{
    clearTimeout(timer);
    media.onload=media.onloadeddata=media.onerror=media.onseeked=media.oncanplay=null;
    media.removeAttribute('src');
    if(timed)media.load();
    URL.revokeObjectURL(url);
  }
}

// Large uploads are spooled while the browser seeks. The editor waits for
// approval before publishing or reusing anything from this request.
async function checkedUpload(file,headers){
  const send=signal=>fetch('/import',{method:'POST',headers,body:file,signal});
  if(file.size<parallelImportBytes||!timedMedia.test(file.name)){
    await checkImport(file);
    return send();
  }
  const id=crypto.randomUUID(),controller=new AbortController();
  headers['X-Import-Check']=id;
  const upload=send(controller.signal);
  const check=checkImport(file).then(async()=>{
    const response=await fetch('/import/checked',{method:'POST',headers:{'X-Import-Check':id}});
    if(!response.ok)throw Error(ui('检查未完成，请重新导入。','The check was interrupted. Import the file again.'));
  });
  try{
    const [response]=await Promise.all([upload,check]);
    return response;
  }catch(error){controller.abort();throw error;}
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
  const independent=picker.cloneNode();
  independent.id='importCopy';
  actions.append(folder,independent);
  const menu=document.createElement('div');
  menu.id='importMenu';menu.popover='auto';
  for(const [target,label] of [[picker,ui('导入文件','Import files')],[folder,ui('导入文件夹','Import folder')],[independent,ui('导入独立副本','Import separate copies')]]){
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
  async function upload(files,{failed=[],skipped=0,batch=false,copy=false}={}) {
    pause();
    const imported=[],renamed=[],seen=new Set();
    let reused=0,added=0;
    for (const [index,file] of files.entries()) {
      try {
        if(!mediaName.test(file.name))throw Error(ui('不支持的格式。请先转换为 PNG、MP4 或 WAV 等常用格式。','Unsupported format. Convert the file to PNG, MP4 or WAV and try again.'));
        const name=importName(file.name);
        if(!file.size)throw Error(ui('文件为空，请检查源文件','Empty file. Check the original file'));
        if(file.size>1024**3)throw Error(ui('文件超过 1 GB，请压缩后重试','File exceeds 1 GiB. Compress it and retry'));
        hint(ui('正在导入','Importing')+' '+(index+1)+' / '+files.length);
        const response=await checkedUpload(file,{'Content-Type':'application/octet-stream',
          ...(copy?{'X-VidBricks-Copy':'1'}:{}),'X-Name':encodeURIComponent(name),'X-VidBricks-Version':read().version});
        if(!response.ok){
          const message=(await response.text()).trim();
          if(message.includes('检查未完成'))throw Error(ui('未能完成播放检查。请确认文件可正常播放，再试一次。','The playback check did not finish. Check the file and try again.'));
          if(message.includes('不完整或已损坏'))throw Error(ui('图片不完整或已损坏。请重新下载或另存为 PNG 后再导入。','The image is damaged. Download it again or save a new PNG copy.'));
          if(message.includes('工程已变化'))throw Error(ui('工程已变化，请重新载入后再导入。','Reload the project before importing again.'));
          if(message.includes('ENOSPC'))throw Error(ui('磁盘空间不足，请清理空间后再试。','Free up disk space and try again.'));
          throw Error(ui('无法保存素材。请检查工程文件夹是否可写，再试一次。','Check that the project folder is writable and try again.'));
        }
        const saved=await response.json();
        if(saved.reused)reused++;else added++;
        if(!seen.has(saved.path)){seen.add(saved.path);imported.push(saved);}
        if(!saved.reused&&saved.name!==file.name.normalize('NFC'))renamed.push(sourcePath(file)+' → '+saved.name);
      } catch(err){
        const reason=err.message==='Failed to fetch'?ui('无法连接编辑器，请确认本地服务正在运行后重试','Cannot reach the editor. Check the local service and retry'):err.message;
        failed.push(sourcePath(file)+' · '+reason);
      }
    }
    if(imported.length)updateLibrary.add(imported);
    const summary=ui('已导入 '+added+'，跳过 '+skipped+'，失败 '+failed.length,
      added+' imported, '+skipped+' skipped, '+failed.length+' failed')+
      (reused?ui('，相同素材已复用 '+reused,', identical media reused '+reused):'');
    if(failed.length||renamed.length){
      hint(failed.length===1?summary+' · '+failed[0]:summary);
      notice.append(action(ui('查看详情','View details'),()=>showReport(summary,failed,renamed)));
    }else if(!files.length)hint(ui('未找到支持的素材','No supported media')+' · '+summary);
    else if(batch||reused)hint(summary);
    else hint((imported.length===1?imported[0].name:imported.length+ui(' 个素材',' media files'))+
      ui(' 已入库，拖到画布或时间轴使用',' added. Drag to the canvas or timeline.'));
    return {imported,failed};
  }
  independent.onchange=()=>{const list=[...independent.files];independent.value='';if(list.length)void upload(list,{copy:true});};
  picker.onchange=()=>{const list=[...picker.files];picker.value='';if(list.length)void upload(list);};
  async function importBatch(source){
    hint(ui('正在扫描素材…','Scanning media…'));
    try{
      const {files,failed,skipped}=await collectMedia(source);
      await upload(files,{failed,skipped,batch:true});
    }catch(err){hint(err.message);}
  }
  folder.onchange=()=>{
    const files=[...folder.files];folder.value='';
    if(files.length)void importBatch({files});
  };
  function dropZone(node,type,handler) {
    node.addEventListener('dragover',event=>{
      if (!event.dataTransfer.types.includes(type)) return;
      event.preventDefault();event.dataTransfer.dropEffect='copy';node.classList.add('drop-target');
    });
    const clear=()=>node.classList.remove('drop-target');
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
  // Timeline rows live inside the layer panel's shadow root.
  function trackTarget(e){
    const path=e.composedPath();
    const row=path.find(el=>el.classList?.contains('row'));
    if(!row?.dataset.id)return;
    const n=read().bound.graph.nodes.get(row.dataset.id);
    if(n?.content?.asset)return n;
  }
  const timelineNode=get('timeline');
  let highlighted;
  function highlight(row){
    if(highlighted===row)return;
    highlighted?.classList.remove('replaceTarget');
    highlighted=row;
    row?.classList.add('replaceTarget');
  }
  timelineNode.addEventListener('dragover',e=>{
    if(![resourceType,dragType,'Files'].some(type=>e.dataTransfer.types.includes(type)))return;
    const n=trackTarget(e);
    highlight(n&&updateLibrary.canReplace(n)&&(!e.altKey||e.dataTransfer.types.includes('Files'))?e.composedPath().find(el=>el.classList?.contains('row')):null);
  });
  timelineNode.addEventListener('dragleave',e=>{if(!timelineNode.contains(e.relatedTarget))highlight(null);});
  for(const type of ['drop','dragend'])window.addEventListener(type,()=>highlight(null),true);
  function swap(n,file){
    if(!updateLibrary.canReplace(n)||occupied())return hint(ui('此轨道暂不可替换','Track is not editable'));
    if(!file||!compatibleMedia(n,file.kind))return hint(ui('请为画面选择图片或视频，音轨只能使用音频文件。','Drop one compatible file. Audio tracks require audio.'));
    hint();
    updateLibrary.replace([n.id],file);
  }
  dropZone(timelineNode,'Files',async e=>{
    if(e.dataTransfer.types.includes(resourceType)||get('viewport').classList.contains('proposal'))return;
    const n=trackTarget(e),files=[...e.dataTransfer.files];
    if(!n)return hint(ui('请拖到要替换的媒体片段上','Drop onto a media clip to replace it'));
    if(files.length!==1||!updateLibrary.canReplace(n)||occupied())return swap(n);
    const file=files[0],generation=read().generation;
    const kind=/\.(m4v|mov|mp4|webm)$/i.test(file.name)?'video':/\.(aac|flac|m4a|mp3|ogg|opus|wav)$/i.test(file.name)?'audio':'image';
    if(!compatibleMedia(n,kind))return swap(n);
    const {imported}=await upload(files);
    if(!imported.length)return;
    if(read().generation!==generation)return hint(ui('工程已变更，素材已入库，请重新拖入','Project changed. Drag the imported file again.'));
    swap(n,updateLibrary.file(imported[0].path));
  });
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
      const target=timeline&&!e.altKey&&trackTarget(e);
      if(target)return swap(target,files.length===1?files[0]:null);
      const hit=!timeline&&!e.altKey&&e.target.closest('[data-hit]')?.dataset.hit;
      if(hit&&files.length===1&&compatibleMedia(read().bound.graph.nodes.get(hit),files[0].kind)){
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
