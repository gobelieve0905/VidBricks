import {submission} from './submission.mjs';
import {ui} from '../../../src/language.mjs';
import {isMaster} from '../editions.mjs';
import {rewardLayers} from '../reward-renderer.mjs';
import {patchStack,sampleEffects} from '../effects.mjs';
import {validateProject} from '../contract.mjs';
import {addLayer} from '../insert.mjs';
import {drawingPreview} from './drawing-preview.mjs';
import {button,el,input,modal,field} from './forms.mjs';
import {icon} from './icons.mjs';

export function openOnline({read,scene,options,registry,pause,change,select,request,audio,get},catalog){
  if(get('onlineLibrary')||get('viewport').classList.contains('proposal'))return;
  pause();catalog.stop();
  const initial=read(),ids=[...catalog.selection],{current,frame,version,revision}=initial;
  const {width,height,fps,id}=scene;
  const box=modal('onlineLibrary',ui('在线组件库','Online library'),'globe');
  const {dialog,main,footer,warn}=box;
  const tools=el('div','onlineTools'),search=input('','search'),list=el('div','onlineList');
  const detail=el('div','onlineDetail'),preview=el('div','onlinePreview'),settings=el('div','onlineSettings');
  const title=el('strong'),caption=el('small');
  search.placeholder=ui('搜索名称、用途…','Search resources…');
  search.ariaLabel=search.placeholder;
  const filters=[['all',ui('全部','All')],['motion',ui('动效','Motion')],['audio',ui('音效','Audio')]];
  let kind='all',items=[],serial=0,playId=0,stopView=()=>{},chosen,applying=false,catalogRevision;
  const tabs=filters.map(([type,label])=>button(label,()=>{kind=type;render();}));
  const reload=button('',load);reload.innerHTML=icon('reset');reload.ariaLabel=reload.title=ui('刷新目录','Refresh');
  const upload=button(ui('上传组件','Upload'),()=>{
    stop();
    submission(data=>call('/online-library',{action:'submit',data}),null,ui(false,true));
  });
  tools.append(...tabs,search,reload,upload);
  detail.append(title,caption,preview,settings);
  main.append(tools,list,detail);
  const apply=button(ui('应用','Apply'),commit,'primary');
  footer.append(button(ui('取消','Cancel'),()=>dialog.close()),apply);
  apply.disabled=true;
  const call=(route,body)=>request(route,{...body,version,revision});
  const valid=()=>dialog.open&&read().generation===initial.generation&&read().frame===frame&&
    read().version===version&&read().revision===revision&&!read().busy&&!read().conflict;
  function stop(){
    playId++;audio.stop();stopView();stopView=()=>{};
  }
  function reset(){
    serial++;stop();warn('');chosen=null;apply.disabled=true;
    title.textContent=caption.textContent='';settings.replaceChildren();preview.replaceChildren();
  }
  dialog.addEventListener('close',reset);
  dialog.oncancel=e=>{if(applying)e.preventDefault();};
  search.oninput=render;
  box.show();load();
  async function load(){
    reset();items=[];reload.disabled=true;
    list.textContent=ui('正在验证目录…','Checking catalog…');
    try{
      const data=await call('/online-library',{action:'catalog'});
      if(!dialog.open)return;
      items=data.items;catalogRevision=data.revision;render();
    }catch(e){list.textContent=ui('无法加载，请刷新重试','Could not load. Try refreshing.');warn(e);}
    finally{reload.disabled=false;}
  }
  function render(){
    reset();list.replaceChildren();
    tabs.forEach((b,i)=>b.classList.toggle('active',filters[i][0]===kind));
    for(const item of items){
      if(kind!=='all'&&kind!==item.kind||![item.id,item.name,item.tags,item.author,item.license].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()))continue;
      const row=button('',()=>choose(item,row),'onlineRow');
      row.dataset.resource=item.id;
      const mark=el('span','onlineMark'),label=el('span');
      mark.innerHTML=icon(item.kind==='motion'?'spark':'play',18);
      label.append(el('strong','',item.name),el('small','',item.tags),
        el('small','onlineCredit',item.author+' · '+(item.license||ui('免费创作，商用及再分发需确认','Free creation · Confirm other rights'))));
      row.append(mark,label,el('small','',item.duration.toFixed(2)+'s'));
      list.append(row);
    }
    if(!list.children.length)list.textContent=ui('没有匹配的组件','No matches');
    preview.textContent=ui('选择组件开始试用','Select a resource to preview');
  }
  async function choose(item,row){
    reset();
    const token=serial;
    for(const b of list.children)b.classList.toggle('active',b===row);
    title.textContent=item.name;
    caption.textContent=item.author+' · '+(item.license||ui('商用及再分发需确认','Confirm commercial and distribution rights'))+' · v'+item.version+' · '+item.duration.toFixed(2)+'s';
    preview.textContent=ui('正在校验资源包…','Checking package…');
    try{
      const data=await call('/online-library',{action:'resolve',id:item.id,contentVersion:item.version,catalogRevision});
      if(token!==serial)return;
      preview.replaceChildren();
      chosen={item,...data};
      const master=isMaster(initial.choice);
      const usable=data.effect?motion(chosen):sound(chosen);
      apply.disabled=!usable||!master;
      if(!master)warn(ui('请切回母版后应用','Switch to master to apply'));
    }catch(e){if(token===serial){preview.replaceChildren();warn(e);}}
  }
  function effectDoc(effect){
    return patchStack(current,id,ids,stack=>[...stack,effect]);
  }
  function motion({effect}){
    const target=initial.bound.graph.nodes.get(ids[0]);
    const usable=!!ids.length&&ids.every(key=>{
      const n=initial.bound.graph.nodes.get(key);
      return n&&!n.disabled&&!n.removed&&!n.audio;
    });
    if(effect.reward&&!rewardLayers)settings.append(el('small','',ui(
      '当前版本只预览和应用基础关键帧，不含奖励粒子。',
      'This build previews and applies the base keyframes without reward particles.')));
    apply.textContent=ui('应用到选区','Apply to selection');
    const duration=input(effect.duration,'number',.05,60,.05),strength=input(effect.strength,'number',0,5,.05);
    duration.step=strength.step='any';
    const scrub=input(0,'range',0,1,.001),toggle=button('',()=>run(!running));
    const compare=input(false,'checkbox');
    const controls=el('div','onlineTools');
    controls.append(toggle,scrub);
    settings.append(controls,field('duration',ui('时长（秒）','Duration (s)'),duration),
      field('strength',ui('强度','Strength'),strength));
    let view,mount,doc,bound,raf,running=false,closed=false;
    if(usable){
      const original=el('label','onlineOriginal',ui('查看原画面','Show original'));
      original.prepend(compare);settings.append(original);
      caption.append(' · '+target.name+(ids.length>1?' +'+(ids.length-1):''));
      const holder=el('div','onlineHolder');
      mount=el('div');holder.append(mount);preview.append(holder);
      Object.assign(mount.style,{width:width+'px',height:height+'px',transformOrigin:'0 0',position:'relative'});
      const fit=()=>{
        const scale=Math.min(preview.clientWidth/width,preview.clientHeight/height);
        mount.style.transform='scale('+scale+')';
        holder.style.width=width*scale+'px';holder.style.height=height*scale+'px';
      };
      const observer=new ResizeObserver(fit);observer.observe(preview);fit();
      view=drawingPreview(mount,async manifest=>(await call('/drawing',{manifest,resourcePreview:true})).script);
      stopView=()=>{closed=true;cancelAnimationFrame(raf);observer.disconnect();view.close();};
    }else{
      mount=el('div','onlineSample','V');preview.append(mount);
      warn(ui('样例预览 · 请先选择未锁定的画面图层','Sample only · Select unlocked visual layers'));
      stopView=()=>{closed=true;cancelAnimationFrame(raf);};
    }
    async function paint(p){
      const seconds=p*(effect.duration+effect.delay);
      if(!view){
        const {transform,filter,opacity,overlays}=sampleEffects([effect],seconds,76,76);
        Object.assign(mount.style,{transform,filter,opacity,position:'relative'});
        if(effect.reward){
          mount.replaceChildren();
          for(const style of overlays){
            const dot=el('i');Object.assign(dot.style,{position:'absolute',...style});mount.append(dot);
          }
        }
        return;
      }
      const at=Math.min(target.cutOut-1,target.cutIn+Math.round(seconds*fps));
      const source=compare.checked?current:doc,sample=compare.checked?initial.bound:bound;
      await view.paint({...source,id,at,solo:[],playing:running,visuals:sample.frame(at,options,[]).visuals,
        settings:{width,height,fps,background:source.manifest.background??options.background,timeoutMs:10000}});
      if(!closed)preview.dataset.frame=at;
    }
    let turn=0;
    function run(play){
      const ticket=++turn;
      cancelAnimationFrame(raf);running=play;
      toggle.textContent=play?ui('暂停','Pause'):ui('播放','Play');
      let start;
      async function tick(){
        if(closed||ticket!==turn)return;
        try{
          await paint(+scrub.value);
          if(!running||ticket!==turn||closed)return;
          start??=performance.now()-scrub.value*(effect.duration+effect.delay)*1000;
          scrub.value=((performance.now()-start)/1000/(effect.duration+effect.delay))%1;
          raf=requestAnimationFrame(tick);
        }catch(e){if(!closed&&ticket===turn)warn(e);}
      }
      void tick();
    }
    function update(){
      if(!duration.value||!strength.value||!duration.checkValidity()||!strength.checkValidity())return;
      effect.duration=+duration.value;effect.strength=+strength.value;
      if(usable){doc=effectDoc(effect);bound=validateProject(registry,doc.manifest,doc.values).get(id);}
      run(running);
    }
    duration.required=strength.required=true;
    duration.oninput=strength.oninput=box.safe(update);
    scrub.oninput=()=>run(false);compare.onchange=()=>run(running);
    running=true;update();return usable;
  }
  function sound({wav,item}){
    const bars=el('div','onlineBars');
    for(const peak of item.peaks){const bar=el('i');bar.style.height=Math.max(3,peak*100)+'%';bars.append(bar);}
    preview.append(bars);
    const clip=new Audio('data:audio/wav;base64,'+wav);
    const listen=button(ui('单独试听','Listen'),()=>play(false));
    const mix=button(ui('与原声混听','Play with project'),()=>play(true));
    apply.textContent=ui('插入到播放头','Insert at playhead');
    caption.append(' · '+(frame/fps).toFixed(2)+'s');
    settings.append(listen,mix);
    let raf;
    function halt(){
      playId++;clip.pause();audio.stop();cancelAnimationFrame(raf);
      listen.classList.remove('active');mix.classList.remove('active');
    }
    stopView=halt;clip.onended=halt;
    async function play(together){
      const button=together?mix:listen,active=button.classList.contains('active');
      halt();if(active)return;
      button.classList.add('active');
      const ticket=playId;
      try{
        if(together)await audio.start({...current,id,version,revision,solo:[]},frame/fps,()=>false);
        if(ticket!==playId)return;
        clip.currentTime=0;await clip.play();
        function animate(){
          if(ticket!==playId)return;
          Array.from(bars.children).forEach((b,i)=>b.classList.toggle('past',i/bars.children.length<clip.currentTime/item.duration));
          raf=requestAnimationFrame(animate);
        }
        animate();
      }catch(e){if(ticket===playId){halt();warn(e);}}
    }
    void play(false);return true;
  }
  async function commit(){
    if(applying||!chosen||!isMaster(initial.choice))return;
    for(const field of settings.querySelectorAll('input'))if(!field.reportValidity())return;
    const stale=ui('工程已变化，请重新打开在线库','Project changed. Reopen the library.');
    if(!valid())return warn(stale);
    const {effect,item,bytes}=chosen;
    if(!effect)stop();
    applying=true;dialog.inert=true;
    try{
      if(effect)change(effectDoc(effect));
      else{
        const result=await call('/resources',{action:'import',bytes,selected:[0]});
        if(!valid())throw Error(stale);
        const {doc,id:layer}=addLayer(current,id,{kind:'audio',name:item.name,file:result.files[0],duration:item.duration,frame});
        change(doc);catalog.add(result.files);select([layer],frame);
      }
      dialog.close();
    }catch(e){warn(e);}
    finally{applying=false;dialog.inert=false;}
  }
}
