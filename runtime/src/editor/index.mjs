import {mountNotes} from './notes.mjs';
import {quickEdit} from './edit-scope.mjs';
import {generated} from '../generated.mjs';
import {drawingPreview} from './drawing-preview.mjs';
import {projectView,changeEdition,editionTitle,sanitizeChoice,editionKey,isMaster} from '../editions.mjs';
import {propertyChanges,trackEdits,handoffReview} from '../manual-edits.mjs';
import {mountProduction} from './production.mjs';
import {mountAssistant,protectTools} from './assistant.mjs';
import {insertTools} from './insert.mjs';
import {connectEditor} from '../../../src/live-editor.mjs';
import {canvasSize} from './canvas-size.mjs';
import {mountLayers} from '../../../src/layer-panel.mjs';
import {imeKey,onEnter} from '../../../src/keyboard.mjs';
import {initializeLanguage,ui} from '../../../src/language.mjs';
import {createStage} from '../Stage.tsx';
import {extendCatalog} from '../catalog.mjs';
import drawings from '../project-art.mjs';
import builtins,{options} from '../art.tsx';
import {validateProject} from '../contract.mjs';
import {selectScene} from '../scene.mjs';
import {createUI,editFields,installHints} from './ui.mjs';
import {icon,decorate} from './icons.mjs';
import {mountCommands} from './commands.mjs';
import {timelineUI} from './timeline.mjs';
import {library} from './library.mjs';
import {curvePanel} from './curve-panel.mjs';
import {soundtrack} from './playback.mjs';
import {exportPanel} from './export-panel.mjs';
import {previewQuality,latestPreview} from './preview.mjs';
import {canvas} from './canvas.mjs';

async function request(route,data,signal) {
  const response=await fetch(route,data?{signal,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});
  if (!response.ok) throw Error(await response.text());
  return response.json();
}

const job=await request('/job');
let saved={manifest:job.manifest,values:job.values},master=saved;
let current=master,manifest=current.manifest,draft=current.values;
const catalogFor=source=>extendCatalog(builtins,source,generated(source)?undefined:drawings);
const registry=new Map(catalogFor(manifest));
const {key,language}=initializeLanguage(job.language??'zh','editor');
const resumeKey='vidbricks.session';
const resume=JSON.parse(sessionStorage.getItem(resumeKey)??'null');
const scene=structuredClone(selectScene(manifest,manifest.compositions.find(s=>s.id===resume?.scene)?.id??new URL(location.href).searchParams.get('composition')??job.scene.id));
let proposalView;
const {reserveAssistant,get,part,fit,identify,empty,setZoom,shadow,surface,section,revealText,openCurves}=createUI(job,scene,language,()=>proposalView?.source??scene);
document.title=scene.id+' · VidBricks #'+location.port;
const editionSession='vidbricks.edition.'+scene.id;
let choice=resume?.choice??JSON.parse(sessionStorage.getItem(editionSession)??'{}');
let {version,revision}=job;
let past=[],future=[],dirty=false,busy=false,conflict=false,reloading=false;
let refreshAssistant,pendingText,disconnected=false;
function textInput(field){
  pendingText=field;
  status();
}
function commitText(){
  const field=pendingText;
  if(field)field.dispatchEvent(new Event('change'));
}

const ownership=new WeakMap(),restored=new WeakMap();
ownership.set(master,job.manual??{});
const manualKey=()=>JSON.stringify([scene.id,editionKey(choice)]);
function marks(){
  const list=ownership.get(master)?.[manualKey()];
  return Array.isArray(list)?list.filter(m=>Array.isArray(m?.path)&&m.path.every(k=>typeof k==='string')):[];
}
function proposed(next){
  const doc=changeEdition(master,scene.id,choice,current,next);
  return projectView(doc,scene.id,choice);
}
const review=(next,replace=false)=>handoffReview(current,proposed(next),scene.id,marks(),replace);
const collisions=(next,replace=false)=>review(next,replace).hits;
let generation=0,frame=0,solo=[],layers,playing=false,scrubbing=false,tick,serial=0;
const bind=values=>validateProject(registry,manifest,values).get(scene.id);
let bound=bind(draft);
let duration=bound.graph.duration;
const stageConfig={...scene,mode:'preview',live:()=>playing,background:manifest.background??options.background,timeoutMs:job.timeoutMs};
const stage=createStage(get('art'),stageConfig);
const quality=previewQuality(),qualityMenu=get('previewQuality');
qualityMenu.onchange=quality.reset;
let panelAt=0;
const scrub=latestPreview(at=>{
  const fps=proposalView?.source.fps??scene.fps;
  return seek(at*scene.fps/fps,at);
});
const isolated=drawingPreview(surface,async manifest=>(await request('/drawing',{manifest,version,revision})).script);
const snapSwitch=get('viewMenu').querySelector('[data-guide="3"]');
const snapping=()=>snapSwitch.checked;
const controls=timelineUI(scene,get('timecode'),{
  wideCurves:()=>openCurves(true),
  preseek(at){
    if(playing||proposalView||occupied()||manifest.art||at===frame||at<0||at>=duration)return;
    stage.preseek(id=>bound.videoSample(id,at));
  },
  preview:()=>proposalView,snapping,toggleSnap:()=>snapSwitch.click(),
  keyControl:name=>part('inspector').querySelector('[data-key-action="'+name+'"]')});
snapSwitch.addEventListener('change',controls.updateSnap);
shadow.addEventListener('change',e=>{
  if(e.target.dataset.guide===snapSwitch.dataset.guide)controls.updateSnap();
});
const audio=soundtrack();
const audible=source=>source.objects.some(n=>n.audio||n.component==='Video'||n.content?.asset?.options.some(o=>o.kind==='video'));
let looping=false,playId=0;
get('loop').setAttribute('aria-pressed',false);
get('loop').onclick=()=>{
  looping=!looping;audio.repeat(looping);
  get('loop').setAttribute('aria-pressed',looping);
};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const read=()=>({catalog:manifest.compositions.map(s=>s.id===scene.id?scene:s),composition:scene.id,frame,draft,busy,dirty,conflict,
  editingField:!!pendingText||!!shadow.activeElement?.matches('input,textarea,select'),
  master,current,choice,version,revision,bound,generation,manual:ownership.get(master)});
const locked=()=>disconnected||busy || plane.dragging() || curves.dragging();
const occupied=()=>locked() || layers?.context().dragging;
function error(err) {
  const message=err?.message??'';
  get('notice').textContent=message.includes('媒体时间越界')?
    ui('视频已到结尾。请减小源偏移、缩短视频片段，或换用更长的视频。','The video has ended. Reduce the source offset, shorten the clip or choose a longer video.'):message;
  get('notice').hidden=!err;
}
function status() {
  get('undo').disabled=busy||!past.length;
  get('redo').disabled=busy||!future.length;
  const unsaved=dirty||!!pendingText;
  const task=get('export').dataset.task;
  get('export').disabled=!task&&(busy||conflict);
  get('export').title=task?get('export').getAttribute('aria-label'):ui('选择版本并导出','Choose a version to export');
  const production=get('production'),title=editionTitle(master,scene.id,choice,ui('母版','Master'));
  production.querySelector('span').textContent=title;
  production.classList.toggle('edition',!isMaster(choice));
  production.title=ui('批量制作 · ','Versions and production · ')+title;
  production.setAttribute('aria-label',production.title);
  get('save').disabled=busy||!unsaved||conflict;
  get('discard').disabled=busy||(!dirty&&!conflict);
  get('status').classList.toggle('dirty',unsaved);
  get('status').textContent=conflict?ui('版本冲突','Conflict'):busy?ui('保存中','Saving'):
    pendingText?ui('正在编辑 · 未保存','Editing · Unsaved'):
    proposalView?(proposalView.number?'V'+proposalView.number+' ':'')+ui('AI 预览 · 尚未应用','AI preview · Not applied'):
    dirty?ui('未保存','Unsaved'):ui('已保存','Saved');
  get('discard').hidden=!dirty&&!conflict;
  get('sync').classList.toggle('changed',dirty||conflict);
  get('sync').title=get('status').textContent;
  refreshAssistant?.();
  get('sync').firstElementChild.outerHTML=icon(conflict?'reset':dirty||busy?'clock':'check',16);
}
// Preview uses the same stage and mixer but never swaps out the editable
// project, undo stack, save target or export source.
function previewProposal(next,number){
  if(!next&&!proposalView)return;
  pause();
  const seconds=proposalView?proposalView.frame/proposalView.source.fps:frame/scene.fps;
  if(next){
    const view=proposed(next);
    const sample=validateProject(catalogFor(view.manifest),view.manifest,view.values).get(scene.id);
    const source=selectScene(view.manifest,scene.id);
    proposalView={...view,sample,source,input:next,number,frame:Math.min(sample.graph.duration-1,Math.round(seconds*source.fps))};
  }else{
    frame=Math.min(duration-1,Math.round(seconds*scene.fps));
    proposalView=null;
  }
  stage.resetMedia();quality.reset();
  get('viewport').classList.toggle('proposal',!!proposalView);
  fit();layers.refresh(true);status();
  void paint();
}
let noteFrameView;
async function paint(values=draft) {
  const seq=++serial,started=performance.now();
  try {
    const active=values===draft?proposalView:null;
    const sample=active?.sample??(values===draft?bound:bind(values));
    const {width,height,fps}=active?.source??scene;
    const at=active?.frame??frame;
    const interactive=playing||scrubbing||plane.dragging()&&values!==draft;
    const displayScale=parseFloat(get('bounds').style.width)/width||1;
    const previewScale=quality.scale(qualityMenu.value,displayScale,devicePixelRatio,interactive);
    Object.assign(stageConfig,{width,height,fps,previewScale,scrubbing,videoSample:sample.videoSample,
      background:(active?.manifest??manifest).background??options.background});
    const result=sample.frame(at,options,active?[]:solo);
    const source=active?.manifest??manifest;
    const separate=generated(source);
    get('art').hidden=separate;
    if(separate){
      const bounds=await isolated.paint({visuals:result.visuals,manifest:source,values:active?.values??values,id:scene.id,at,solo:active?[]:solo,playing,
        settings:{width,height,fps,previewScale,scrubbing,background:stageConfig.background,timeoutMs:stageConfig.timeoutMs}});
      if(bounds?.length){
        const boxes=new Map(bounds.filter(entry=>entry.length===2));
        const masks=new Map(bounds.map(([id,,mask])=>[id,mask]));
        for(const {row} of result.visuals)row.pickMask=masks.get(row.id);
        for(const {row} of result.visuals)if(boxes.has(row.id))row.hitBox=boxes.get(row.id);
      }
    }else{
      isolated.close();
      await stage(at,()=>result);
    }
    if(seq===serial){
      const visuals=result.visuals.filter(({row})=>row.hitBox!==null);
      noteFrameView={seq,at,sample,visuals};
      if(!active)plane.update(visuals,sample.graph);
      if(interactive&&qualityMenu.value==='auto')quality.sample(performance.now()-started,fps);
    }
  } catch (err) {
    if (seq===serial) { pause();plane.update([],bound.graph);error(err); }
  }
}
function seek(at,previewFrame) {
  if (occupied() || !Number.isFinite(at)) return;
  if(!proposalView)frame=Math.min(duration-1,Math.max(0,Math.round(at)));
  if(proposalView)proposalView.frame=Math.min(proposalView.sample.graph.duration-1,
    Math.max(0,previewFrame??Math.round(at*proposalView.source.fps/scene.fps)));
  // Start a cold jump from the actual requested time, before sampling
  // transforms, keyframes and text for all other layers.
  if(!playing&&!proposalView&&!manifest.art&&!solo.length)stage.preseek(id=>bound.videoSample(id,frame),frame);
  // Start the decoder before updating synchronous timeline controls.
  const painting=paint();
  const now=performance.now();
  const transportOnly=(playing||scrubbing)&&now-panelAt<120;
  layers.refresh(false,transportOnly);
  if(!transportOnly){panelAt=now;refreshAssistant?.();}
  return painting;
}
function pause() {
  const restore=playing||scrubbing;
  scrub.cancel();scrubbing=false;
  playing=false;playId++;audio.stop();
  if(restore){
    const before=serial;
    layers.refresh();refreshAssistant?.();
    // Synchronous edits and explicit seeks supersede this restore. Otherwise
    // publish a precise paused frame, including audio readiness and hit masks.
    queueMicrotask(()=>{if(!playing&&!scrubbing&&before===serial)void paint();});
  }
  get('play').removeAttribute('aria-busy');
  cancelAnimationFrame(tick);
  get('play').innerHTML=icon('play',17);
  get('play').setAttribute('aria-label',get('play').title=ui('播放','Play'));
}
async function play(range) {
  if (occupied()||playing) return;
  if(range&&proposalView) return;
  if(scrubbing)pause();
  const view=proposalView,source=view?.source??scene,end=view?.sample.graph.duration??duration;
  if(range)seek(range.from);
  else if ((view?.frame??frame)===end-1) seek(0);
  playing=true;
  get('play').innerHTML=icon('pause',17);
  get('play').setAttribute('aria-label',get('play').title=ui('暂停','Pause'));
  const id=++playId,first=view?.frame??frame;
  let elapsedTime;
  if (audible(source)) {
    get('play').setAttribute('aria-busy','true');
    try {
      elapsedTime=await audio.start({id:scene.id,version,revision,manifest:view?.manifest??manifest,values:view?.values??draft,solo:view?[]:solo},first/source.fps,()=>!range&&looping);
    } catch (err) {
      if (id===playId) {pause();error(err);}
      return;
    }
    if(id!==playId)return;
    get('play').removeAttribute('aria-busy');
  } else {
    const start=performance.now();
    elapsedTime=()=>(performance.now()-start)/1000;
  }
  let completed=0,painting=false;
  function step() {
    if (id!==playId) return;
    // Keep the next clock tick armed while a decoder is busy. Do not queue
    // stale frames or add a display interval after each completed seek.
    tick=requestAnimationFrame(step);
    if(painting)return;
    const elapsed=first+Math.floor(Math.max(0,elapsedTime())*source.fps);
    if(!range&&looping)completed=Math.floor(elapsed/end);
    const target=range?Math.min(range.to,elapsed):elapsed-completed*end;
    const sample=Math.min(target,end-1);
    if(sample!==(view?.frame??frame)){
      painting=true;
      Promise.resolve(seek(Math.round(sample*scene.fps/source.fps),sample)).finally(()=>{painting=false;});
    }
    if (range?elapsed>range.to:!looping&&target>=end) pause();
  }
  tick=requestAnimationFrame(step);
}
function setDocument(next,history=true,requested=choice,origin) {
  if (locked()) return;
  pause();
  const active=sanitizeChoice(next,scene.id,requested);
  const view=projectView(next,scene.id,active);
  const nextRegistry=catalogFor(view.manifest);
  const checked=validateProject(nextRegistry,view.manifest,view.values).get(scene.id);
  const part=selectScene(view.manifest,scene.id);
  let records=ownership.get(next)??ownership.get(master)??{};
  if (history&&!equal(next,master)) {
    if(origin&&equal(active,choice)){
      const changes=propertyChanges(current,view,scene.id);
      if(changes.length)records={...records,[manualKey()]:trackEdits(marks(),changes,origin==='manual')};
    }
    if(!restored.has(next)&&restored.has(master))restored.set(next,restored.get(master));
    past.push(master);
    if (past.length>60)past.shift();
    future=[];
  }
  if (!equal(next,master)||!equal(active,choice))generation++;
  ownership.set(next,records);
  choice=active;
  sessionStorage.setItem(editionSession,JSON.stringify(choice));
  registry.clear();
  for(const [name,entry] of nextRegistry)registry.set(name,entry);
  master=next;current=view;manifest=view.manifest;draft=view.values;
  for(const key of Object.keys(scene))if(!Object.hasOwn(part,key))delete scene[key];
  Object.assign(scene,part);
  const resized=stageConfig.width!==scene.width||stageConfig.height!==scene.height;
  Object.assign(stageConfig,{width:scene.width,height:scene.height,fps:scene.fps,background:manifest.background??options.background});
  duration=checked.graph.duration;
  frame=Math.min(frame,duration-1);
  get('guides').style.inset=(scene.safeArea??5)+'%';
  if(resized)fit();
  stage.resetMedia();quality.reset();
  bound=checked;dirty=!equal(master,saved);
  if (!conflict) error(null);
  status();void paint();
}
function choose(next,requested) {setDocument(next,true,requested);layers.refresh(true);}
function change(next,origin='manual',history) {
  if(history){
    ownership.set(next,history.manual??{});
    restored.set(next,history.restoredFrom);
    choose(next,{});
    return;
  }
  setDocument(changeEdition(master,scene.id,choice,current,next),true,choice,origin);
  layers.refresh(true);
}
function resizeCanvas(){
  if(occupied())return;
  if(proposalView||Object.keys(choice).length){
    error(Error(ui('请切回母版草稿修改画布尺寸。','Switch to the master draft to resize the canvas.')));
    return;
  }
  pause();
  const base=current;
  canvasSize(scene,({width,height})=>{
    if(occupied()||proposalView||current!==base)throw Error(ui('草稿已变化，请重新打开画布尺寸。','Draft changed. Reopen canvas size.'));
    if(width===scene.width&&height===scene.height)return;
    const compositions=manifest.compositions.map(n=>n.id===scene.id?{...n,width,height}:n);
    change({...current,manifest:{...manifest,compositions}});
    get('zoom').value='fit';
    fit();
  });
}
function setDraft(values) {setDocument(changeEdition(master,scene.id,choice,current,{...current,values}),true,choice,'manual');}
function commit(next) { setDraft(next);layers.refresh(true); }
function stepHistory(from,to) {
  if (occupied()||!from.length) return;
  try {
    const before=master;
    setDocument(from.at(-1),false);
    from.pop();to.push(before);status();layers.refresh(true);
  } catch (err) {error(err);}
}
const undo=()=>stepHistory(past,future),redo=()=>stepHistory(future,past);
async function save() {
  commitText();
  if (occupied()||conflict||!dirty) return;
  pause();busy=true;status();
  try {
    const result=await request('/save',{version,revision,id:scene.id,choice,...master,restoredFrom:restored.get(master),manual:ownership.get(master)});
    revision=result.revision;version=result.version;
    saved={...master,values:result.values};busy=false;setDocument(saved,false);
    error(result.historyError?Error(ui('工程已保存，历史登记失败。','Saved. History registration failed. ')+result.historyError):
      result.historyIncomplete?Error(ui('工程已保存，历史依赖不完整。','Saved with incomplete history.')):
      result.manualCacheFailed?Error(ui('工程已保存，手调记录仅在本次会话有效','Project saved. Manual edit tracking is session-only.')):null);
  } catch (err) {error(err);}
  finally {busy=false;status();layers.refresh(true);}
}
function exporting() {
  return get('export').dataset.task==='running';
}
function allowReload() {
  return !exporting() || confirm(ui('重新加载会中断当前导出，仍要继续吗？','Reloading will interrupt the export. Continue?'));
}
function discard() {
  if (occupied() || (dirty&&!confirm(ui('放弃所有未保存的修改？','Discard all unsaved changes?')))) return;
  if (!allowReload()) return;
  reloading=true;
  sessionStorage.removeItem(resumeKey);
  location.reload();
}

const studio={
  selection:()=>layers.context().selection,composition:()=>scene,
  sequences:()=>bound.graph.all,seekPreview(at){
    if(!proposalView)throw Error('预览已关闭，请重新打开');
    pause();return seek(at*scene.fps/proposalView.source.fps,at);
  },seek(at){pause();return seek(at);},
  playback:()=>({frame:proposalView?.frame??frame,playing,duration:proposalView?.sample.graph.duration??duration,
    fps:proposalView?.source.fps??scene.fps}),play,pause,
  clear:()=>plane.selection([])
};
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!imeKey(e)&&!occupied()&&get('workspace').classList.contains('focus')&&!document.querySelector('dialog[open],:popover-open')){
    e.preventDefault();e.stopImmediatePropagation();get('focus').click();
  }
},true);
const plane=canvas({surface,scene,playing:()=>playing,snapping,pause,panel:()=>layers,read,preview:paint,commit,error});
const curves=curvePanel({root:part('curvePanel'),open:openCurves,scene,read,commit,preview:paint,seek,pause,play,occupied});
function select(ids,at){
  if(occupied())return;
  pause();layers.reveal(ids);
  if(at!==undefined)seek(at);
}
const updateLibrary=library({exportMedia:args=>exportMedia(args),audio,upload:(...args)=>upload(...args),plane,registry,get,scene,pause,select,controls,revealText,request,recent:job.recent,media:job.media,options,related:plane.related,read,change,commit,error,occupied});
const insertion=insertTools({get,scene,controls,read,occupied,pause,select,change,error,updateLibrary});
const {upload}=insertion;
updateLibrary.connect(insertion);
get('viewport').addEventListener('pointerdown',e=>{
  if(e.target===get('viewport')&&!e.target.classList.contains('pan'))select([]);
});
layers=mountLayers({studio,read,commit:setDraft,save,undo,redo,locked:()=>!!proposalView||locked(),view:{error,proposal:()=>proposalView,
  scrub(at){
    if(occupied()||playing)return;
    scrubbing=true;void scrub.move(at);
  },
  assistantRange(from,to){
    if(occupied()||proposalView)return;
    const trigger=get('assistant');
    if(trigger.getAttribute('aria-expanded')!=='true')trigger.click();
    get('aiPrompt')?.dispatchEvent(new CustomEvent('referencerange',{detail:{from,to}}));
  },
  hitMode:plane.hitMode,canReplace:updateLibrary.canReplace,replaceTrack:updateLibrary.replaceTrack,
  createPart:updateLibrary.createPart,timeline:get('timeline'),curves,inspector:part('inspector'),surface,identify,empty:(info,values,seek)=>empty(info,values,seek,resizeCanvas),controls,selection(ids){plane.selection(ids);updateLibrary(bound,ids);refreshAssistant?.();},
  isolate:ids=>{pause();solo=ids;void paint();},preview:paint,
  section,snapping,alignments(section){
    const row=document.createElement('div');
    row.className='alignments';
    const actions=[
      ['Left',ui('左对齐','Align left')],['Center',ui('水平居中','Center horizontally')],['Right',ui('右对齐','Align right')],
      ['Top',ui('顶对齐','Align top')],['Middle',ui('垂直居中','Center vertically')],['Bottom',ui('底对齐','Align bottom')]
    ];
    actions.forEach(([glyph,title],i)=>{
      const button=document.createElement('button');
      button.title=ui('对齐画布','Align to canvas')+' · '+title;
      button.dataset.command=button.title;
      decorate(button,'align'+glyph);
      button.onclick=()=>plane.align(i<3?'x':'y',i%3);
      row.append(button);
    });
    section.append(row);
  },actionIcon:(control,id)=>decorate(control,id==='down'?'lower':id),
  protection:(info,ids)=>protectTools({scene,read,ids,commit,warn:error,section:()=>section(info,ui('已保护的属性','Protected properties'))}),
  quickEdit:(info,row,count)=>quickEdit(info,row,bound,count),
  fields:(row,info,...args)=>{
    editFields({error,textInput,registry,request,options,occupied,job:{...job,manifest},scene,read,bound,section},row,info,...args);
    if(!row.audio)updateLibrary.effects(row,section(info,ui('效果','Effects')));
  }
}});
const context={upload,get,read,scene,studio,commit,change,choose,occupied,pause,updateLibrary,registry,select};
function syncSavedBase(base){
  if(dirty||conflict||occupied()||!isMaster(choice))throw Error('草稿已变化，保留本地修改，请重新载入');
  validateProject(catalogFor(base.doc.manifest),base.doc.manifest,base.doc.values);
  ownership.set(base.doc,base.manual);
  saved=base.doc;version=base.version;revision=base.revision;
  past=[];future=[];
  setDocument(saved,false);
  layers.refresh(true);
}
refreshAssistant=mountAssistant({...context,syncSavedBase,reserveAssistant,collisions,review,previewProposal,undo,canUndo:()=>past.length>0,
  captureFrame:()=>proposalView?{at:proposalView.frame,doc:{manifest:proposalView.manifest,values:proposalView.values}}:{at:frame,doc:current}});
const queue=mountProduction(context);
installHints(shadow,get('agent-layers').shadowRoot);
mountCommands(get,()=>[
  ...document.querySelectorAll('#tools [data-command],.resourceMenu [data-command],#help,#transport [data-command],.controls button,#viewOptions'),
  ...document.querySelectorAll('#workspace:not(.focus) #filters button'),
  ...shadow.querySelectorAll('[data-command]'),
  ...get('agent-layers').shadowRoot.querySelectorAll('[data-command]')
],occupied);
const exportMedia=exportPanel({get,pause,request,status,queue,draft:read,save,commitText,
  hasSaved:()=>editionKey(sanitizeChoice(saved,scene.id,choice))===editionKey(choice),
  pending:()=>({scene,choice,version,revision,duration,frame,dirty,title:editionTitle(master,scene.id,choice,ui('母版','Master'))}),
  preview:()=>{
    if(!proposalView)return;
    const {manifest,values,source,frame,sample}=proposalView;
    return {version,revision,frame,scene:source,duration:sample.graph.duration,
      title:ui('AI 预览','AI preview'),previewDoc:{manifest,values}};
  },read:()=>{
    const sceneSaved=selectScene(projectView(saved,scene.id,choice).manifest,scene.id);
    const duration=sceneSaved.duration??sceneSaved.timing.duration;
    return {version,revision,choice,title:editionTitle(saved,scene.id,choice,ui('母版','Master')),dirty,frame:Math.min(frame,duration-1),scene:sceneSaved,duration};
  }
});
get('undo').onclick=undo;
get('redo').onclick=redo;
get('save').onclick=save;
get('discard').onclick=discard;
get('play').onclick=()=>playing?pause():play();
// Transport operates in the preview's clock. Layer edits still use the draft clock.
const transportFrame=()=>proposalView?.frame??frame;
function transportSeek(at){
  pause();
  if(!Number.isFinite(at))return controls.tick(frame);
  if(!proposalView)return seek(at);
  const f=Math.max(0,Math.min(proposalView.sample.graph.duration-1,Math.round(at)));
  return seek(f*scene.fps/proposalView.source.fps,f);
}
get('start').onclick=()=>transportSeek(0);
get('previous').onclick=()=>transportSeek(transportFrame()-1);
get('next').onclick=()=>transportSeek(transportFrame()+1);
get('end').onclick=()=>transportSeek((proposalView?.sample.graph.duration??duration)-1);
controls.frame.onfocus=()=>{pause();controls.frame.select();};
controls.frame.onchange=e=>{
  const at=e.target.valueAsNumber,max=(proposalView?.sample.graph.duration??duration)-1;
  if(!Number.isInteger(at)||at<0||at>max){
    e.target.value=transportFrame();
    return error(Error(ui(`请输入 0 到 ${max} 之间的整数帧号。已停留在原帧。`,`Enter a whole frame number from 0 to ${max}. The playhead has not moved.`)));
  }
  error(null);transportSeek(at);
};
onEnter(controls.frame,()=>controls.frame.blur());
window.addEventListener('keydown',e=>{
  if (imeKey(e) || e.defaultPrevented || document.querySelector('dialog[open],:popover-open') ||
      get('agent-layers').shadowRoot.querySelector(':popover-open')) return;
  const target=e.composedPath()[0];
  if ((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s') {
    e.preventDefault();target.blur?.();void save();return;
  }
  if (target.matches?.('input,select,textarea,[contenteditable=true]')||target.closest?.('.chatImages,.replyGrid')) return;
  if(target.closest?.('.point')&&e.key.startsWith('Arrow'))return;
  if (!occupied()&&e.altKey&&e.code==='KeyK'){
    e.preventDefault();if(!e.repeat)openCurves();return;
  }
  if (e.metaKey||e.ctrlKey) {
    if(e.code==='KeyA'&&!occupied()&&(part('curvePanel').offsetWidth||target.matches?.('.tick'))){
      e.preventDefault();curves.all();return;
    }
    if (e.key.toLowerCase()==='z') {e.preventDefault();e.shiftKey?redo():undo();}
    if (e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.code==='KeyY') {e.preventDefault();redo();}
    return;
  }
  if(occupied())return;
  if(e.altKey&&e.key.startsWith('Arrow')&&!target.closest?.('#head,[role=separator]')){
    const step=e.shiftKey?10:1;
    const [dx,dy]={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];
    e.preventDefault();plane.translate(dx,dy);return;
  }
  if(!e.altKey&&!e.shiftKey){
    const actionName={KeyK:'toggle',BracketLeft:'previous',BracketRight:'next',KeyN:'snap'}[e.code];
    if(actionName){
      e.preventDefault();if(!e.repeat)controls.run(actionName);return;
    }
    if(e.key==='/'&&!get('workspace').classList.contains('focus')){
      e.preventDefault();
      if(!get('library').offsetWidth)get('unfold').click();
      get('find').focus();get('find').select();return;
    }
    if(e.code==='Digit0'){get('zoom').value='fit';fit();return;}
    const action={KeyV:'select',KeyH:'hand',KeyF:'focus',KeyL:'loop',Home:'start',End:'end'}[e.code];
    if(action){e.preventDefault();if(!e.repeat)get(action).click();return;}
  }
  if (e.code==='Space'&&target.closest?.('summary,.tick,#aiSheet button'))return;
  if (e.code==='Space') { e.preventDefault();playing?pause():play(); }
  else if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
    if (target.closest?.('#head,.divider,[role=separator]')) return;
    e.preventDefault();transportSeek(transportFrame()+(e.key==='ArrowLeft'?-1:1));
  }
},true);

function saveTabState(sceneId) {
  commitText();
  const same=sceneId===scene.id;
  const context=layers.context();
  const state={scene:sceneId,choice:same?choice:undefined,frame:same?frame:0,zoom:get('zoom').value,selection:same?context.selection:[],
    manual:[master,...past,...future].map(doc=>ownership.get(doc)),
    solo:same?solo:[],revision,baseManifest:saved.manifest,master,past,future,dirty};
  try{sessionStorage.setItem(resumeKey,JSON.stringify(state));}
  catch(err){
    if(err.name!=='QuotaExceededError')throw err;
    sessionStorage.setItem(resumeKey,JSON.stringify({...state,manual:state.manual.slice(0,1),past:[],future:[]}));
  }
}
function reload(sceneId=scene.id) {
  if (occupied() || reloading) return;
  try {
    saveTabState(sceneId);
    reloading=true;location.reload();
  } catch (err) {error(err);}
}
get('scenes').onchange=e=>{
  if (allowReload()) reload(e.target.value);
  else e.target.value=scene.id;
};
get('locale').onchange=e=>{
  if (!allowReload()) {e.target.value=document.documentElement.lang.startsWith('en')?'en':'zh';return;}
  sessionStorage.setItem(key,e.target.value);reload();
};
// Native reload, browser close and a lost editor connection can precede blur.
function preserveDraft(){
  if(reloading||conflict)return;
  commitText();
  if(dirty||refreshAssistant?.running())try{saveTabState(scene.id);}catch(err){error(err);}
}
window.addEventListener('vidbricks-disconnected',()=>{preserveDraft();disconnected=true;});
window.addEventListener('pagehide',preserveDraft);
window.addEventListener('beforeunload',e=>{
  if (!reloading && (exporting()||dirty||pendingText||busy||refreshAssistant?.running())) {e.preventDefault();e.returnValue=true;}
});
const hotfix=Number(document.documentElement.dataset.hotfix);
const pointers=new Set();
window.addEventListener('pointerdown',e=>pointers.add(e.pointerId),true);
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,e=>pointers.delete(e.pointerId),true);
window.addEventListener('blur',()=>{pointers.clear();if(scrubbing)pause();});
function patchBusy(){
  let focus=document.activeElement;
  while(focus?.shadowRoot?.activeElement)focus=focus.shadowRoot.activeElement;
  return playing || pointers.size || focus?.isContentEditable || focus?.matches('input,textarea,select') ||
    document.querySelector(':popover-open');
}
async function watch() {
  const editing=()=>exporting() || refreshAssistant?.running() || proposalView || shadow.activeElement?.matches('input,textarea') || controls.frame.matches(':focus') || document.querySelector('dialog[open]') || document.activeElement===get('find') || get('aiSheet')?.contains(document.activeElement);
  if (occupied() || reloading || editing()) return;
  const before=version;
  try {
    const next=await request('/version');
    if (before!==version || reloading || occupied() || editing()) return;
    const updating=next.hotfix!==hotfix;
    if (updating && (next.working || patchBusy())) return;
    if (next.version===version) {
      if (updating && !dirty && !conflict) reload();
      return;
    }
    if (next.revision!==revision && dirty) {
      conflict=true;status();error(Error(ui('工程文件已在外部更新。草稿已保留，放弃草稿可载入新版。',
        'Project files changed externally. Your draft is preserved. Discard to reload.')));
    } else reload();
  } catch (err) {error(err);}
}

if (resume) {
  if (resume.revision===revision) {
    try {
      // Reload source-only changes into every unmodified history entry.
      // Never silently rebase a structural draft over another editor's changes.
      const changed=!equal(resume.baseManifest,saved.manifest);
      const entries=[resume.master,...resume.past,...resume.future];
      const rebase=doc=>{
        const next=changed&&equal(doc.manifest,resume.baseManifest)?{...doc,manifest:saved.manifest}:doc;
        if(!changed)ownership.set(next,resume.manual?.[entries.indexOf(doc)]??job.manual??{});
        return next;
      };
      const next=rebase(resume.master);
      if(changed&&next.manifest!==saved.manifest) {
        setDocument(next,false);
        throw Error(ui('工程结构与磁盘版本冲突，已保留当前草稿','Draft and disk structure differ. Your draft is preserved.'));
      }
      setDocument(next,false);
      const compatible=doc=>!changed||equal(doc.manifest,resume.baseManifest);
      past=resume.past.filter(compatible).map(rebase);future=resume.future.filter(compatible).map(rebase);
      sessionStorage.removeItem(resumeKey);
    } catch (err) {conflict=true;error(err);}
  } else if (resume.dirty) {
    conflict=true;
    error(Error(ui('草稿版本冲突，已保留会话副本','Draft conflict. Session copy retained.')));
  } else sessionStorage.removeItem(resumeKey);
  setZoom(resume.zoom);
}
try{setDocument(master,false);}
catch(err){setDocument(master,false,{});error(err);}
fit();pause();status();layers.refresh(true);
layers.restore(resume?.selection??[],resume?.solo??[]);
await seek(resume?.frame??0);
await refreshAssistant.reconnect().catch(error);
mountNotes({...context,related:plane.related,seek,request,
  noteBoxes(sample,at){
    const view=noteFrameView;
    if(view?.seq!==serial||view.sample!==sample||view.at!==at)return [];
    return view.visuals.map(({row})=>({id:row.id,...plane.box(row)}));
  },
  collisions,proposed,previewProposal,revisePreview:refreshAssistant.revisePreview,preview:()=>proposalView});
window.vidbricks=studio;
const token=new URLSearchParams(location.hash.slice(1)).get('vidbricks');
if (token&&job.endpoint) connectEditor(async (route,data)=>{
  if(disconnected)throw Error('编辑器连接已断开');
  const response=await fetch(job.endpoint+route,{method:'POST',headers:{
    'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({...data,editorEpoch:job.editorEpoch})});
  const value=await response.json();
  if (!response.ok) throw Error(value.error);
  return value;
},()=>({composition:scene.id,frame,selection:studio.selection(),dirty,locked:occupied()||!!pendingText||conflict||reloading,
  version,manifest,values:draft,base:revision,choice}),(values,proposed,sounds)=>{
    change({...current,manifest:proposed??current.manifest,values},'ai');
    if(sounds?.length)updateLibrary.add(sounds);
  },
  (message,now)=>request('/drawing',{version:now.version,revision:now.base,id:now.composition,manifest:now.manifest,values:now.values,
    stageDrawing:message.drawing,stageSounds:message.sounds,expectedArt:message.manifest.art}),
  now=>request('/drawing',{version:now.version,revision:now.base,id:now.composition,
    manifest:now.manifest,values:now.values,readDrawing:true}),
  async now=>{
    const response=await request('/ai',{action:'checkpoint',protect:true,version:now.version,revision:now.base,
      id:now.composition,doc:{manifest:now.manifest,values:now.values}});
    const point=response.point;
    return point?{kind:'version',id:point.id,name:point.name,status:point.status}:response;
  });
setInterval(watch,700);
