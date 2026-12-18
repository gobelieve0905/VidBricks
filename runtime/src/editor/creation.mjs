import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field,input} from './forms.mjs';
import {assetUrl} from '../scene.mjs';
import {format} from '../story.mjs';

export function creationTools({ctx,api,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,clear}) {
  const {scene,read,upload,updateLibrary}=ctx;
  const setup=el('div','scopeControls');
  const grid=el('div','twoFields');
  const options={width:input(scene.width,'number',128,4096,2),height:input(scene.height,'number',128,4096,2),
    seconds:input(15,'number',1,600),count:input(3,'number',1,48)};
  for(const [key,label] of [['width',ui('宽度','Width')],['height',ui('高度','Height')],['seconds',ui('时长（秒）','Seconds')],['count',ui('镜头数','Shots')]])
    grid.append(field(key,label,options[key]));
  const fps=dropdown([...new Set([24,25,30,50,60,scene.fps])].map(n=>[String(n),n+' fps']),String(scene.fps));
  const flow=dropdown([['review',ui('先看分镜','Review plan')],['direct',ui('直接生成','Direct')]]);
  grid.append(field('fps',ui('帧率','FPS'),fps),field('flow',ui('生成方式','Workflow'),flow));
  const chosen=new Set();
  const files=el('div','briefMedia'),picker=el('input');
  picker.type='file';picker.id='briefFiles';picker.hidden=true;picker.multiple=true;picker.accept='image/*,audio/*,video/*';
  const add=button(ui('从电脑导入','Import files'),()=>picker.click());
  const heading=el('div','buttonRow'),number=el('strong');
  heading.append(number,add,picker);
  const count=()=>{
    number.textContent=ui('素材','Media')+' · '+chosen.size;
    const list=right.querySelector('.briefStrip');
    if(!list)return;
    list.replaceChildren();
    for(const key of chosen) {
      const file=updateLibrary.file(key);
      if(!file)continue;
      const fig=el('figure'),thumb=file.kind==='image'?el('img'):el('span','',file.kind==='audio'?'♫':'▶');
      if(file.kind==='image'){thumb.src=assetUrl(key);thumb.alt=file.name;}
      fig.append(thumb,el('figcaption','',file.name));list.append(fig);
    }
  };
  function showFiles() {
    files.replaceChildren();
    for(const file of updateLibrary.files()) {
      const row=el('label'),box=input(chosen.has(file.path),'checkbox');
      box.value=file.path;
      const image=file.kind==='image'?el('img'):el('span','',file.kind==='audio'?'♫':'▶');
      if(file.kind==='image'){image.src=assetUrl(file.path);image.alt='';image.loading='lazy';}
      const name=el('span','',file.name);row.title=file.path;
      row.append(box,image,name);files.append(row);
      box.onchange=()=>{if(box.checked)chosen.add(file.path);else chosen.delete(file.path);count();};
    }
    count();
  }
  picker.onchange=safe(async()=>{
    const list=[...picker.files];picker.value='';
    if(!list.length)return;
    add.disabled=run.disabled=true;
    try {
      const {imported,failed}=await upload(list);
      for(const file of imported)chosen.add(file.path);
      showFiles();warn(failed.join(' · '));
    } finally {add.disabled=run.disabled=false;}
  });
  setup.append(grid,heading,files,el('small','',ui('模型仅接收选中素材的名称和类型。可选一条背景音乐。','Only names and media types are sent. Pick up to one music track.')));
  left.append(setup);
  const proceed=button('',safe(()=>start(true)),'primary');
  proceed.id='continueCreation';footer.append(proceed);
  let progress,controller,revision=0;
  const enabled=()=>mode.value==='generate';
  function label() {
    run.textContent=controller?ui('暂停生成','Pause'):flow.value==='review'?ui('生成分镜','Plan shots'):ui('直接生成','Generate now');
  }
  flow.onchange=label;
  const params=()=>({id:scene.id,doc:read().current});
  function display(image) {
    right.replaceChildren();
    proceed.hidden=!progress||progress.stale||!!controller;
    if(!progress||progress.stale) {
      right.append(el('h3','',ui('从提示词生成','Generate from a brief')),
        el('p','',ui('选择素材，描述画面、风格和节奏。完成后先预览，采用时替换当前合成并保留快照。','Pick media and describe the pace and look. Preview before replacing this composition. A snapshot is retained.')));
      right.append(el('div','briefStrip'));count();
      if(progress?.stale)right.append(el('small','',ui('上次任务的草稿已变动，请重新规划。','The source has changed. Generate a new plan.')));
      return;
    }
    const {done,shots,settings}=progress;
    proceed.textContent=done===shots.length?ui('查看成片','View result'):done?ui('继续生成','Resume'):ui('按分镜生成','Build shots');
    const title=el('h3','',ui('分镜','Storyboard')+' · '+done+' / '+shots.length);
    title.id='shotProgress';title.dataset.done=done;
    const bar=el('progress');bar.max=shots.length;bar.value=done;
    right.append(title,bar,el('small','',[settings.width+' × '+settings.height,settings.seconds+' s',settings.fps+' fps'].join(' · ')));
    if(image){const img=el('img','shotSample');img.alt=shots[done-1].name;img.src=image.src;right.append(img);}
    const visuals=progress.files.filter(f=>f.kind!=='audio');
    for(const [i,shot] of shots.entries()) {
      const card=el('article','shotCard');
      card.append(el('strong','',(done>i?'✓ ':'')+(i+1)+'  '+shot.name));
      const grid=el('div','twoFields');
      for(const [key,title] of [['title',ui('标题','Headline')],['body',ui('说明','Copy')],['price',ui('价格','Price')],
        ['button',ui('按钮','Button')],['brand',ui('品牌','Brand')],['seconds',ui('时长权重（秒）','Seconds, normalized')]]) {
        const box=key==='seconds'?input(shot[key],'number',.1,600,.1):input(shot[key]);
        box.disabled=!!controller||done>0;
        box.oninput=()=>{shot[key]=box.type==='number'?box.valueAsNumber:box.value;};
        grid.append(field(key,title,box));
      }
      if(visuals.length) {
        const select=dropdown(visuals.map((f,j)=>[String(j),f.name]),String(shot.media));
        select.disabled=!!controller||done>0;
        select.onchange=()=>shot.media=Number(select.value);
        grid.append(field('visual',ui('画面','Image'),select));
      }
      const sound=dropdown([['bell',ui('铃声','Bell')],['pop',ui('轻弹','Pop')],['rise',ui('上扬','Rise')],['none',ui('静音','None')]],shot.sound);
      sound.disabled=!!controller||done>0;sound.onchange=()=>shot.sound=sound.value;
      grid.append(field('sound',ui('音效','Sound'),sound));card.append(grid);right.append(card);
    }
  }
  async function open() {
    const seq=++revision;
    setup.hidden=!enabled();proceed.hidden=true;
    if(!enabled())return;
    label();showFiles();display();
    const res=await api({action:'resumeCreation',...params()});
    if(seq!==revision||!enabled()||controller||lifetime.aborted)return;
    progress=res.progress;
    if(progress&&!progress.stale) {
      for(const [key,box] of Object.entries(options))box.value=progress.settings[key];
      fps.value=progress.settings.fps;
      if(!prompt.value)prompt.value=progress.prompt;
      chosen.clear();for(const file of progress.files)chosen.add(file.path);
      showFiles();
    }
    display();
  }
  function lock(on) {
    for(const c of [mode,model,prompt,...setup.querySelectorAll('button,input,select')])c.disabled=on;
    label();
  }
  async function start(resume=false) {
    if(controller){controller.abort();return;}
    const base=read(),body=params();
    if(!resume&&!prompt.value.trim())throw Error(ui('请填写创作要求','Enter a brief first'));
    if(!resume&&progress&&!progress.stale&&progress.done<progress.shots.length&&
      !confirm(ui('重新规划会替换未完成的生成记录，继续吗？','Replace the unfinished plan?')))return;
    revision++;clear();display();controller=new AbortController();
    const {signal}=controller;
    lock(true);proceed.hidden=true;
    try {
      if(!resume) {
        const settings=format({...Object.fromEntries(Object.entries(options).map(([k,v])=>[k,v.valueAsNumber])),fps:Number(fps.value)});
        warn(ui('正在按制作规范编排分镜…','Planning shots…'));
        const response=await api({action:'plan',...body,model:model.value,prompt:prompt.value,settings,files:[...chosen]},signal);
        progress=response.progress;
        if(flow.value==='review'){warn('');return;}
      }
      while(true) {
        signal.throwIfAborted();
        const {done,shots,run}=progress;
        warn(ui('正在试渲染镜头 ','Rendering shot ')+Math.min(done+1,shots.length)+' / '+shots.length);
        const response=await api({action:'createShot',...body,run,shots,done},signal);
        progress=response.progress;
        if(response.sound)updateLibrary.add([response.sound]);
        if(response.next) {
          warn('');ready(base,response);progress=null;return;
        }
        display(response.image);
        await new Promise(resolve=>requestAnimationFrame(()=>resolve()));
      }
    } catch(error) {
      if(signal.aborted) {
        warn(ui('已暂停。已完成的镜头已保留。','Paused. Finished shots retained.'));
        if(!lifetime.aborted)progress=(await api({action:'resumeCreation',...body})).progress;
      } else warn(error);
    } finally {
      controller=undefined;lock(false);
      if(progress)display();
    }
  }
  lifetime.addEventListener('abort',()=>controller?.abort());
  return {start,open,enabled,setup,proceed};
}
