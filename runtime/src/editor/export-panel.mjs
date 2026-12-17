import {ui} from '../../../src/language.mjs';
import {icon} from './icons.mjs';

export function exportPanel({get,pause,request,read}) {
  const dialog=document.createElement('dialog');
  dialog.id='delivery';
  dialog.setAttribute('aria-labelledby','deliveryTitle');
  const cancel=ui('取消导出','Cancel export'),start=ui('开始导出','Export');
  dialog.innerHTML=`
    <header id="deliveryTitle">${icon('export')}${ui('导出已保存版本','Export saved version')}
      <form method="dialog"><button aria-label="${ui('关闭','Close')}">${icon('close')}</button></form></header>
    <div class="deliveryBody">
      <strong></strong><div class="spec"></div>
      <label>${ui('格式','Format')}<select id="format">
        <option value="mp4">MP4 · H.264 / AAC</option>
        <option value="png">PNG</option>
      </select></label>
      <p></p>
      <progress hidden max="100" aria-label="${ui('导出进度','Export progress')}"></progress>
      <output role="status"></output>
      <div class="cluster"><button id="cancelExport" hidden>${cancel}</button><button id="render">${start}</button></div>
    </div>`;
  document.body.append(dialog);
  const find=s=>dialog.querySelector(s);
  const progress=find('progress'),message=find('output'),format=get('format'),render=get('render'),stop=get('cancelExport');
  const close=find('form button');
  let running=false,token;
  function lock(value) {
    running=value;
    close.disabled=format.disabled=render.disabled=value;
    stop.hidden=!value;stop.disabled=true;
    render.hidden=value;
  }
  dialog.oncancel=e=>{if(running)e.preventDefault();};
  const clear=()=>{
    progress.hidden=true;
    message.textContent='';
    message.className='';
    render.textContent=start;
  };
  format.onchange=clear;
  get('export').onclick=()=>{
    pause();clear();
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
    stop.disabled=true;
    try {await request('/cancel',{token});}
    catch(err){if(running){message.textContent=err.message;stop.disabled=false;}}
  };
  render.onclick=async()=>{
    if (running)return;
    clear();lock(true);
    progress.hidden=false;
    progress.removeAttribute('value');
    message.textContent=ui('正在准备…','Preparing…');
    const {scene,choice,version,revision,frame}=read();
    try {
      const response=await fetch('/export',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({id:scene.id,choice,version,revision,frame:format.value==='png'?frame:undefined})});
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
            message.textContent=ui('正在渲染  ','Rendering  ')+event.n+' / '+event.total;
          }
          if (event.stage==='encode') message.textContent=ui('正在写入并检查音画时长…','Finalizing and checking duration…');
          if (event.stage==='failed') throw Error(event.error);
          if (event.stage==='cancelled') {
            progress.hidden=true;message.textContent=ui('已取消导出','Export cancelled');return;
          }
          if (event.stage==='done') {
            progress.value=100;
            message.textContent=ui('已保存至 ','Saved to ')+event.destination;
            render.textContent=ui('再次导出','Export again');
            return;
          }
        }
      }
    } catch(err) {
      progress.hidden=true;message.className='failure';message.textContent=err.message;
      render.textContent=ui('重试','Retry');
    } finally {lock(false);}
  };
}
