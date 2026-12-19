import {maxSeconds,reviewColumns,maxShotProbes} from '../creation-limits.mjs';
import {requestScope} from '../creation-impact.mjs';
import {videoQuestion} from './video-question.mjs';
import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field,input} from './forms.mjs';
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
    serial++;clearInterval(timer);layer.remove();canvas.width=0;original=false;
  }
  function start(){
    clear();sync();
    caption.textContent=ui('正在准备素材，等待首版画面','Preparing media · Waiting for first preview');
    viewport.append(layer);
  }
  function show(src,frames,label){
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

export function creationTools({ctx,tokens,api,chat,left,right,footer,prompt,model,mode,lifetime,run,warn,safe,ready,mediaChanged,sourceRun,refreshPreview}) {
  const {scene,read,upload,updateLibrary}=ctx;
  const stage=stagePreview(ctx.get('viewport'));
  function report(event){
    if(event.phase==='stagePreview'){
      if(controller&&!controller.signal.aborted)stage.show('data:image/png;base64,'+event.image,event.frames,event.problem?ui('验收问题 · ','Check failed · ')+(event.problem.object??event.problem.code):ui('生成中 · 抽检画面','Generating · Sampled frames'));
      return;
    }
    chat.report(event);
  }
  const question=videoQuestion({left,prompt,lifetime});
  const seconds=Math.min(maxSeconds,Math.max(1,Math.round(read().bound.graph.duration/scene.fps)));
  const shotsFor=n=>Math.min(48,n,Math.max(3,Math.ceil(n/5)));
  let configured={width:scene.width,height:scene.height,fps:scene.fps,seconds,count:shotsFor(seconds)};
  let customCount=false,reviewPlan=false;
  const picker=el('input'),media=el('section','chatMedia'),files=el('div','briefMedia');
  picker.type='file';picker.id='briefFiles';picker.hidden=true;picker.multiple=true;picker.accept='image/*,audio/*,video/*';
  const search=el('input');search.type='search';search.placeholder=ui('搜索项目素材','Search project media');
  search.ariaLabel=search.placeholder;
  const previews=input(false,'checkbox'),previewLabel=el('label','withImages');
  previewLabel.append(previews,ui('允许附带其他素材预览（共 12 项以内）','Share additional media previews (up to 12 total)'));
  const chosen=new Set();
  media.append(search,el('small','',ui('引用会发送参考画面。勾选必用，制作时会直接使用原件。','References share frames. Check Required to use the original.')),files,previewLabel);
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
  picker.onchange=safe(async()=>{
    const list=[...picker.files];picker.value='';
    if(!list.length)return;
    const {imported,failed}=await upload(list);
    prompt.dispatchEvent(new CustomEvent('resources',{detail:imported.map(file=>({type:'asset',key:file.path}))}));
    prompt.focus();warn(failed.join(' · '));
  });
  async function libraryInfo(signal,brief,entry){
    const all=updateLibrary.files();
    const references=new Set();
    for(const [token,name] of brief.matchAll(/@【(?:素材|Media) · ([^】]+)】/g)){
      const path=tokens.get(token)?.path;
      const matches=all.filter(f=>path?f.path===path:name===f.name||name===f.name+' · '+f.path);
      if(matches.length!==1)throw Error(ui('请重新选择引用素材：','Reselect referenced media: ')+name);
      references.add(matches[0]);
    }
    const pool=all;
    const visuals=pool.filter(item=>item.kind!=='audio');
    const samples=new Set(visuals.filter(item=>references.has(item)));
    if(samples.size>12)throw Error(ui('每次最多引用 12 个画面素材','Reference at most 12 visual assets'));
    if(entry.previews)for(const file of previewCandidates(visuals,new Set(entry.files),brief)){
      if(samples.size>=12)break;
      samples.add(file);
    }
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
  footer.append(picker);
  const proceed=button('',safe(()=>start(true)),'primary');
  proceed.id='continueCreation';footer.append(proceed);
  let progress,controller,revision=0;
  const enabled=()=>mode.value==='generate';
  function label() {
    run.textContent=controller?'■':'↑';
    run.ariaLabel=run.title=controller?ui('停止','Stop'):ui('发送','Send');
  }
  const params=()=>({id:scene.id,doc:read().current,session:chat.session()});
  function display(image) {
    right.replaceChildren();
    proceed.hidden=!progress||progress.stale||!!controller;
    if(!progress||progress.stale) {
      if(progress?.stale&&!controller)right.append(el('small','',ui('上次任务的草稿已变动，请重新规划。','The source has changed. Generate a new plan.')));
      return;
    }
    const {done,shots,settings}=progress;
    proceed.textContent=done===shots.length?ui('查看成片','View result'):done?ui('继续生成','Resume'):ui('继续生成','Continue');
    const title=el('h3','',(reviewPlan?ui('分镜','Storyboard'):ui('生成进度','Progress'))+' · '+done+' / '+shots.length);
    title.id='shotProgress';title.dataset.done=done;
    const bar=el('progress');bar.max=shots.length;bar.value=done;
    right.append(title,bar,el('small','',[settings.width+' × '+settings.height,settings.seconds+' s',settings.fps+' fps'].join(' · ')));
    if(image){const img=el('img','shotSample');img.alt=shots[done-1].name;img.src=image.src;right.append(img);}
    if(progress.agent||!reviewPlan)return;
    const visuals=progress.files.filter(f=>f.kind!=='audio');
    for(const [i,shot] of shots.entries()) {
      const card=el('article','shotCard');
      card.append(el('strong','',(done>i?'✓ ':'')+(i+1)+'  '+shot.name));
      const grid=el('div','twoFields');
      for(const [key,title] of [['title',ui('标题','Headline')],['body',ui('说明','Copy')],['price',ui('价格','Price')],
        ['button',ui('按钮','Button')],['brand',ui('品牌','Brand')],['seconds',ui('时长权重（秒）','Seconds, normalized')]]) {
        const box=key==='seconds'?input(shot[key],'number',.1,maxSeconds,.1):input(shot[key]);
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
    configured={...settings};customCount=settings.count!==shotsFor(settings.seconds);
  }
  async function open() {
    const seq=++revision;
    proceed.hidden=true;
    if(!enabled())return;
    progress=null;label();display();
    await chat.loaded;
    if(seq!==revision||!enabled()||lifetime.aborted)return;
    const res=await api({action:'resumeCreation',...params()});
    if(seq!==revision||!enabled()||controller||lifetime.aborted)return;
    progress=res.progress;
    if(progress&&!progress.stale) {
      reviewPlan=!progress.agent;
      applySettings(progress.settings);
      if(progress.done<progress.shots.length){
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
    const requested=resume?null:briefSettings(brief,configured,customCount);
    const newVideo=/(?:另做|新做|另起|再做|再生成|再制作|重新做)(?:一条|一个|一部)|(?:新|另一)(?:的)?(?:视频|短片|广告)|\b(?:new|another) (?:video|film|ad)\b/i.test(brief.replace(/@【[^】]*】/g,' '));
    const local=!resume&&!newVideo&&(['operation','visual','structure','feedback','rule'].includes(requestScope(scene,{prompt:brief,newVideo,frame:entry.frame,selection:entry.scope?.ids},base.current.values).kind)||
      scene.objects?.length&&/(?:第一镜|首镜).*(?:后面|之后|后续|第二镜)|沿用旧玩法/.test(brief));
    const missing=!local&&!resume&&(newVideo||!sourceRun()&&!chat.hasVideo())?missingVideoSpecs(brief):{};
    const settings=resume?null:await question.ask(requested,configured,missing,brief,customCount);
    if(lifetime.aborted||controller||(!resume&&!settings))return;
    const keepSettings=!resume&&requested!==settings;
    if(!resume){
      applySettings(settings);
      reviewPlan=/先(?:给我)?看(?:看)?分镜|先出分镜|先做分镜|仅生成分镜|只做分镜|storyboard first|review plan/i.test(brief);
    }
    return execute({entry,base,body:{...body,newVideo,autoSound:!local&&(newVideo||!sourceRun()&&!chat.hasVideo()),selection:entry.scope?.kind==='selection'?entry.scope.ids:[]},resume,settings,keepSettings});
  }
  function reconnect(entry,ticket){
    const resume=ticket.action==='createShot';
    reviewPlan=resume?!ticket.direct:ticket.engine==='storyboard';
    if(ticket.settings)applySettings(ticket.settings);
    return execute({entry,base:read(),body:params(),resume,ticket});
  }
  async function execute({entry,base,body,resume,settings,keepSettings,ticket}){
    const brief=entry.text;
    revision++;controller=new AbortController();
    if(!resume||ticket)progress=null;
    display();
    const {signal}=controller;
    lock(true);proceed.hidden=true;warn('');
    stage.start();
    chat.begin(ui('正在读取项目素材','Reading project media'),entry);
    let planned=resume,completed=false;
    try {
      if(!resume) {
        let response;
        if(ticket)response=await api(null,signal,report,ticket);
        else{
          const library=await libraryInfo(signal,brief,entry);
          const selection={engine:!reviewPlan?'agent':'storyboard',autoMedia:true,library,keepSettings,manualCount:customCount,files:entry.files};
          signal.throwIfAborted();
          chat.report({phase:ui('正在设计画面与节奏','Planning the video')});
          response=await api({action:'plan',...body,...chat.params(),attachment:entry.attachment,sourceRun:sourceRun(),frame:entry.frame??base.frame,model:model.value,prompt:brief,settings,
            conversation:chat.fromVersion(sourceRun()),...selection},signal,report);
        }
        planned=true;
        progress=response.progress;
        applySettings(progress.settings);
        if(reviewPlan){warn('');completed=true;return;}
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
          response=await api({action:'createShot',...body,run,shots,done,direct:!reviewPlan,
            prompt:progress.prompt,settings:progress.settings},signal,report);
        }
        progress=response.progress;
        if(response.sounds?.length)updateLibrary.add(response.sounds);
        else if(response.sound)updateLibrary.add([response.sound]);
        if(response.next) {
          warn('');
          const result=await chat.follow(response,{prompt:progress.prompt,conversation:chat.context()},signal);
          signal.throwIfAborted();ready(base,result);progress=null;completed=true;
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
      stage.clear();controller=undefined;lock(false);question.cancel();chat.end(planned,completed);mediaChanged();
      if(progress)display();else if(sourceRun())refreshPreview();
    }
  }
  lifetime.addEventListener('abort',()=>{stage.clear();controller?.abort();});
  async function resume(entry){
    await open();
    if(!enabled()||lifetime.aborted||controller)return;
    if(!progress||progress.stale)throw Error(ui('没有匹配当前草稿的生成进度，请描述要生成的内容。','No matching progress. Describe the video to generate.'));
    return start(true,entry);
  }
  async function confirmUpdate(text){
    if(!enabled())return text;
    const current=configured,next=briefSettings(text,current,customCount);
    const choice=await question.ask(next,current);
    if(!choice)return;
    applySettings(choice);
    if(choice===next)return text;
    return text+'\n'+ui('最终规格 ','Final settings ')+choice.width+'x'+choice.height+', duration '+choice.seconds+'s, '+choice.fps+' fps, '+choice.count+' shots';
  }
  return {question,reconnect,hideStage:stage.hide,showStage:()=>{if(controller)stage.resume();},confirmUpdate,start,open,resume,enabled,
    media,showFiles,proceed,applySettings,busy:()=>!!controller,upload:()=>picker.click(),
    required:()=>[...chosen],removeRequired:path=>{chosen.delete(path);showFiles();mediaChanged();},
    selection:()=>({files:[...chosen],previews:previews.checked}),
    setFiles:paths=>{chosen.clear();for(const path of paths)chosen.add(path);mediaChanged();}};
}
