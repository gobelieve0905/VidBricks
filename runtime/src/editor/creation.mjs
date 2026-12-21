import {maxSeconds,reviewColumns,maxShotProbes} from '../creation-limits.mjs';
import {requestScope} from '../creation-impact.mjs';
import {videoQuestion} from './video-question.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,input} from './forms.mjs';
import {assetUrl} from '../scene.mjs';
import {sample} from './asset-analysis.mjs';
import {previewCandidates} from '../media-families.mjs';
import {briefSettings,missingVideoSpecs} from '../brief.mjs';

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

export function creationTools({ctx,store={},tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,mediaChanged,sourceRun,refreshPreview,branch}) {
  const {scene,read,upload,updateLibrary}=ctx;
  const stage=stagePreview(ctx.get('viewport'));
  function report(event){
    if(event.phase==='draftStatus'||event.phase==='stagePreview'){
      if(!controller||controller.signal.aborted)return;
      if(event.phase==='draftStatus')return stage.pending(event.status,event.reason,event.revision);
      const label=event.source?ui('正在查看素材或局部 · ','Inspecting source or detail · ')+event.source+(event.frames.length===1?' · '+event.frames[0]:''):event.draft?ui('工作稿 · 未验收','Draft · Unchecked'):
        event.problem?ui('验收问题 · ','Check failed · ')+(event.problem.object??event.problem.code):ui('生成中 · 抽检画面','Generating · Sampled frames');
      stage.show('data:'+(event.mimeType??'image/png')+';base64,'+event.image,event.frames,label,event.draft?event:undefined);
      return;
    }
    chat.report(event);
  }
  const question=videoQuestion({left,prompt,lifetime});
  const seconds=Math.min(maxSeconds,read().bound.graph.duration/scene.fps);
  const shotsFor=n=>Math.min(48,Math.max(1,Math.floor(n)),Math.max(3,Math.ceil(n/5)));
  let configured={width:scene.width,height:scene.height,fps:scene.fps,seconds,count:shotsFor(seconds)};
  let canvasWidth=scene.width,canvasHeight=scene.height;
  function syncCanvas(){
    if(canvasWidth===scene.width&&canvasHeight===scene.height)return;
    canvasWidth=scene.width;canvasHeight=scene.height;
    configured={...configured,width:canvasWidth,height:canvasHeight};
  }
  let customCount=false;
  const picker=el('input'),media=el('section','chatMedia'),files=el('div','briefMedia');
  picker.type='file';picker.id='briefFiles';picker.hidden=true;picker.multiple=true;picker.accept='image/*,audio/*,video/*';
  const search=el('input');search.type='search';search.placeholder=ui('搜索项目素材','Search project media');
  search.ariaLabel=search.placeholder;
  const previews=input(!!store.previews,'checkbox'),previewLabel=el('label','withImages');
  previewLabel.append(previews,ui('附加视频缩略图和推荐素材预览','Include video thumbnails and other media previews'));
  const chosen=new Set(store.files);
  media.append(search,el('small','',ui('模型可自行读取引用的原件和视频帧。勾选必用以直接使用原件。','The agent can inspect references and choose video frames. Check Required to use an original.')),files,previewLabel);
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
      box.onchange=()=>{if(box.checked)chosen.add(file.path);else chosen.delete(file.path);mediaChanged();};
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
  async function libraryInfo(signal,brief,entry){
    const all=updateLibrary.files();
    const references=new Set();
    if(!entry.repair)for(const [token,name] of brief.matchAll(/@【(?:素材|Media) · ([^】]+)】/g)){
      const path=tokens.get(token)?.path;
      const matches=all.filter(f=>path?f.path===path:name===f.name||name===f.name+' · '+f.path);
      if(matches.length!==1)throw Error(ui('请重新选择引用素材：','Reselect referenced media: ')+name);
      references.add(matches[0]);
    }
    if(entry.repair){
      references.clear();
      for(const row of entry.repair.files.filter(f=>f.reference)){
        const file=all.find(f=>f.path===row.path);
        if(!file)throw Error(ui('引用素材已变化，请检查原方案','Source media changed. Check the saved plan.'));
        references.add(file);
      }
    }
    const pool=entry.repair?[...references]:all;
    const visuals=pool.filter(item=>item.kind!=='audio');
    // Raw sources stay available independently of any optional contact sheet.
    const samples=new Set(visuals.filter(item=>references.has(item)&&(item.kind==='image'||entry.previews)));
    if(entry.previews)for(const file of previewCandidates(visuals,new Set(entry.files),brief)){
      if(samples.size>=references.size+12)break;
      samples.add(file);
    }
    const info=[];
    for(const item of pool){
      signal.throwIfAborted();
      const row={path:item.path,reference:references.has(item)};
      if(item.kind==='video'&&row.reference&&!samples.has(item))row.deferred=true;
      if(item.kind==='audio'&&(row.reference||entry.files.includes(item.path))){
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
          // A failed thumbnail is not evidence that the offline decoder
          // cannot read the file. Keep the actual reference for video_frames.
          if(row.reference)row.deferred=true;
        }
      }
      info.push(row);
    }
    return info;
  }
  footer.append(picker);
  const proceed=button('',safe(()=>start(true)),'primary');
  proceed.id='continueCreation';footer.append(proceed);
  let progress,controller,revision=0,repair,origin;
  function saved(data){
    progress=data?.progress;repair=data?.repair??progress?.repair;origin=data?.origin;
  }
  async function retry(item=repair){
    if(!item||controller||lifetime.aborted)return;
    const entry={text:item.prompt,files:item.files.filter(f=>f.required).map(f=>f.path),preserve:true,repair:item};
    applySettings(item.settings);
    return execute({entry,base:read(),body:params(),resume:false,settings:item.settings,keepSettings:true});
  }
  function actions(){
    const labels={audio:ui('动作与声音','Action and sound'),scene:ui('场景校验','Scene checks'),
      audit:ui('成片复核','Review'),quality:ui('质量修复','Quality repair'),publish:ui('保存预览','Save preview')};
    const card=el('section','aiRecovery');
    card.append(el('strong','',ui('已暂停 · ','Paused · ')+(labels[repair.stage.name]??repair.stage.name)),
      el('small','',[repair.layers?repair.layers+ui(' 层',' layers'):repair.objects+ui(' 个对象',' objects'),repair.settings.seconds+' s',repair.stage.ad?ui('续做启用广告 Skill','Ad Skill on resume'):''].filter(Boolean).join(' · ')));
    const detail=el('details');
    detail.append(el('summary','',ui('查看详细原因','Show details')),el('p','',repair.interruption||ui('未完成最终验收','Final review pending')));
    const buttons=el('div');
    const resumeButton=button(ui('继续修复并生成','Repair and resume'),safe(()=>retry()),'primary');
    resumeButton.id='aiRepair';buttons.append(resumeButton);
    if(progress&&!progress.stale){
      const preview=button(ui('查看已保存预览','View saved preview'),safe(()=>start(true)));
      preview.id='aiSavedPreview';buttons.append(preview);
    }
    buttons.append(button(ui('创建新分支','New branch'),()=>branch(repair)));
    if(repair.stage.binding){
      const {object,frame}=repair.stage.binding;
      card.append(el('small','warning',ui('音效 ','SFX ')+object+' · '+ui('第 '+frame+' 帧','Frame '+frame)));
    }
    card.append(detail,buttons);right.append(card);
  }
  async function viewOriginal(){
    if(!origin||controller)return;
    progress=origin;
    return execute({entry:{text:progress.prompt,preserve:true,files:[]},base:read(),body:{...params(),original:true},resume:true});
  }
  const enabled=()=>mode.value==='generate';
  function label() {
    run.textContent=controller?'■':'↑';
    run.ariaLabel=run.title=controller?ui('停止','Stop'):ui('发送','Send');
  }
  const params=()=>({id:scene.id,doc:read().current,session:chat.session()});
  function display(image) {
    right.replaceChildren();
    proceed.hidden=!progress||progress.stale||!!controller||!!repair;
    if(!controller){
      if(repair)actions();
      if(origin&&origin.run!==progress?.run)right.append(button(ui('查看最初保存的方案','View original plan'),safe(viewOriginal)));
      if(repair)return;
    }
    if(!progress||progress.stale) {
      if(progress?.stale&&!controller)right.append(el('small','',ui('上次任务的草稿已变动，请重新规划。','The source has changed. Generate a new plan.')));
      return;
    }
    const {done,shots,settings}=progress;
    proceed.textContent=done===shots.length?ui('查看成片','View result'):done?ui('继续生成','Resume'):ui('继续生成','Continue');
    const title=el('h3','',ui('生成进度','Progress')+' · '+done+' / '+shots.length);
    title.id='shotProgress';title.dataset.done=done;
    const bar=el('progress');bar.max=shots.length;bar.value=done;
    right.append(title,bar,el('small','',[settings.width+' × '+settings.height,settings.seconds+' s',settings.fps+' fps'].join(' · ')));
    if(image){const img=el('img','shotSample');img.alt=shots[done-1].name;img.src=image.src;right.append(img);}
  }
  function applySettings(settings){
    configured={...settings};customCount=settings.count!==shotsFor(settings.seconds);
  }
  async function open() {
    const seq=++revision;
    proceed.hidden=true;
    if(!enabled())return;
    saved();label();display();
    await chat.loaded;
    if(seq!==revision||!enabled()||lifetime.aborted)return;
    const res=await api({action:'resumeCreation',...params()});
    if(seq!==revision||!enabled()||controller||lifetime.aborted)return;
    saved(res);
    if(progress&&!progress.stale) {
      applySettings(progress.settings);
      if(!repair&&progress.done<progress.shots.length){
        if(!prompt.value)prompt.value=progress.prompt;
        label();
      }
    }
    display();
  }
  function lock(on) {
    mode.disabled=model.disabled=on;
    label();
  }
  async function start(resume=false,entry={text:prompt.value,files:[],preserve:true}) {
    if(controller){controller.abort();return;}
    const base=read(),body=params(),brief=entry.text;
    if(!resume&&!brief.trim())throw Error(ui('请填写创作要求','Enter a brief first'));
    if(!resume&&progress&&!progress.stale&&progress.done<progress.shots.length&&
      !confirm(ui('重新规划会替换未完成的生成记录，继续吗？','Replace the unfinished plan?')))return;
    if(!resume)syncCanvas();
    const requested=resume?null:briefSettings(brief,configured,customCount);
    const newVideo=/(?:另做|新做|另起|再做|再生成|再制作|重新做)(?:一条|一个|一部)|(?:新|另一)(?:的)?(?:视频|短片|广告)|\b(?:new|another) (?:video|film|ad)\b/i.test(brief.replace(/@【[^】]*】/g,' '));
    const local=!resume&&!newVideo&&(['operation','visual','structure','feedback','rule'].includes(requestScope(scene,{prompt:brief,newVideo,frame:entry.frame,selection:entry.scope?.ids},base.current.values).kind)||
      scene.objects?.length&&/(?:第一镜|首镜).*(?:后面|之后|后续|第二镜)|沿用旧玩法/.test(brief));
    const fresh=!local&&!resume&&(newVideo||!sourceRun()&&!chat.hasVideo());
    const specs=missingVideoSpecs(brief);
    const missing=fresh?specs:{};
    // Pixel dimensions in the brief take precedence over the canvas preset.
    // Keep the missing-duration question without offering to revert the size.
    const settings=resume?null:await question.ask(requested,specs.size?configured:requested,missing,brief,customCount);
    if(lifetime.aborted||controller||(!resume&&!settings))return;
    const keepSettings=!resume&&requested!==settings;
    if(!resume){
      applySettings(settings);
    }
    return execute({entry,base,body:{...body,newVideo,fresh,selection:entry.scope?.kind==='selection'?entry.scope.ids:[]},resume,settings,keepSettings});
  }
  function reconnect(entry,ticket){
    const resume=ticket.action==='createShot';
    if(ticket.settings)applySettings(ticket.settings);
    return execute({entry,base:read(),body:params(),resume,ticket});
  }
  async function execute({entry,base,body,resume,settings,keepSettings,ticket}){
    const brief=entry.text;
    revision++;controller=new AbortController();
    if(!resume||ticket)saved();
    display();
    const {signal}=controller;
    lock(true);proceed.hidden=true;warn('');
    stage.start();
    chat.begin(ui('正在读取项目素材','Reading project media'),entry);
    let planned=resume,completed=false,historyUnavailable=false;
    try {
      if(!resume) {
        let response;
        if(ticket)response=await api(null,signal,report,ticket);
        else{
          const library=await libraryInfo(signal,brief,entry);
          const selection={engine:'agent',production:'author',autoMedia:true,library,keepSettings,manualCount:customCount,files:entry.files};
          signal.throwIfAborted();
          chat.report({phase:ui('正在设计画面与节奏','Planning the video')});
          response=await api({action:'plan',...body,...chat.params(),attachment:entry.attachment,sourceRun:entry.repair?.run??sourceRun(),resumeStage:!!entry.repair,frame:entry.frame??base.frame,model:model.value,prompt:brief,settings,
            conversation:entry.repair?[]:chat.fromVersion(sourceRun()),...selection},signal,report);
        }
        planned=true;
        historyUnavailable=!!response.historyUnavailable;
        saved(response);
        applySettings(progress.settings);
        if(repair){
          warn(progress.interruption||ui('方案已保存，等待继续','Saved for later'));
          const state=await api({action:'resumeCreation',...params()});
          saved(state);
          return;
        }
      }
      while(true) {
        signal.throwIfAborted();
        let response;
        if(ticket?.action==='createShot'){
          response=await api(null,signal,report,ticket);
          ticket=null;
        }else{
          const {done,shots,run}=progress;
          chat.report({phase:'shot',index:Math.min(done+1,shots.length),total:shots.length});
          response=await api({action:'createShot',...body,run,done,direct:true,
            prompt:progress.prompt,settings:progress.settings},signal,report);
        }
        progress=response.progress;
        if(response.sounds?.length)updateLibrary.add(response.sounds);
        else if(response.sound)updateLibrary.add([response.sound]);
        if(response.next) {
          warn('');
          const result=await chat.follow(response,{prompt:progress.prompt,conversation:chat.context()},signal);
          signal.throwIfAborted();
          if(repair&&result.recoverable&&!body.original)result.progress.repair=repair;
          ready(base,result);saved();completed=true;
          const notices=[result.updateError];
          if(response.snapshotPending)notices.push(ui('预览已保存。恢复快照暂不可用，应用时将重试。','Preview saved. Backup unavailable. Applying will retry.'));
          if(historyUnavailable||response.historyUnavailable)notices.push(ui('预览已保存，会话记录写入失败。','Preview saved. Chat history could not be saved.'));
          if(notices.some(Boolean))warn(notices.filter(Boolean).join(' '));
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
      }
      if(!lifetime.aborted){
        try{
          let snapshot=await api({action:'resumeCreation',...body});
          // Closing a streaming response can precede the Pi worker releasing its lock.
          for(let i=0;snapshot.busy&&signal.aborted&&!lifetime.aborted&&i<50;i++){
            await new Promise(resolve=>setTimeout(resolve,100));
            snapshot=await api({action:'resumeCreation',...body});
          }
          if(planned||signal.aborted||snapshot.repair)saved(snapshot);
        }
        catch{/* Retain the last known checkpoint and original error. */}
      }
    } finally {
      stage.clear();controller=undefined;lock(false);question.cancel();chat.end(planned,completed);mediaChanged();
      if(progress||repair)display();else if(sourceRun())refreshPreview();
    }
  }
  lifetime.addEventListener('abort',()=>{stage.clear();controller?.abort();});
  async function resume(entry){
    await open();
    if(!enabled()||lifetime.aborted||controller)return;
    if(repair&&!/查看成片/.test(entry.text))return retry();
    if(!progress||progress.stale)throw Error(ui('没有匹配当前草稿的生成进度，请描述要生成的内容。','No matching progress. Describe the video to generate.'));
    return start(true,entry);
  }
  async function revalidate(result){
    if(controller||!result.recoverable)return;
    const base=read();
    controller=new AbortController();
    lock(true);
    warn(ui('正在重新检查全片、图层和声音…','Rechecking frames, layers and sound…'));
    try{
      const verified=await api({action:'revalidateCreation',...params(),run:result.progress.run,done:result.progress.done},controller.signal);
      if(verified.sounds?.length)updateLibrary.add(verified.sounds);
      warn('');
      ready(base,verified);
    }finally{
      controller=null;lock(false);
    }
  }
  async function confirmUpdate(text){
    if(!enabled())return text;
    syncCanvas();
    const current=configured,next=briefSettings(text,current,customCount);
    const choice=missingVideoSpecs(text).size?await question.ask(next,current):next;
    if(!choice)return;
    applySettings(choice);
    if(choice===next)return text;
    return text+'\n'+ui('最终规格 ','Final settings ')+choice.width+'x'+choice.height+', duration '+choice.seconds+'s, '+choice.fps+' fps, '+choice.count+' shots';
  }
  return {question,retry,revalidate,reconnect,hideStage:stage.hide,showStage:()=>{if(controller)stage.resume();},confirmUpdate,start,open,resume,enabled,
    media,showFiles,proceed,applySettings,busy:()=>!!controller,upload:()=>picker.click(),
    required:()=>[...chosen],removeRequired:path=>{chosen.delete(path);showFiles();mediaChanged();},
    selection:()=>({files:[...chosen],previews:previews.checked}),
    setFiles:paths=>{chosen.clear();for(const path of paths)chosen.add(path);mediaChanged();}};
}
