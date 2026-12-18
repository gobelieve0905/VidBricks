import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field,input} from './forms.mjs';
import {assetUrl} from '../scene.mjs';
import {sample} from './asset-analysis.mjs';
import {briefSettings} from '../brief.mjs';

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
    serial++;clearInterval(timer);layer.remove();canvas.width=0;original=false;
  }
  function start(){
    clear();sync();
    caption.textContent=ui('正在准备素材，等待首版画面','Preparing media · Waiting for first preview');
    viewport.append(layer);
  }
  function show(src,frames,label){
    if(!Array.isArray(frames)||!frames.length||frames.length>12||!frames.every(Number.isFinite))return;
    const id=++serial,image=new Image();
    image.onload=()=>{
      if(id!==serial)return;
      const cols=Math.min(4,frames.length),rows=Math.ceil(frames.length/cols);
      const w=image.width/cols,h=image.height/rows;
      if(!Number.isInteger(w)||!Number.isInteger(h)||!w||!h)return;
      clearInterval(timer);
      canvas.width=w;canvas.height=h;sync();
      const context=canvas.getContext('2d');
      let i=Math.floor(frames.length/2);
      function draw(){
        context.clearRect(0,0,w,h);
        context.drawImage(image,(i%cols)*w,Math.floor(i/cols)*h,w,h,0,0,w,h);
        caption.textContent=label+(frames.length>1?' · '+(i+1)+' / '+frames.length:'');
        i=(i+1)%frames.length;
      }
      draw();
      if(frames.length>1&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
        timer=setInterval(()=>{if(layer.isConnected&&!original&&!document.hidden)draw();},1400);
    };
    image.src=src;
  }
  return {start,show,clear,hide:()=>layer.remove(),resume:()=>viewport.append(layer)};
}

export function creationTools({ctx,tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,sourceRun,refreshPreview}) {
  const {scene,read,upload,updateLibrary}=ctx;
  const stage=stagePreview(ctx.get('viewport'));
  function report(event){
    if(event.phase==='stagePreview'){
      if(controller&&!controller.signal.aborted)stage.show('data:image/png;base64,'+event.image,event.frames,ui('生成中 · 抽检画面','Generating · Sampled frames'));
      return;
    }
    chat.report(event);
  }
  const setup=el('div','scopeControls');
  const grid=el('div','twoFields');
  const seconds=Math.min(600,Math.max(1,Math.round(read().bound.graph.duration/scene.fps)));
  const shotsFor=n=>Math.min(48,Math.max(Math.min(3,n),Math.ceil(n/5)));
  const options={width:input(scene.width,'number',128,4096,2),height:input(scene.height,'number',128,4096,2),
    seconds:input(seconds,'number',1,600),count:input(shotsFor(seconds),'number',1,48)};
  const advanced=el('details','aiAdvanced'),extra=el('div','twoFields');
  advanced.append(el('summary','',ui('高级选项','Advanced options')),extra);
  for(const [key,label] of [['width',ui('宽度','Width')],['height',ui('高度','Height')],['seconds',ui('时长（秒）','Seconds')],['count',ui('镜头数','Shots')]])
    (key==='count'?extra:grid).append(field(key,label,options[key]));
  let customCount=false;
  options.count.oninput=()=>{customCount=true;};
  options.seconds.oninput=()=>{
    if(!customCount&&options.seconds.value&&options.seconds.validity.valid)options.count.value=shotsFor(options.seconds.valueAsNumber);
  };
  const fps=dropdown([...new Set([24,25,30,50,60,scene.fps])].map(n=>[String(n),n+' fps']),String(scene.fps));
  const flow=dropdown([['direct',ui('生成整片','Full video')],['review',ui('先看分镜','Review plan')]]);
  grid.append(field('fps',ui('帧率','FPS'),fps));
  extra.append(field('flow',ui('生成方式','Workflow'),flow));
  const source=dropdown([['auto',ui('AI 自动选材','Auto-select')],['manual',ui('手动指定','Choose manually')]]);
  const auto=()=>source.value==='auto';
  const previews=input(false,'checkbox'),previewLabel=el('label','withImages');
  previewLabel.append(previews,ui('附带图片缩略图和视频抽帧（最多 12 项）','Include thumbnails and video frames (up to 12)'));
  const note=el('small');
  const spec=el('small','aiOutputSpec');
  const configured=()=>({...Object.fromEntries(Object.entries(options).map(([k,v])=>[k,v.valueAsNumber])),fps:Number(fps.value)});
  const settingsFor=()=>briefSettings(prompt.value,configured(),customCount);
  const describe=s=>s.width+' × '+s.height+' · '+s.seconds+' s · '+s.fps+' fps · '+s.count+ui(' 个镜头',' shots');
  function resolveSettings(settings){
    const current=configured();
    if(describe(current)===describe(settings))return Promise.resolve(settings);
    const dialog=el('dialog','aiSettingsConflict');
    const actions=el('div','buttonRow');
    dialog.append(el('strong','',ui('创作要求与视频设置不一致','Video settings differ from your request')),
      el('p','',ui('会话要求　','Request  ')+describe(settings)),
      el('p','',ui('当前设置　','Settings  ')+describe(current)),actions);
    document.body.append(dialog);
    return new Promise(resolve=>{
      actions.append(button(ui('取消','Cancel'),()=>dialog.close()),
        button(ui('使用当前设置','Use settings'),()=>dialog.close('current')),
        button(ui('使用会话要求','Use request'),()=>dialog.close('brief'),'primary'));
      const cancel=()=>dialog.close();
      lifetime.addEventListener('abort',cancel,{once:true});
      dialog.onclose=()=>{
        lifetime.removeEventListener('abort',cancel);dialog.remove();
        resolve(dialog.returnValue==='brief'?settings:dialog.returnValue==='current'?current:null);
      };
      dialog.showModal();
    });
  }
  function showSettings(){
    try{
      const s=configured();
      spec.textContent=s.width+' × '+s.height+' · '+s.seconds+' s · '+s.fps+' fps';
      if(describe(s)!==describe(settingsFor()))spec.textContent+=ui(' · 发送前确认差异',' · Confirm before sending');
      const refs=/@【(?:素材|Media) · /.test(prompt.value);
      if(flow.value==='direct')spec.textContent+=refs?ui(' · 发送引用和验收画面',' · Shares reference and review frames'):ui(' · 可发送验收画面',' · May share review frames');
      else if(refs)spec.textContent+=ui(' · 将发送引用画面',' · Includes referenced frames');
    }catch(error){spec.textContent=error.message;}
  }
  prompt.addEventListener('input',showSettings);setup.oninput=showSettings;fps.onchange=showSettings;

  const chosen=new Set();
  const files=el('div','briefMedia'),picker=el('input');
  picker.type='file';picker.id='briefFiles';picker.hidden=true;picker.multiple=true;picker.accept='image/*,audio/*,video/*';
  const add=button(ui('从电脑导入','Import files'),()=>picker.click());
  const heading=el('div','buttonRow'),number=el('strong');
  heading.append(number,add,picker);
  const count=()=>{
    const pool=updateLibrary.files();
    number.textContent=ui('素材','Media')+' · '+(auto()?pool.length:chosen.size);
    note.textContent=auto()?ui('自动选材。@ 引用会发送缩略图或视频抽帧给所选模型。','Auto-select media. @ references send thumbnails or sampled frames.'):ui('只使用勾选和 @ 引用的素材。引用会发送画面给模型。','Use selected media and @ references. References send sampled frames.');
    files.hidden=auto();
    previewLabel.hidden=!auto();
  };
  function showFiles() {
    files.replaceChildren();
    if(auto()){count();return;}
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
      if(!auto())for(const file of imported)chosen.add(file.path);
      prompt.dispatchEvent(new CustomEvent('resources',{detail:imported.map(file=>({type:'asset',key:file.path}))}));
      showFiles();warn(failed.join(' · '));
    } finally {add.disabled=run.disabled=false;}
  });
  source.onchange=showFiles;
  setup.append(grid,advanced,field('mediaSource',ui('素材来源','Media source'),source),heading,files,note,previewLabel);
  async function libraryInfo(signal){
    const all=updateLibrary.files();
    const references=new Set();
    for(const [token,name] of prompt.value.matchAll(/@【(?:素材|Media) · ([^】]+)】/g)){
      const path=tokens.get(token)?.path;
      const matches=all.filter(f=>path?f.path===path:name===f.name||name===f.name+' · '+f.path);
      if(matches.length!==1)throw Error(ui('请重新选择引用素材：','Reselect referenced media: ')+name);
      references.add(matches[0]);
    }
    const pool=all.filter(f=>auto()||chosen.has(f.path)||references.has(f));
    const visuals=pool.filter(item=>item.kind!=='audio');
    const samples=new Set(visuals.filter(item=>references.has(item)));
    if(samples.size>12)throw Error(ui('每次最多引用 12 个画面素材','Reference at most 12 visual assets'));
    if(auto()&&previews.checked)for(let i=0,n=Math.min(12,visuals.length);i<n&&samples.size<12;i++)
      samples.add(visuals[Math.round(i*(visuals.length-1)/Math.max(1,n-1))]);
    const info=[];
    for(const item of pool){
      signal.throwIfAborted();
      const row={path:item.path,reference:references.has(item)};
      if(item.kind==='audio'){
        const audio=new Audio();
        try{
          await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,3000);
            signal.addEventListener('abort',done,{once:true});
            audio.onloadedmetadata=audio.onerror=done;
            audio.preload='metadata';audio.src=assetUrl(item.path);
          });
          if(Number.isFinite(audio.duration))row.duration=Math.round(audio.duration*10)/10;
        }finally{audio.onloadedmetadata=audio.onerror=null;audio.removeAttribute('src');}
      }else if(samples.has(item)){
        try{
          const {image,width,height,duration,times,change}=await sample(item,true,signal,row.reference);
          if(!image||image.length>380000)throw Error('Image too large');
          Object.assign(row,{image,width,height,duration,times,change});
          if(row.reference&&!signal.aborted)stage.show('data:image/jpeg;base64,'+image,times??[0],ui('参考素材 · 等待首版','Reference · Waiting for preview'));
        }catch{
          signal.throwIfAborted();
          if(row.reference)throw Error(ui('无法读取引用画面，请检查格式或更换素材：','Cannot read referenced frames: ')+item.name);
        }
      }
      info.push(row);
    }
    return info;
  }
  left.append(setup);
  const proceed=button('',safe(()=>start(true)),'primary');
  proceed.id='continueCreation';footer.append(proceed);
  let progress,controller,revision=0;
  const enabled=()=>mode.value==='generate';
  function label() {
    run.textContent=controller?'■':'↑';
    run.ariaLabel=run.title=controller?ui('停止','Stop'):ui('发送','Send');
  }
  flow.onchange=()=>{showSettings();label();if(progress)display();};
  const params=()=>({id:scene.id,doc:read().current,session:chat.session()});
  function display(image) {
    right.replaceChildren();
    proceed.hidden=!progress||progress.stale||!!controller;
    if(!progress||progress.stale) {
      count();
      if(progress?.stale)right.append(el('small','',ui('上次任务的草稿已变动，请重新规划。','The source has changed. Generate a new plan.')));
      return;
    }
    const {done,shots,settings}=progress;
    proceed.textContent=done===shots.length?ui('查看成片','View result'):done?ui('继续生成','Resume'):ui('继续生成','Continue');
    const title=el('h3','',(flow.value==='review'?ui('分镜','Storyboard'):ui('生成进度','Progress'))+' · '+done+' / '+shots.length);
    title.id='shotProgress';title.dataset.done=done;
    const bar=el('progress');bar.max=shots.length;bar.value=done;
    right.append(title,bar,el('small','',[settings.width+' × '+settings.height,settings.seconds+' s',settings.fps+' fps'].join(' · ')));
    if(image){const img=el('img','shotSample');img.alt=shots[done-1].name;img.src=image.src;right.append(img);}
    if(progress.agent||flow.value!=='review')return;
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
      const sound=dropdown([['bell',ui('铃声','Bell')],['pop',ui('轻弹','Pop')],['rise',ui('上扬','Rise')],['none',ui('静音','None')],
        ...(progress.effects??[]).map((f,j)=>['cue:'+j,f.name])],shot.cue==null?shot.sound:'cue:'+shot.cue);
      sound.disabled=!!controller||done>0;sound.onchange=()=>{
        if(sound.value.startsWith('cue:'))shot.cue=Number(sound.value.slice(4));
        else{delete shot.cue;shot.sound=sound.value;}
      };
      grid.append(field('sound',ui('音效','Sound'),sound));card.append(grid);right.append(card);
    }
  }
  function applySettings(settings){
    for(const [key,box] of Object.entries(options))box.value=settings[key];
    const rate=String(settings.fps);
    if(![...fps.options].some(o=>o.value===rate))fps.add(new Option(rate+' fps',rate));
    fps.value=rate;showSettings();
  }
  async function open() {
    const seq=++revision;
    showSettings();proceed.hidden=true;
    if(!enabled())return;
    progress=null;label();showFiles();display();
    await chat.loaded;
    if(seq!==revision||!enabled()||lifetime.aborted)return;
    const res=await api({action:'resumeCreation',...params()});
    if(seq!==revision||!enabled()||controller||lifetime.aborted)return;
    progress=res.progress;
    if(progress&&!progress.stale) {
      if(!progress.agent)flow.value='review';
      customCount=progress.settings.count!==shotsFor(progress.settings.seconds);
      applySettings(progress.settings);
      if(progress.done<progress.shots.length){
        if(!prompt.value)prompt.value=progress.prompt;
        label();
      }
      source.value=progress.autoMedia?'auto':'manual';
      chosen.clear();for(const file of progress.files)if(!progress.agent||file.required)chosen.add(file.path);
      showFiles();showSettings();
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
    const requested=resume?null:settingsFor();
    const settings=resume?null:await resolveSettings(requested);
    if(lifetime.aborted||controller||(!resume&&!settings))return;
    const keepSettings=!resume&&requested!==settings;
    if(!resume)applySettings(briefSettings('',settings));
    revision++;display();controller=new AbortController();
    const {signal}=controller;
    lock(true);proceed.hidden=true;warn('');
    stage.start();
    chat.begin(ui('正在读取项目素材','Reading project media'));
    let planned=resume;
    try {
      if(!resume) {
        const library=await libraryInfo(signal);
        const selection={engine:flow.value==='direct'?'agent':'storyboard',autoMedia:auto(),library,keepSettings,manualCount:customCount,
          files:auto()?undefined:flow.value==='direct'?[...chosen]:library.map(f=>f.path)};
        signal.throwIfAborted();
        chat.report({phase:ui('正在设计画面与节奏','Planning the video')});
        const response=await api({action:'plan',...body,...chat.params(),sourceRun:sourceRun(),frame:base.frame,model:model.value,prompt:prompt.value,settings,
          conversation:chat.fromVersion(sourceRun()),...selection},signal,report);
        if(response.updatedBrief){prompt.value=response.updatedBrief;prompt.dispatchEvent(new Event('input'));}
        planned=true;
        progress=response.progress;
        applySettings(progress.settings);
        if(flow.value==='review'){warn('');return;}
      }
      while(true) {
        signal.throwIfAborted();
        const {done,shots,run}=progress;
        chat.report({phase:'shot',index:Math.min(done+1,shots.length),total:shots.length});
        const response=await api({action:'createShot',...body,run,shots,done,direct:flow.value==='direct'},signal,report);
        progress=response.progress;
        if(response.sounds?.length)updateLibrary.add(response.sounds);
        else if(response.sound)updateLibrary.add([response.sound]);
        if(response.next) {
          warn('');
          const result=await chat.follow(response,{prompt:progress.prompt,conversation:chat.context()},signal);
          signal.throwIfAborted();ready(base,result);progress=null;
          if(result.updateError)warn(result.updateError);
          return;
        }
        if(response.image?.src)stage.show(response.image.src,[response.image.frame],ui('镜头 ','Shot ')+progress.done+' / '+progress.shots.length);
        display(response.image);
        await new Promise(resolve=>requestAnimationFrame(()=>resolve()));
      }
    } catch(error) {
      warn(signal.aborted?ui('已暂停。已完成的镜头已保留。','Paused. Finished shots retained.'):error);
      if(!planned && !signal.aborted){
        progress=null;proceed.hidden=true;right.replaceChildren(el('h3','',ui('本次生成失败','Generation failed')),
          el('p','',ui('之前的方案未被覆盖。调整要求后重试，或重新进入生成模式查看上次方案。','Previous plan retained. Revise and retry or reopen generation to see it.')));
      }else if(!lifetime.aborted&&(signal.aborted||progress)){
        try{
          let saved=await api({action:'resumeCreation',...body});
          // Closing a streaming response can precede the Pi worker releasing its lock.
          for(let i=0;saved.busy&&signal.aborted&&!lifetime.aborted&&i<50;i++){
            await new Promise(resolve=>setTimeout(resolve,100));
            saved=await api({action:'resumeCreation',...body});
          }
          progress=saved.progress;
        }
        catch{/* Retain the last known checkpoint and original error. */}
      }
    } finally {
      stage.clear();controller=undefined;lock(false);chat.end(planned);
      if(progress)display();else if(sourceRun())refreshPreview();
    }
  }
  lifetime.addEventListener('abort',()=>{stage.clear();controller?.abort();});
  async function resume(){
    await open();
    if(!enabled()||lifetime.aborted||controller)return;
    if(!progress||progress.stale)throw Error(ui('没有匹配当前草稿的生成进度，请描述要生成的内容。','No matching progress. Describe the video to generate.'));
    return start(true);
  }
  async function confirmUpdate(text){
    if(!enabled())return text;
    const current=configured(),next=briefSettings(text,current,customCount);
    if(describe(next)===describe(current))return text;
    const choice=await resolveSettings(next);
    if(!choice)return;
    if(choice===next){applySettings(next);return text;}
    return text+'\n'+ui('最终规格 ','Final settings ')+current.width+'x'+current.height+', duration '+current.seconds+'s, '+current.fps+' fps, '+current.count+' shots';
  }
  return {hideStage:stage.hide,showStage:()=>{if(controller)stage.resume();},confirmUpdate,start,open,resume,enabled,setup,proceed,label,spec,applySettings,busy:()=>!!controller,upload:()=>picker.click()};
}
