import {checkMedia} from './media-check.mjs';
import {textEditor} from './typography.mjs';
import {overflows} from '../text-fit.mjs';
import {reflow} from '../../../src/typography.mjs';
import {ui} from '../../../src/language.mjs';
import {setupPanelLayout} from '../../../src/panel-layout.mjs';
import {eventFrame} from '../../../src/timing.mjs';
import {editProject} from '../edit.mjs';

import {icon,kind,decorate} from './icons.mjs';
import {splitter} from './splitter.mjs';
import {shortcutText} from './commands.mjs';

const tool=(id,glyph,title,key='')=>{
  const hint=shortcutText(key);
  return `<button id="${id}" title="${title}${key?'  '+hint:''}" aria-label="${title}"
    ${key?`data-command="${title}" data-key="${hint}"`:''}>${icon(glyph,17)}</button>`;
};
export function createUI(job,scene,language,displayScene=()=>scene) {
  const workspace=document.querySelector('#workspace');
  const get=id=>document.getElementById(id);
  const label=ui('属性','Properties');
  const title=ui('合成','Composition');
  const shortcut=ui('快捷键','Shortcuts');
  const ruler=ui('时间轴','Timeline');
  const media=ui('素材库','Library');
  const categories=[
    {id:'assets',glyph:'image',name:ui('素材','Media'),title:ui('项目素材','Project media')},
    {id:'components',glyph:'component',name:ui('组件','Parts'),title:ui('组件库','Components')},
    {id:'texts',glyph:'text',name:ui('文字','Text'),title:ui('文字图层','Text layers')},
    {id:'shapes',glyph:'shape',name:ui('图形','Shapes'),title:ui('基础图形','Shapes')},
    {id:'effects',glyph:'spark',name:ui('效果','Effects'),title:ui('效果库','Effects')},
    {id:'audio',glyph:'music',name:ui('音频','Audio'),title:ui('项目音频','Audio')},
    {id:'favorites',glyph:'star',name:ui('收藏','Saved'),title:ui('项目收藏','Favorites')}
  ];
  const commands=ui('搜索命令','Search commands');
  const keys=[
    [commands,'⌘K'],[ui('搜索素材库','Search library'),'/'],
    [ui('播放 / 暂停','Play / pause'),ui('空格','Space')],
    [ui('跳到开头 / 末尾','Go to start / end'),'Home|End'],[ui('循环播放','Loop playback'),'L'],
    [ui('逐帧定位','Step one frame'),'←|→'],[ui('多选图层','Select multiple'),ui('Shift + 点选','Shift + click')],
    [ui('智能吸附 / 临时忽略','Snap / bypass'),'N|Alt'],
    [ui('沿单轴拖动','Constrain drag'),'Shift'],
    [ui('微移 1 / 10 像素','Nudge 1 / 10 px'),ui('Alt + 方向键','Alt + arrows')+'|Shift'],
    [ui('添加或删除关键帧','Toggle keyframe'),'K'],[ui('上一 / 下一关键帧','Previous / next key'),'[|]'],
    [ui('缩放画布','Zoom canvas'),ui('捏合或 Ctrl / ⌘ + 滚轮','Pinch or Ctrl / ⌘ + wheel')],
    [ui('缩放时间轴','Zoom timeline'),ui('⌘ + 滚轮','⌘ + wheel')],
    [ui('曲线编辑器','Curve editor'),'Alt+K'],[ui('关键帧连选 / 加选','Range / toggle keys'),'Shift|⌘'],
    [ui('全选本层关键帧','Select all keys'),'⌘A'],
    [ui('选择 / 抓手','Select / pan'),'V|H'],[ui('专注画布','Focus canvas'),'F'],[ui('适应窗口','Fit to view'),'0'],
    [ui('创建副本','Duplicate'),'⌘D'],[ui('编组','Group'),'⌘G'],
    [ui('撤销 / 重做','Undo / redo'),'⌘Z|⇧⌘Z'],[ui('保存','Save'),'⌘S']
  ];
  const rows=keys.map(([name,key])=>`<dt>${name}</dt><dd>${key.split('|').map(k=>'<kbd>'+shortcutText(k)+'</kbd>').join('')}</dd>`).join('');
  workspace.insertAdjacentHTML('beforebegin',`
    <header id="tools">
      ${tool('moreWorkspace','more',ui('工程与设置','Project and settings'))}
      <div id="workspaceMenu" popover></div>
      <strong class="brand"><img src="/icon.svg" width="36" height="36" alt="">VidBricks</strong>
      <i></i>
      <label class="select">${icon('layers',17)}<select id="scenes" aria-label="${title}"></select>${icon('down',13)}</label>
      <i></i>
      ${tool('undo','undo',ui('撤销','Undo'),'⌘Z')}${tool('redo','redo',ui('重做','Redo'),'⇧⌘Z')}
      <i></i>
      <div class="cluster toolswitch" role="group" aria-label="${ui('画布工具','Canvas tools')}">
        ${tool('select','select',ui('选择','Select'),'V')}${tool('hand','hand',ui('抓手','Pan'),'H')}${tool('markNote','note',ui('画面与时间批注','Frame and timeline notes'),'M')}
      </div>
      <div class="fill"></div>
      <button id="assistant" data-command="Agent" title="${ui('连接你的 Agent','Connect your agent')}">${icon('spark',17)}Agent</button>
      <button id="production" data-command="${ui('批量制作','Versions and production')}" title="${ui('批量制作','Versions and production')}">${icon('layers',16)}<span></span></button>
      <button id="launcher" aria-label="${commands}" title="${commands}  ${shortcutText('⌘K')}">${icon('search')}<span>${commands}</span><kbd>${shortcutText('⌘K')}</kbd></button>
      ${tool('help','keys',shortcut)}
      <label class="select lang">${icon('globe')}<select id="locale" aria-label="${ui('界面语言','Language')}"><option value="zh">简体中文</option><option value="en">English</option></select>${icon('down',13)}</label>
      <i></i>
      <span id="sync" role="status">${icon('cloud',18)}<span id="status"></span></span>
      <button id="versionHistory" data-command="${ui('版本历史','Version history')}" title="${ui('版本历史','Version history')}" aria-label="${ui('版本历史','Version history')}">${icon('clock',17)}<span>${ui('版本历史','Version history')}</span></button>
      ${tool('discard','reset',ui('放弃草稿','Discard draft'))}
      <button id="save" data-command="${ui('保存','Save')}" data-key="${shortcutText('⌘S')}" title="${ui('保存','Save')}  ${shortcutText('⌘S')}">${icon('save')}${ui('保存','Save')}</button>
      <button id="export" data-command="${ui('导出','Export')}" aria-label="${ui('导出','Export')}" title="${ui('导出','Export')}">${icon('export')}<span>${ui('导出','Export')}</span></button>
    </header>
    <dialog id="commands" aria-label="${commands}">
      <header>${icon('search',19)}<input id="query" role="combobox" aria-expanded="true" aria-controls="results" aria-autocomplete="list" autocomplete="off" autofocus aria-label="${commands}" placeholder="${commands}">
        <form method="dialog"><button aria-label="${ui('关闭','Close')}">${icon('close')}</button></form></header>
      <div id="results" role="listbox" aria-label="${commands}"></div>
      <p id="noCommands" hidden>${ui('没有匹配的可用命令','No matching commands available')}</p>
    </dialog>
    <dialog id="shortcuts"><header>${icon('keys',20)}${shortcut}<form method="dialog"><button aria-label="${ui('关闭','Close')}">${icon('close')}</button></form></header><dl>${rows}</dl></dialog>
    <dialog id="preview"><header>${icon('image',18)}<span id="filename"></span><form method="dialog"><button aria-label="${ui('关闭','Close')}">${icon('close')}</button></form></header>
      <div id="media"></div><button id="addAsset">${ui('添加到播放头','Add at playhead')}</button><div id="replace">${ui('替换图层','Replace in')}<select id="targets"></select><button id="apply">${ui('应用素材','Apply asset')}</button></div>
    </dialog>`);
  workspace.innerHTML=`
    <div id="bench">
      <nav id="rail" aria-label="${media}">
        <div id="filters">
          ${categories.map(({id,glyph,name,title})=>
            `<button data-filter="${id}" aria-controls="library" title="${title}" data-command="${title}">${icon(glyph,20)}${name}</button>`).join('')}
        </div>
        ${tool('unfold','right',ui('展开资源库','Show library'))}
        ${tool('customRail','more',ui('自定义导航与布局','Customize navigation and layout'))}
      </nav>
      <aside id="library" class="resourcePanel">
        <header><strong id="libraryTitle"></strong><div id="importSlot"></div>
          ${tool('detachParts','out',ui('单独打开组件库','Open components separately'))}
          <label class="dock">${icon('dock') }<select id="libraryDock"></select></label>
          ${tool('fold','left',ui('收起资源库','Hide library'))}</header>
        <label id="search">${icon('search')}<input type="search" id="find" placeholder="${ui('搜索名称、路径、标签','Search names, paths or tags')}" aria-label="${ui('搜索资源','Search resources')}"><kbd>/</kbd></label>
        <div id="mediaTypes"></div>
        <div id="libraryOrder"></div>
        <div id="insertTools"></div><div id="importStatus" role="status" hidden></div>
        <div id="resources">
          <section id="images"><div id="assets"></div></section>
          <section id="parts"><div id="components"></div></section>
          <section id="typeLayers"><div id="texts"></div></section>
          <div id="effectPresets"></div>
          <p id="missing" hidden>${ui('没有匹配的资源','No matches')}</p>
        </div>
        <div id="libraryInfo" class="resourceInfo" hidden></div>
        <div id="libraryFoot"><small></small>${tool('displayMode','list',ui('列表视图','List view'))}</div>
        <div id="libraryDivider" class="divider"></div>
      </aside>
      <aside id="componentPanel" class="resourcePanel" hidden>
        <header><strong>${ui('组件库','Components')}</strong>
          ${tool('joinParts','back',ui('合并到资源库','Attach to library'))}
          <label class="dock">${icon('dock')}<select id="partsDock"></select></label>
          ${tool('closeParts','close',ui('收起组件库','Hide components'))}</header>
        <input type="search" id="partFind" aria-label="${ui('搜索组件','Search components')}" placeholder="${ui('搜索组件或实例','Search components or instances')}">
        <div id="partScroll"><p id="partsEmpty" hidden>${ui('没有匹配的组件','No matching components')}</p></div>
        <div id="partsInfo" class="resourceInfo" hidden></div>
        <div id="partsDivider" class="divider"></div>
      </aside>
      <section id="studio">
        <div id="viewport"><div id="bounds"><div id="surface"><div id="art"></div><div id="hits"></div></div><div id="guides" hidden></div></div></div>
        <div id="transport">
          <div id="timecode"></div>
          <div class="cluster controls">
            ${tool('start','start',ui('回到开头','Go to start'))}${tool('previous','prev',ui('上一帧','Previous frame'))}
            ${tool('play','play',ui('播放','Play'))}${tool('next','next',ui('下一帧','Next frame'))}${tool('end','end',ui('最后一帧','Last frame'))}
            ${tool('loop','loop',ui('循环播放','Loop playback'),'L')}
          </div>
          <div class="cluster zoom">
            ${tool('viewOptions','guides',ui('画布辅助','View options'))}
            <div popover id="viewMenu"></div>
            <label class="select"><select id="zoom" aria-label="${ui('画布缩放','Canvas zoom')}">
              <option value="fit">${ui('适应','Fit')}</option>
              ${[25,50,75,100,125,150,200,300,400].map(n=>`<option value="${n}">${n}%</option>`).join('')}
            </select>${icon('down',13)}</label>
            ${tool('focus','view',ui('专注画布','Focus canvas'),'F')}
            ${tool('expand','dock',label)}
          </div>
        </div>
      </section>
    </div>
    <section id="timeline" aria-label="${ruler}"></section>
    <div id="notice" role="alert" hidden></div>`;
  const menu=get('workspaceMenu');
  get('moreWorkspace').popoverTargetElement=menu;
  for(const [id,name] of [['help',shortcut],['discard',ui('放弃草稿','Discard draft')]]){
    const command=get(id);
    command.append(name);
    command.addEventListener('click',()=>{if(menu.matches(':popover-open'))menu.hidePopover();});
    menu.append(command);
  }
  menu.append(get('locale').closest('label'));
  const labelDivider=document.createElement('div');
  labelDivider.id='labelDivider';labelDivider.className='divider';get('timeline').append(labelDivider);
  const resizeLabels=splitter(labelDivider,{
    key:'timelineLabels',label:ui('调整图层列宽度','Resize layer column'),vertical:true,
    bounds:()=>[210,Math.max(288,innerWidth*.2),Math.max(210,Math.min(500,workspace.clientWidth-398))],
    apply:size=>workspace.style.setProperty('--rail',size+'px')
  });
  new ResizeObserver(resizeLabels).observe(workspace);
  for(const item of job.manifest.compositions)get('scenes').add(new Option(item.id,item.id));
  get('scenes').value=scene.id;
  get('locale').value=language;
  if(job.identity){
    const {source,version,testTag,build,modules,sequence}=job.identity;
    const info=document.createElement('p');
    info.id='buildIdentity';info.style.cssText='padding:0 22px 14px;user-select:text;overflow-wrap:anywhere';
    info.textContent='VidBricks '+version+(testTag?'-'+testTag:'')+' · '+source+' · '+build+' · '+ui('编辑器','Editor')+' p'+document.documentElement.dataset.hotfix+
      ' · '+ui('运行时','Runtime')+' p'+sequence+' · '+modules.join('/');
    get('shortcuts').append(info);
  }
  get('help').onclick=()=>get('shortcuts').showModal();
  get('play').dataset.key=ui('空格','Space');
  get('start').dataset.key='Home';get('end').dataset.key='End';
  get('previous').dataset.key='←';
  get('next').dataset.key='→';
  get('viewOptions').popoverTargetElement=get('viewMenu');
  const panel=document.createElement('aside');
  panel.id='panel';
  document.body.append(panel);
  const shadow=panel.attachShadow({mode:'open'});
  shadow.innerHTML=`<link rel="stylesheet" href="/editor.css?p=${document.documentElement.dataset.hotfix}">
    <section id="properties">
      <header id="head"><strong id="grip">${icon('inspector',18)}${label}</strong>
        <div id="sections" role="group" aria-label="${label}" hidden>
          <button data-pane="design">${icon('inspector')}${label}</button>
          <button data-pane="motion">${icon('motion')}${ui('动效','Motion')}</button>
          <button data-pane="curve" id="curveTab" title="${ui('曲线编辑器','Curve editor')}  Alt+K">${icon('curve')}${ui('曲线','Curve')}</button>
        </div>
        <label class="dock">${icon('dock',17)}<select id="dock"></select></label>
        ${tool('collapse','right',ui('收起','Collapse'))}
      </header>
      <div id="entity"><span id="symbol"></span><strong id="identity"></strong></div><div id="inspector"></div><button id="curveDock" hidden>${icon('curve')}${ui('时间轴大图','Wide graph')}</button><section id="curvePanel" hidden></section>
    </section>`;
  const part=id=>shadow.getElementById(id);
  const shell=part('properties');
  let aiSpace={left:0,right:0};
  const layout=setupPanelLayout({insets:()=>aiSpace,host:panel,shell,head:part('head'),headings:part('grip'),
    picker:part('dock'),toggle:get('expand'),workspace,topInset:48,preferredWidth:320});
  let collapsed=false,restore;
  const cramped=()=>innerWidth-aiSpace.left-aiSpace.right<1080;
  function compact(){
    shell.hidden=!!restore||cramped()||collapsed;
    layout();
  }
  let wasCramped=cramped();
  function reserveAssistant(space){
    const changed=space.left!==aiSpace.left||space.right!==aiSpace.right;
    aiSpace=space;
    const small=cramped();
    if(wasCramped!==small)compact();
    else if(changed)layout();
    wasCramped=small;
  }
  get('expand').onclick=()=>{collapsed=false;shell.hidden=false;layout();};
  part('collapse').onclick=()=>{collapsed=!cramped();shell.hidden=true;layout();};
  const viewport=get('viewport'), surface=get('surface');
  let pan,dx=0,dy=0;
  function translate(){
    get('bounds').style.translate=dx+'px '+dy+'px';
  }
  const zoom=get('zoom');
  let customZoom;
  function setZoom(value){
    const percent=Number(value);
    if(!Number.isFinite(percent)||percent<1||percent>400){zoom.value='fit';return;}
    customZoom?.remove();
    zoom.value=String(percent);
    if(!zoom.value){
      customZoom=new Option(percent+'%',String(percent));
      zoom.add(customZoom,[...zoom.options].find(o=>Number(o.value)>percent)??null);
      zoom.value=customZoom.value;
    }
  }
  function resize(width,height,scale){
    Object.assign(get('bounds').style,{width:width*scale+'px',height:height*scale+'px'});
    Object.assign(surface.style,{width:width+'px',height:height+'px',transform:'scale('+scale+')'});
    surface.style.setProperty('--px',1/scale+'px');
  }
  function fit(){
    const {width,height}=displayScene();
    const best=Math.max(.01,Math.min((viewport.clientWidth-56)/width,(viewport.clientHeight-56)/height));
    zoom.options[0].textContent=ui('适应','Fit')+' '+Math.round(best*100)+'%';
    dx=dy=0;translate();
    resize(width,height,zoom.value==='fit'?best:Number(zoom.value)/100);
  }
  function move(x,y){
    const maxX=Math.max(0,(viewport.clientWidth+get('bounds').offsetWidth)/2-45);
    const maxY=Math.max(0,(viewport.clientHeight+get('bounds').offsetHeight)/2-45);
    dx=Math.min(maxX,Math.max(-maxX,x));dy=Math.min(maxY,Math.max(-maxY,y));translate();
  }
  // Chromium sends trackpad pinches as Ctrl+wheel. Cancel page magnification
  // only over the canvas and keep the point beneath the pointer stationary.
  viewport.addEventListener('wheel',e=>{
    if(!e.ctrlKey&&!e.metaKey)return;
    e.preventDefault();
    if(!e.deltaY||pan||e.buttons)return;
    const rect=surface.getBoundingClientRect();
    if(!rect.width)return;
    const {width,height}=displayScene();
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1);
    const scale=rect.width/width;
    const factor=Math.exp(-Math.max(-70,Math.min(70,delta))/100);
    const percent=Math.max(1,Math.min(400,Math.round(scale*factor*1000)/10));
    setZoom(percent);
    resize(width,height,percent/100);
    const next=surface.getBoundingClientRect(),ratio=next.width/rect.width;
    move(dx+e.clientX-next.left-(e.clientX-rect.left)*ratio,
      dy+e.clientY-next.top-(e.clientY-rect.top)*ratio);
  },{passive:false});
  new ResizeObserver(fit).observe(viewport);
  zoom.onchange=fit;
  zoom.title=ui('捏合或 Ctrl / ⌘ + 滚轮缩放画布，按 0 适应窗口','Pinch or Ctrl / ⌘ + wheel to zoom, 0 to fit');
  function hand(on){
    viewport.classList.toggle('pan',on);
    get('hand').setAttribute('aria-pressed',on);
    get('select').setAttribute('aria-pressed',!on);
  }
  hand(false);
  get('hand').title=ui('抓手 · 拖动画布，双击居中','Pan · Drag to move, double-click to center')+'  H';
  get('hand').onclick=()=>hand(true);
  get('select').onclick=()=>hand(false);
  viewport.onpointerdown=e=>{
    if(!viewport.classList.contains('pan')||e.button!==0)return;
    pan={x:e.clientX-dx,y:e.clientY-dy};
    viewport.setPointerCapture(e.pointerId);
  };
  viewport.onpointermove=e=>{
    if(!pan)return;
    move(e.clientX-pan.x,e.clientY-pan.y);
  };
  viewport.onlostpointercapture=()=>{pan=null;};
  viewport.ondblclick=e=>{if(viewport.classList.contains('pan')||e.target===viewport)fit();};
  const bench=get('bench');
  get('fold').onclick=()=>{bench.dataset.library='closed';};
  get('unfold').onclick=()=>{bench.dataset.library='open';};
  compact();
  get('focus').onclick=()=>{
    if(!restore){
      restore={hidden:shell.hidden,library:bench.dataset.library,narrow:cramped()};
      shell.hidden=true;bench.dataset.library='closed';
    }else{
      shell.hidden=restore.narrow===cramped()?restore.hidden:cramped()||collapsed;
      if(restore.library)bench.dataset.library=restore.library;
      else delete bench.dataset.library;
      restore=null;
    }
    workspace.classList.toggle('focus',!!restore);
    const name=restore?ui('退出专注','Exit focus'):ui('专注画布','Focus canvas');
    get('focus').dataset.command=name;
    get('focus').title=name+'  F';
    get('focus').setAttribute('aria-label',name);
    get('focus').setAttribute('aria-pressed',!!restore);
    layout();
  };
  const inspector=part('inspector');
  function placeCurve(){
    const rect=get('timeline').getBoundingClientRect();
    const root=part('curvePanel');
    root.style.setProperty('--timeline-x',rect.left+'px');
    root.style.setProperty('--timeline-width',rect.width+'px');
    root.style.setProperty('--timeline-height',Math.max(190,rect.height-6)+'px');
  }
  function setWide(on){
    const root=part('curvePanel');
    root.classList.toggle('wideCurve',on);
    if(on)placeCurve();
    part('curveDock').setAttribute('aria-pressed',String(on));
  }
  new ResizeObserver(placeCurve).observe(get('timeline'));
  part('curveDock').onclick=()=>setWide(!part('curvePanel').classList.contains('wideCurve'));
  function showPane(pane){
    if(pane!=='curve')setWide(false);
    part('curveDock').hidden=pane!=='curve';
    inspector.dataset.pane=pane;
    inspector.hidden=pane==='curve';
    part('curvePanel').hidden=!inspector.hidden;
    inspector.scrollTop=0;
    for(const button of part('sections').children)
      button.setAttribute('aria-pressed',button.dataset.pane===pane);
  }
  for(const button of part('sections').children)button.onclick=()=>showPane(button.dataset.pane);
  showPane('design');
  function identify(row) {
    const editable=!!row&&!row.disabled;
    part('sections').hidden=!editable;
    part('grip').classList.toggle('compact',!!editable);
    if(!editable)showPane('design');
    const id=row?.id??'';
    if(part('identity').dataset.id!==id)part('inspector').scrollTop=0;
    part('identity').dataset.id=id;
    part('identity').textContent=row?.name??scene.id;
    part('symbol').innerHTML=icon(row?kind(row):'layers',18);
    part('symbol').dataset.kind=row?kind(row):'scene';
  }
  const options=[
    [ui('背景点阵','Dot grid'),viewport,'dots'],
    [ui('安全区域','Safe areas'),get('guides')],
    [ui('中心参考线','Center guides'),viewport,'center'],
    [ui('智能吸附','Snapping'),viewport,'snapping']
  ];
  function switches(container){
    options.forEach(([name,element,flag],i)=>{
      const line=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.role='switch';input.dataset.guide=i;
      input.checked=flag?element.classList.contains(flag):!element.hidden;
      input.onchange=()=>{
        if(flag)element.classList.toggle(flag,input.checked);
        else element.hidden=!input.checked;
        for(const root of [get('viewMenu'),shadow]){
          const other=root.querySelector(`input[data-guide="${i}"]`);
          if(other)other.checked=input.checked;
        }
      };
      line.append(name,input);container.append(line);
    });
  }
  viewport.classList.add('dots','snapping');
  switches(get('viewMenu'));
  const quality=document.createElement('label'),selector=document.createElement('select');
  selector.id='previewQuality';
  selector.add(new Option(ui('自动','Auto'),'auto'));
  selector.add(new Option(ui('原始','Full'),'1'));
  for(const n of [75,50,25])selector.add(new Option(n+'%',String(n/100)));
  quality.append(ui('预览画质','Preview quality'),selector);
  quality.title=ui('仅影响播放和拖动时支持缩放的画面，暂停与导出使用原始画质。',
    'Scalable content during playback and dragging only. Paused frames and exports use full quality.');
  get('viewMenu').append(quality);
  function empty(info,values,seek,resizeCanvas) {
    const duration=scene.duration??scene.timing.duration;
    const settings=document.createElement('section');
    const items=[
      [ui('画布尺寸','Resolution'),scene.width+' × '+scene.height+' px','frame'],
      [ui('帧率','Frame rate'),scene.fps+' fps','play'],
      [ui('时长','Duration'),(duration/scene.fps).toFixed(2)+' s','clock'],
      [ui('总帧数','Frames'),duration,'layers']
    ];
    settings.innerHTML=`<h3>${ui('合成信息','Composition')}</h3>
      <dl>${items.map(([name,value,glyph])=>`<dt>${icon(glyph,15)}${name}</dt><dd>${value}</dd>`).join('')}</dl>
      <h3>${ui('画布辅助','View options')}</h3>`;
    const value=settings.querySelector('dd');
    const resize=document.createElement('button');
    resize.id='resizeCanvas';
    resize.title=ui('修改画布尺寸','Resize canvas');
    resize.setAttribute('aria-label',resize.title+' · '+value.textContent);
    resize.textContent=value.textContent;
    resize.insertAdjacentHTML('beforeend',icon('right',13));
    resize.onclick=resizeCanvas;
    value.replaceChildren(resize);
    switches(settings);
    const events=scene.timing?.events??[];
    if(events.length){
      const heading=document.createElement('h3');
      heading.textContent=ui('时间事件','Timing events');
      settings.append(heading);
      const markers=events.map(event=>({name:event.name,at:eventFrame(values,event,event.legacyKey?values.landings?.[event.legacyKey]:0)}));
      for(const {name,at} of markers.sort((a,b)=>a.at-b.at)){
        const jump=document.createElement('button');
        jump.className='marker';
        jump.innerHTML=icon('keyframe',14)+'<span></span><small></small>';
        jump.querySelector('span').textContent=name;
        jump.querySelector('small').textContent=at+ui(' 帧',' f');
        jump.title=ui('跳转到事件','Go to event')+' · '+name;
        jump.onclick=()=>seek(at);
        settings.append(jump);
      }
    }
    const tips=document.createElement('p');
    tips.textContent=ui('选择画布或时间轴中的图层，编辑内容、变换和动画。','Select a layer on the canvas or timeline to edit content, transforms and motion.');
    const start=document.createElement('button');
    start.id='describeIdea';
    start.textContent=ui('向 AI 描述想法','Describe an idea to AI');
    start.onclick=()=>{
      const assistant=get('assistant');
      if(assistant.getAttribute('aria-expanded')!=='true')assistant.click();
      get('aiPrompt')?.focus();
    };
    const hint=document.createElement('p');
    hint.textContent=ui('按住 Shift 拖动时间标尺，可让 AI 只修改选定时段。','Shift-drag on the ruler to limit AI edits to a time range.');
    info.append(settings,tips,start,hint);
  }
  // A redraw on a new frame must preserve the user's expanded inspector groups.
  const closed=new Set();
  function section(parent,name,pane='design'){
    const group=document.createElement('details'),summary=document.createElement('summary');
    group.dataset.pane=pane;
    group.open=!closed.has(name);
    summary.innerHTML=icon('right',13);
    summary.append(name);
    group.ontoggle=()=>{if(group.isConnected)group.open?closed.delete(name):closed.add(name);};
    group.append(summary);parent.append(group);
    return group;
  }
  function revealText(){
    if(matchMedia('(max-width:740px)').matches)get('fold').click();
    if(shell.hidden)get('expand').click();
    showPane('design');
    const text=inspector.querySelector('[data-field=text]');
    if(!text)return;
    text.closest('details').open=true;
    text.focus();
    text.select();
  }
  function openCurves(wide=false){
    if(part('sections').hidden||workspace.classList.contains('focus'))return;
    if(shell.hidden)get('expand').click();
    showPane('curve');
    if(wide===true)setWide(true);
  }
  return {reserveAssistant,get,part,identify,empty,fit,setZoom,shadow,surface,section,revealText,openCurves};
}
const names={text:'Text',color:'Color',asset:'Asset',tint:'Fill',trimBefore:'Source offset (frames)',loop:'Loop',volume:'Original audio (%)'};
// The draft and manifest are immutable. Never reuse a result across edits
// or attach it to a selection that was replaced while rendering.
const probes=new WeakMap();
function verifyFields(ctx,row,section){
  const {draft,version,revision}=ctx.read(),manifest=ctx.job.manifest;
  const key=JSON.stringify([version,revision,ctx.scene.id,row.id]);
  const custom=manifest.components?.some(c=>c.name===row.component);
  const status=document.createElement('small'),test=document.createElement('button');
  section.append(status,test);
  let cache=probes.get(draft);
  if(!cache||cache.manifest!==manifest)probes.set(draft,cache={manifest,tasks:new Map()});
  function show(results){
    if(!section.isConnected||ctx.read().draft!==draft||ctx.job.manifest!==manifest)return;
    let passed=0;
    for(const {key,status:state,frame} of results){
      const control=[...section.querySelectorAll('[data-field]')].find(n=>n.dataset.field===key);
      if(!control)continue;
      const label=control.closest('label');
      label.querySelector('.probeNote')?.remove();
      const note=document.createElement('small');
      note.className='probeNote';
      const ok=state==='verified';
      if(ok)passed++;
      note.textContent=ok?ui('已验证 · 帧 '+frame,'Verified · frame '+frame):
        state==='isolated'?ui('仅独显时可见，请核对遮挡','Visible in solo only. Check occlusion.'):
        state==='ignored'?ui('仅独显响应，合成时参数无效','Changes in solo are ignored in the composition'):
        state==='mismatch'?ui('预览和导出响应不一致','Preview and export disagree'):
        state==='error'?ui('试改渲染失败，未验证','Test render failed. Unverified.'):
        state==='unstable'?ui('相同帧输出不稳定','Unstable output'):
        state==='untested'?ui('没有可替换选项','No alternate option'):
        ui('抽检未见变化，请在生效帧重试','No change detected. Retry on an active frame.');
      control.dataset.audit=state;
      for(const input of label.querySelectorAll('input,textarea,select'))input.disabled=!ok&&state!=='isolated';
      label.append(note);
    }
    status.textContent=ui('实际输出已验证 ','Verified output ')+passed+' / '+results.length;
  }
  async function run(retry){
    if(!section.isConnected||ctx.read().draft!==draft||ctx.job.manifest!==manifest)return;
    if(test.disabled)return;
    status.textContent=ui('正在验证实际输出…','Verifying output…');
    test.disabled=true;
    if(retry){
      for(const note of section.querySelectorAll('.probeNote'))note.remove();
      for(const field of section.querySelectorAll('[data-audit]'))delete field.dataset.audit;
    }
    try{
      if(retry||!cache.tasks.has(key))cache.tasks.set(key,ctx.request('/control-audit',{
        version,revision,manifest,values:draft,id:ctx.scene.id,frame:ctx.read().frame,target:row.id}));
      const pending=cache.tasks.get(key);
      const results=await pending;
      if(cache.tasks.get(key)===pending)show(results);
    }catch(e){cache.tasks.delete(key);status.textContent=ui('未验证 · ','Unverified · ')+e.message;}
    finally{test.disabled=false;}
  }
  test.textContent=ui('验证当前帧及抽样帧','Test current and sampled frames');
  test.onclick=()=>run(true);
  status.textContent=ui('尚未验证实际输出','Output not yet verified');
  if(custom||row.audio||row.component==='Video'||row.typography||cache.tasks.has(key))
    setTimeout(()=>run(false),custom?180:500);
}
export function editFields(ctx,row,info,apply,safe) {
  const {registry,job,scene,read,bound,section:group}=ctx;
  const {draft}=read();
  const {controls}=bound.describe(row.id,read().frame);
  const event=scene.timing?.events?.find(item=>item.id===row.eventId);
  if (!controls.length && !event) return;
  const section=document.createElement('section');
  section.className='fields';
  group(info,ui('内容','Content')).append(section);
  function change(op,value,id=row.id) {
    safe(()=>apply(editProject(registry,job.manifest,draft,scene.id,read().frame,[{op,id,value}]).values));
  }
  for (const field of controls) {
    const {key,control,slot,options,range,value}=field;
    const label=document.createElement('label');
    label.textContent=ui(field.label,names[key]??key);
    const editor=document.createElement(options?'select':slot==='content'&&key==='text'?'textarea':'input');
    editor.setAttribute('aria-label',label.textContent);
    editor.dataset.field=key;
    if (options) {
      for (const item of options) {
        const name=row.content?.asset?.options.find(a=>a.path===item)?.name;
        editor.add(new Option(name??item,item));
      }
    } else if (editor.tagName==='INPUT') editor.type=control;
    if (range) [editor.min,editor.max]=range;
    if(options?.length===1||range&&range[0]===range[1])editor.disabled=true;
    if(control==='number'&&!field.sourceOffset)editor.step='any';
    if (control==='checkbox') {editor.checked=value;editor.setAttribute('role','switch');}
    else editor.value=value;
    const set=v=>slot==='props'?change('layer',{props:{[key]:v}}):change(key,v);
    if(editor.tagName==='TEXTAREA'){
      editor.oninput=()=>ctx.textInput(editor.value===value?undefined:editor);
      editor.onkeydown=e=>{
        if(e.key==='Escape'&&!e.isComposing){
          editor.value=value;ctx.textInput();e.preventDefault();editor.blur();
        }
      };
    }
    editor.onchange=async()=>{
      if(editor.tagName==='TEXTAREA'){
        ctx.textInput();
        if(editor.value===value)return;
      }
      const next=options?options[editor.selectedIndex]:control==='number'?editor.valueAsNumber:
        control==='checkbox'?editor.checked:editor.value;
      if(control==='number'&&(!Number.isFinite(next)||editor.validity.rangeOverflow||editor.validity.rangeUnderflow||
        (field.sourceOffset&&!Number.isInteger(next)))){
        editor.value=value;
        const span=range?ui(editor.min+' 到 '+editor.max,editor.min+'–'+editor.max):'';
        const name=editor.getAttribute('aria-label');
        if(!range)return ctx.error(Error(ui('请输入有效数字。已保留原值。','Enter a number. The previous value was kept.')));
        return ctx.error(Error(field.sourceOffset?
          ui(`起播位置请输入 ${span} 之间的整数帧数，确保片段能完整播放。已保留原值。`,`Enter a whole source frame in the range ${span}. The previous value was kept.`):
          ui(`${name} 请输入 ${span} 之间的数值。已保留原值。`,`Enter a value in the range ${span} for ${name}. The previous value was kept.`)));
      }
      const file=slot==='content'&&key==='asset'&&row.content.asset.options.find(o=>o.path===next);
      if(file?.kind!=='video'||row.content.asset.kind!=='image'||row.component==='Artwork')return set(next);
      const {generation,frame}=read();
      editor.value=value;editor.disabled=true;
      try{
        const values=editProject(registry,job.manifest,draft,scene.id,frame,[{op:key,id:row.id,value:next}]).values;
        await checkMedia(ctx,{manifest:job.manifest,values},[row.id],file);
        if(generation!==read().generation||ctx.occupied()||!editor.isConnected)throw Error(ui('工程已变更，请重新替换','Project changed. Try again.'));
        safe(()=>apply(values));
      }catch(err){safe(()=>{throw err;});}
      finally{editor.disabled=false;}
    };
    const reset=document.createElement('button');
    reset.textContent=ui('重置','Reset');
    reset.onclick=()=>set(null);
    reset.title=reset.textContent;decorate(reset,'reset');
    label.append(editor);
    if(control==='color'){
      const hex=document.createElement('input');
      hex.type='text';hex.value=value.toUpperCase();hex.maxLength=7;
      hex.setAttribute('aria-label',ui('颜色代码','Hex color'));
      hex.onchange=()=>set(hex.value.trim());
      editor.oninput=()=>{hex.value=editor.value.toUpperCase();};
      label.append(hex);
    }
    label.append(reset);
    section.append(label);
    if (slot==='content'&&key==='text') {
      const open=document.createElement('button');
      open.className='typeOpen';open.id='openType';
      open.textContent=ui('文字排版与局部样式','Typography and range styles');
      open.onclick=()=>textEditor({row,scene,read,apply,initial:[editor.selectionStart,editor.selectionEnd]});
      section.append(open);
      const warning=document.createElement('small');
      warning.className='typeAlert';warning.hidden=true;section.append(warning);
      requestAnimationFrame(()=>{
        const node=document.querySelector('#art [data-layer="'+row.id+'"] > :first-child');
        const issues=[];
        if(reflow(row.typography,value).review)issues.push(ui('请复核局部样式','Review range styles'));
        if(node&&overflows(node))issues.push(ui('文字超出图层','Text overflow'));
        warning.textContent=issues.join(' · ');warning.hidden=!issues.length;
      });
    }
    if (slot==='props') {
      if(!row.family)continue;
      const members=bound.shared(row.family);
      const share=document.createElement('button');
      share.textContent=ui('应用到组件','Apply to family')+' · '+members.length;
      share.disabled=members.some(m=>m.locked);
      share.onclick=()=>{
        const lines=members.map(m=>bound.graph.nodes.get(m.id).name+(m.overrides.includes(key)?ui('（保留覆盖）',' (overridden)'):''));
        if (confirm(row.family+' · '+value+'\n'+lines.join('\n'))) change('component',{[key]:value},row.family);
      };
      const inherit=document.createElement('button');
      inherit.textContent=ui('重置组件','Reset family');
      inherit.onclick=()=>change('component',{[key]:null},row.family);
      section.append(share,inherit);
    }
  }
  if(controls.length)verifyFields(ctx,row,section);
  if (event) {
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent=event.name;
    input.type='number';input.min=event.min;input.max=event.max;
    input.value=eventFrame(draft,event);
    input.onchange=()=>{
      if(!Number.isInteger(input.valueAsNumber)||!input.validity.valid){
        input.value=eventFrame(draft,event);
        return ctx.error(Error(ui(`请输入 ${event.min} 到 ${event.max} 之间的整数帧号。已保留原值。`,`Enter a whole frame number from ${event.min} to ${event.max}. The previous value was kept.`)));
      }
      change('frame',input.valueAsNumber,event.id);
    };
    label.append(input);section.append(label);
  }
}

// Delegate within each shadow tree so moving between adjacent icons works too.
export function installHints(...roots){
  const hint=document.createElement('div');
  hint.id='editorHint';hint.role='tooltip';hint.hidden=true;
  document.body.append(hint);
  let current,timer,lastShown=-Infinity;
  const watcher=new ResizeObserver(()=>{if(current&&!current.getClientRects().length)clear();});
  const titles=new Map();
  function clear(){
    clearTimeout(timer);
    watcher.disconnect();
    if(!hint.hidden)lastShown=performance.now();
    hint.hidden=true;
    if(hint.parentElement!==document.body)document.body.append(hint);
    for(const [node,title] of titles)if(!node.title)node.title=title;
    titles.clear();
    current=null;
  }
  function enter(e){
    if(e.buttons||e.pointerType!=='mouse')return;
    const b=e.target.closest?.('button,.dock select,[data-hint]');
    if(b===current)return;
    clear();
    if(!b||b.closest('#surface,[draggable=true],.toggle:disabled'))return;
    const icon=b.querySelector('svg');
    const glyph=/^[\p{S}…·⋯‹›]+$/u.test(b.textContent.trim());
    if(!icon&&!glyph&&!b.matches('.dock select,[data-hint]'))return;
    if(icon&&!b.matches('.icon,#launcher,#markNote')&&parseFloat(getComputedStyle(b).fontSize)>0&&b.innerText.trim()){
      if(b.title){current=b;titles.set(b,b.title);b.title='';}
      return;
    }
    current=b;
    timer=setTimeout(()=>{
      if(!b.matches(':hover')||!b.getClientRects().length)return clear();
      let label=b.dataset.hint||b.ariaLabel||b.title||b.dataset.command;
      if(b.id==='markNote')label=b.ariaPressed==='true'?ui('收起批注','Close notes'):ui('批注','Notes');
      if(b.id==='loop')label=b.ariaPressed==='true'?ui('关闭循环播放','Disable loop playback'):ui('开启循环播放','Enable loop playback');
      if(b.id==='collapse')label=ui('收起属性面板','Collapse properties');
      if(!label)return clear();
      for(const node of [b,b.closest('.dock')]){
        if(node?.title){titles.set(node,node.title);node.title='';}
      }
      hint.textContent=label.split(/\s{2,}/)[0];
      const host=b.closest('dialog,[popover]')??document.body;
      if(hint.parentElement!==host)host.append(hint);
      hint.hidden=false;
      const r=b.getBoundingClientRect(),w=hint.offsetWidth,h=hint.offsetHeight;
      hint.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left+(r.width-w)/2))+'px';
      hint.style.top=(r.bottom+h+16<=innerHeight?r.bottom+8:r.top-h-8)+'px';
      watcher.observe(b);
    },performance.now()-lastShown<400?100:400);
  }
  for(const root of [document,...roots]){
    root.addEventListener('pointerover',enter,true);
    root.addEventListener('pointerout',e=>{
      if(current&&current.contains(e.target)&&!current.contains(e.relatedTarget))clear();
    },true);
    root.addEventListener('scroll',()=>{if(current)clear();},true);
  }
  for(const event of ['pointerdown','pointercancel','keydown','dragstart','wheel','blur','resize'])
    window.addEventListener(event,()=>{if(current)clear();},{capture:true,passive:true});
}
