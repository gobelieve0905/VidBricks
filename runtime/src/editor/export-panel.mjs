import {ui} from '../../../src/language.mjs';
import {componentRange} from '../component-export.mjs';
import {icon} from './icons.mjs';

export function exportPanel({get,pause,request,status,read}) {
  const dialog=document.createElement('dialog');
  dialog.id='delivery';
  dialog.setAttribute('aria-labelledby','deliveryTitle');
  const cancel=ui('取消导出','Cancel export'),start=ui('开始导出','Export');
  dialog.innerHTML=`
    <header id="deliveryTitle">${icon('export')}<span>${ui('导出已保存版本','Export saved version')}</span>
      <form method="dialog"><button aria-label="${ui('关闭','Close')}">${icon('close')}</button></form></header>
    <div class="deliveryBody">
      <strong></strong><div class="spec"></div>
      <label hidden>${ui('实例','Instance')}<select id="mediaInstance"></select></label>
      <label>${ui('格式','Format')}<select id="format">
        <option value="mp4">MP4 · H.264 / AAC</option>
        <option value="png">PNG</option>
      </select></label>
      <label hidden>${ui('图片帧','Image frame')}<input type="number" id="mediaFrame" step="1"></label>
      <p></p>
      <progress hidden max="100" aria-label="${ui('导出进度','Export progress')}"></progress>
      <output role="status"></output>
      <div class="cluster"><button id="cancelExport" hidden>${cancel}</button><button id="render">${start}</button></div>
    </div>`;
  document.body.append(dialog);
  const find=s=>dialog.querySelector(s);
  const progress=find('progress'),message=find('output'),format=get('format'),render=get('render'),stop=get('cancelExport');
  const button=get('export'),label=button.querySelector('span'),original=label.textContent;
  const instance=get('mediaInstance'),still=get('mediaFrame'),heading=find('#deliveryTitle span');
  const savedTitle=heading.textContent;
  let running=false,token,component,savedFormat=format.value;
  function refreshMedia(){
    clear();
    const {graph,scene,instances,ids,frame}=component;
    const png=format.value==='png';
    still.parentElement.hidden=!png;
    try{
      const chosen=instances?[instance.value]:ids;
      const {from,to}=componentRange(graph,chosen);
      still.min=from;still.max=to-1;
      if(!still.value||!still.validity.valid)still.value=frame>=from&&frame<to?frame:Math.floor((from+to-1)/2);
      find('.spec').textContent=[scene.width+' × '+scene.height,scene.fps+' fps',from+'–'+(to-1)+' f',((to-from)/scene.fps).toFixed(2)+' s'].join(' · ');
      find('p').textContent=(png?ui('透明背景，保留画布尺寸。','Transparent, full canvas. '):
        ui('按实例区间导出，使用合成底色并保留关联声音。','Uses the instance range, composition background and linked audio. '))+
        ui('仅导出所选内容，保存至工程的 exports 文件夹。','Only selected content is saved to exports.');
      render.disabled=false;
    }catch(err){find('.spec').textContent='';find('p').textContent=err.message;render.disabled=true;}
  }
  instance.onchange=()=>{still.value='';refreshMedia();};
  function task(state,text=original) {
    button.dataset.task=state;
    label.textContent=text;
    const description=state?original+' · '+text+' · '+find('strong').textContent:original;
    button.title=description;
    button.setAttribute('aria-label',description);
  }
  function reset() {
    task('');
    status();
    format.disabled=instance.disabled=still.disabled=false;
    render.hidden=false;
    stop.hidden=true;
  }
  dialog.oncancel=find('form').onsubmit=()=>{
    if (!running && button.dataset.task) reset();
  };
  const clear=()=>{
    progress.hidden=true;
    message.textContent='';
    message.className='';
    render.textContent=start;
  };
  format.onchange=()=>{
    if(component)return refreshMedia();
    savedFormat=format.value;clear();
  };
  button.onclick=()=>{
    if (button.dataset.task) {
      dialog.showModal();
      return;
    }
    pause();clear();
    component=undefined;format.value=savedFormat;render.disabled=false;
    heading.textContent=savedTitle;
    instance.parentElement.hidden=still.parentElement.hidden=true;
    const {scene,duration,title,dirty,frame}=read();
    find('strong').textContent=scene.id+' · '+title;
    find('.spec').textContent=[scene.width+' × '+scene.height,scene.fps+' fps',(duration/scene.fps).toFixed(2)+' s'].join('   ·   ');
    format.options[1].textContent='PNG · '+ui('当前帧 ','Frame ')+frame;
    find('p').classList.toggle('warning',dirty);
    find('p').textContent=dirty?ui('有未保存的修改。导出将使用上次保存的完整合成。','Unsaved changes. Export uses the last saved composition.'):
      ui('完整合成将保存到工程的 exports 文件夹。','The full composition will be saved in the project’s exports folder.');
    dialog.showModal();
  };
  stop.onclick=async()=>{
    const current=token;
    stop.disabled=true;
    try {await request('/cancel',{token});}
    catch(err){if(running && current===token){message.textContent=err.message;stop.disabled=false;}}
  };
  render.onclick=async()=>{
    if (running)return;
    if (button.dataset.task) {
      reset();
      dialog.close();
      if (!button.disabled) button.click();
      return;
    }
    const {scene,choice,version,revision,frame}=read();
    const png=format.value==='png';
    if(component&&png&&!still.reportValidity())return;
    const componentExport=component?{doc:component.doc,ids:component.instances?[instance.value]:component.ids}:undefined;
    clear();
    running=true;
    token=undefined;
    format.disabled=instance.disabled=still.disabled=stop.disabled=render.hidden=true;
    stop.hidden=false;
    task('running',ui('导出中','Running'));
    dialog.close();
    progress.hidden=false;
    progress.removeAttribute('value');
    message.textContent=ui('正在准备…','Preparing…');
    try {
      const response=await fetch('/export',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({id:scene.id,choice,version,revision,componentExport,frame:png?(component?still.valueAsNumber:frame):undefined})});
      if (!response.ok) throw Error(await response.text());
      let pending='';
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const {value,done}=await reader.read();
        if (done) throw Error(ui('连接中断，请检查输出目录后重试。','Connection lost. Check the output folder before retrying.'));
        const lines=(pending+value).split('\n');
        pending=lines.pop();
        for (const line of lines) {
          const event=JSON.parse(line);
          if (event.stage==='prepare') {token=event.token;stop.disabled=false;}
          if (event.stage==='mix') message.textContent=ui('正在混音…','Mixing…');
          if (event.stage==='frames') {
            progress.value=event.n/event.total*100;
            const percent=Math.min(99,Math.floor(progress.value))+'%';
            if (label.textContent!==percent) task('running',percent);
            message.textContent=ui('正在渲染  ','Rendering  ')+event.n+' / '+event.total;
          }
          if (event.stage==='encode') message.textContent=ui('正在写入并检查音画时长…','Finalizing and checking duration…');
          if (event.stage==='failed') throw Error(event.error);
          if (event.stage==='cancelled') {
            task('cancelled',ui('已取消','Cancelled'));
            progress.hidden=true;message.textContent=ui('已取消导出','Export cancelled');return;
          }
          if (event.stage==='done') {
            task('done',ui('已完成','Done'));
            progress.value=100;
            message.textContent=ui('已保存至 ','Saved to ')+event.destination;
            return;
          }
        }
      }
    } catch(err) {
      task('failed',ui('失败','Failed'));
      progress.hidden=true;message.className='failure';message.textContent=err.message;
    } finally {
      running=false;
      stop.hidden=true;
      render.hidden=false;
      render.textContent=ui('导出设置','Export settings');
    }
  };
  return target=>{
    if(running){dialog.showModal();return;}
    reset();component=target;
    heading.textContent=ui('导出图片或视频','Export image or video');
    find('strong').textContent=target.name;
    find('p').classList.remove('warning');
    instance.replaceChildren();
    instance.parentElement.hidden=!target.instances||target.ids.length<2;
    if(target.instances){
      for(const [i,id] of target.ids.entries()){
        const n=target.graph.nodes.get(id);
        instance.add(new Option((i+1)+' · '+n.name+' ('+n.cutIn+'–'+(n.cutOut-1)+')',id));
      }
      if(target.preferred)instance.value=target.preferred;
    }
    still.value='';still.required=true;
    format.options[1].textContent=ui('PNG · 透明图片','PNG · Transparent');
    format.value='png';
    refreshMedia();dialog.showModal();
  };
}
