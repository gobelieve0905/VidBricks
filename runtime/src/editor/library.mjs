import {openOnline} from './online-library.mjs';
import {trackDialog,trackLabel} from './track-dialog.mjs';
import {analyzeSelection} from './asset-analysis.mjs';
import {mediaCards,sequences} from './media-inspect.mjs';
import {resourceHub} from './resource-hub.mjs';
import {createPart,partKey} from './custom-parts.mjs';
import {ui} from '../../../src/language.mjs';
import {editLayers} from '../../../src/layers.mjs';
import {effects} from '../../../src/animation.mjs';
import {icon,kind} from './icons.mjs';
import {button,el,input,dropdown,imeKey} from './forms.mjs';
import {indexLibrary} from './library-model.mjs';
import {libraryLayout} from './library-layout.mjs';
import {resourceActions} from './library-actions.mjs';
import {previews} from './library-preview.mjs';
import {dragResources} from './insert.mjs';

export function library(ctx){
  const {get,scene,read,select,commit,revealText,media,options}=ctx;
  const files=new Map((media??[]).map(f=>[f.path,f]));
  const catalog={selection:[]},actions=resourceActions(ctx,catalog);
  catalog.analyze=actions.guard(items=>analyzeSelection(ctx,items));
  const motion=mediaCards(ctx.pause,ctx.error),expanded=new Set();
  catalog.portableMenu=(x,y,item)=>actions.popup(x,y,[item]);
  catalog.hub=resourceHub(ctx,catalog);catalog.stop=motion.stop;
  const {prefs:p,save,layout}=libraryLayout(get,activate),preview=previews(scene,options);
  const bar=get('filters'),search=get('find'),parts=get('partFind'),panel=get('library');
  const online=button(ui('在线库','Online'),()=>openOnline(ctx,catalog));
  online.id='openOnline';online.title=ui('在线组件库','Online library');
  online.insertAdjacentHTML('afterbegin',icon('globe',20));
  bar.after(online);
  const cards=new Map(),picked=new Map(),anchors=new Map();
  const display=get('displayMode'),slider=input(p.columns,'range',2,4,1);
  const primary=get('libraryInfo'),secondary=get('partsInfo');
  const activeTab=()=>[...bar.children].find(b=>b.dataset.filter===p.tab&&!b.hidden);
  if(!activeTab())p.tab=[...bar.children].find(b=>!b.hidden).dataset.filter;
  let bound,showRecent=false;
  const switches=el('div','shelfTabs');
  const favorites=button(ui('收藏','Favorites'),()=>{showRecent=false;render();});
  const recent=button(ui('最近使用','Recent'),()=>{showRecent=true;render();});
  const hub=button(ui('组件与效果','Parts & FX'),()=>catalog.hub.open());
  recent.id='recentItems';hub.id='openHub';switches.append(favorites,recent,hub);
  get('libraryOrder').before(switches);
  const organize=button(ui('AI 整理','AI sort'),()=>catalog.analyze(picked.get(primary)??[]));
  organize.id='organize';organize.title=ui('选择素材后分析、命名和分类','Select media to analyze and categorize');
  get('importSlot').before(organize);
  get('partFind').before(button('导入 / 导出组件',()=>catalog.hub.open()));
  const sharedShortcut=button(ui('导入 / 导出','Exchange'),()=>catalog.hub.open());
  sharedShortcut.id='hubShortcut';display.before(sharedShortcut);
  slider.setAttribute('aria-label',ui('每行数量','Columns'));
  slider.oninput=()=>{p.columns=Number(slider.value);size();save();};
  display.before(slider);
  display.onclick=()=>{p.list=!p.list;size();save();};
  function size(){
    slider.value=p.columns;
    get('bench').style.setProperty('--columns',p.columns);
    for(const node of [get('assets'),get('components')])node.classList.toggle('list',!!p.list||node.id==='assets'&&p.tab==='audio');
    display.innerHTML=icon(p.list?'grid':'list');
    display.title=p.list?ui('网格视图','Grid view'):ui('列表视图','List view');
    display.setAttribute('aria-label',display.title);slider.hidden=!!p.list;
  }
  function activate(tab){
    if(tab==='components'&&p.separate&&!activeTab())p.separate=false;
    if(tab==='components'&&p.separate&&get('parts').parentElement===get('partScroll')){
      p.partsClosed=false;get('componentPanel').hidden=false;layout();parts.focus();save();return;
    }
    p.tab=tab;search.value='';picked.delete(primary);anchors.delete(primary);
    if(!panel.offsetWidth)get('unfold').click();
    render();save();get('resources').scrollTop=0;
  }
  const create=actions.guard((ids=catalog.selection)=>{
    if(!ids.length)throw Error(ui('先在画布或时间轴选择同级图层','Select sibling layers first'));
    const name=prompt(ui('创建组件 · 输入名称','Create component · Name'),bound.graph.nodes.get(ids[0]).name);
    if(!name?.trim())return;
    const result=createPart(scene,read().draft,ids,name);
    commit(result.values);select([result.id]);
    p.category='';parts.value=search.value='';
    if(!bar.querySelector('[data-filter=components]').hidden)activate('components');
    render();
    const key=partKey(read().bound.graph.nodes.get(result.id));
    const card=get('components').querySelector('[data-component="'+key+'"]');
    card?.click();card?.scrollIntoView({block:'nearest'});
  });
  const newPart=button(ui('＋ 创建','＋ Create'),()=>create());
  newPart.id='createPart';newPart.title=ui('将选中的同级图层创建为组件','Create component from selection');
  const popup=el('div','resourceMenu');popup.popover='auto';document.body.append(popup);
  popup.append(button(ui('询问 Agent','Ask agent'),()=>{
    popup.hidePopover();
    const assistant=get('assistant');
    if(assistant.getAttribute('aria-expanded')!=='true')assistant.click();
    get('aiPrompt')?.focus();
  }));
  popup.append(button(ui('创建组件','Create component'),()=>{popup.hidePopover();create();}));
  const tracks=button(trackLabel(),()=>{if(popup.matches(':popover-open'))popup.hidePopover();trackDialog(ctx,catalog.selection);});
  tracks.dataset.command=trackLabel();
  popup.append(tracks);
  const selectionAction=fn=>()=>{
    popup.hidePopover();
    const selection=[...catalog.selection];
    const rows=selection.map(id=>bound.graph.nodes.get(id));
    if(rows.length)fn([{name:rows[0].name,rows,selection}]);
  };
  const share=button(catalog.hub.shareLabel,selectionAction(catalog.hub.share));
  share.dataset.publicShare='';
  popup.append(share,button('导出选区为组件…',selectionAction(catalog.hub.write)),
    button(catalog.hub.mediaLabel,selectionAction(([item])=>catalog.hub.media(item))),button('提取与编辑效果…',()=>{popup.hidePopover();catalog.hub.open();}));
  const choices=el('section','layerChoices');
  popup.prepend(choices);
  popup.addEventListener('click',e=>{
    if(!choices.contains(e.target)&&e.target.closest('button')&&!catalog.selection.includes(popup.dataset.target))select([popup.dataset.target]);
  },true);
  popup.addEventListener('beforetoggle',()=>ctx.plane.highlight());
  get('surface').addEventListener('contextmenu',e=>{
    const id=e.target.closest('[data-hit]')?.dataset.hit;
    if(!id)return;
    e.preventDefault();
    ctx.pause();
    const ids=ctx.plane.candidates(e.clientX,e.clientY).map(el=>el.dataset.hit);
    if(!ids.includes(id))ids.unshift(id);
    const target=ids.find(key=>catalog.selection.includes(key))??id;
    choices.replaceChildren();
    const list=el('section','layerList');
    const search=input('');
    search.placeholder=ui('搜索此处图层','Search layers here');
    function renderList(){
      list.replaceChildren();
      for(const key of ids){
        const n=bound.graph.nodes.get(key);
        if(!n||!(n.name+' '+key).toLowerCase().includes(search.value.toLowerCase()))continue;
        const item=button('',()=>{popup.hidePopover();select([key]);});
        item.innerHTML=icon(kind(n),14);
        item.append(el('span','',n.name));
        if(n.disabled)item.insertAdjacentHTML('beforeend',icon('lock',13));
        if(catalog.selection.includes(key))item.append('✓');
        item.title=key;
        item.onpointerenter=item.onfocus=()=>ctx.plane.highlight(key);
        item.onpointerleave=item.onblur=()=>ctx.plane.highlight();
        list.append(item);
      }
    }
    if(ids.length){
      choices.append(el('small','',ui('选择图层','Select layer')+' · '+ids.length));
      if(ids.length>8){choices.append(search);search.oninput=renderList;}
      choices.append(list);renderList();
    }
    const [name,toggle]=ctx.plane.hitMode(target);
    choices.append(button(name+' · '+bound.graph.nodes.get(target).name,()=>{toggle();popup.hidePopover();}));
    popup.dataset.target=target;
    popup.showPopover();
    popup.style.margin='0';popup.style.left=Math.min(e.clientX,innerWidth-popup.offsetWidth)+'px';
    popup.style.top=Math.min(e.clientY,innerHeight-popup.offsetHeight)+'px';
  });
  for(const b of bar.children){
    b.onclick=()=>activate(b.dataset.filter);
    b.onkeydown=e=>{
      if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      const visible=[...bar.children].filter(n=>!n.hidden);
      const next=visible[(visible.indexOf(b)+(e.key==='ArrowDown'||e.key==='ArrowRight'?1:-1)+visible.length)%visible.length];
      next.click();next.focus();
    };
  }
  get('detachParts').onclick=()=>{
    p.separate=true;p.partsClosed=false;parts.value=search.value;picked.set(secondary,picked.get(primary)??[]);
    activate([...bar.children].find(b=>!b.hidden&&b.dataset.filter!=='components')?.dataset.filter??'assets');
  };
  get('joinParts').onclick=()=>{p.separate=false;activate('components');};
  get('closeParts').onclick=()=>{p.partsClosed=true;get('componentPanel').hidden=true;layout();save();};
  for(const field of [search,parts]){
    field.oninput=()=>{render();get(field===parts?'partScroll':'resources').scrollTop=0;};
    field.onkeydown=e=>{
      if(e.key!=='Escape'||imeKey(e))return;
      e.preventDefault();if(field.value){field.value='';field.oninput();}else field.blur();
    };
  }
  const types={all:ui('全部','All'),image:ui('图片','Images'),video:ui('视频','Video'),audio:ui('音频','Audio')};
  for(const [value,label] of Object.entries(types)){
    const b=button(label,()=>{p.types=value;save();render();});
    b.dataset.type=value;get('mediaTypes').append(b);
  }
  function order(){
    const folders=new Set();
    for(const name of [...(read().current.manifest.resources?.folders??[]),...[...catalog.assets.values()].map(f=>f.folder)]){
      const path=name.split('/');
      while(path.length&&name){folders.add(path.join('/'));path.pop();}
    }
    catalog.folders=[...folders].sort();
    if(!folders.has(p.folder)&&p.folder!=='')p.folder='*';
    const folder=dropdown([['*',ui('全部文件夹','All folders')],['',ui('未分类','Unfiled')],...catalog.folders],p.folder);
    folder.id='folderFilter';folder.setAttribute('aria-label',ui('素材文件夹','Folder'));
    folder.onchange=()=>{p.folder=folder.value;save();render();};
    const add=button('+',()=>actions.folder());add.title=ui('新建文件夹','New folder');
    add.setAttribute('aria-label',add.title);
    const sort=dropdown([['default',ui('默认','Default')],['name',ui('名称','Name')],['count',ui('引用数','Uses')],['type',ui('类型','Type')]],p.sort);
    sort.setAttribute('aria-label',ui('排序','Sort'));
    sort.onchange=()=>{p.sort=sort.value;save();render();};
    const holder=get('libraryOrder');
    holder.replaceChildren();
    if(p.tab==='assets'||p.tab==='audio')holder.append(folder,add);
    if(p.tab==='components'){
      const categories=[...new Set([...catalog.components.values()].map(c=>c.category))];
      if(!categories.includes(p.category))p.category='';
      const picker=dropdown([['',ui('全部分类','All categories')],...categories],p.category);
      picker.setAttribute('aria-label',ui('组件分类','Category'));
      picker.onchange=()=>{p.category=picker.value;save();render();};holder.append(picker);
    }
    if(['assets','audio','favorites','components'].includes(p.tab))holder.append(sort);
  }
  function info(box){
    const items=picked.get(box)??[];
    if(box===primary)organize.disabled=!items.length;
    box.replaceChildren();box.hidden=!items.length;
    if(box.hidden)return;
    const title=el('div','infoTitle');
    const name=items.length===1?items[0].name+' · '+items[0].rows.length+ui(' 处引用',' uses'):ui('已选 ','Selected ')+items.length;
    title.append(el('strong','',name),button('×',()=>{picked.delete(box);info(box);highlight();}));
    box.append(title);
    const run=items.length===1&&catalog.runs.get(items[0].key);
    if(run){
      const id=run[0].key;
      title.firstChild.after(button(expanded.has(id)?ui('收起序列','Collapse'):ui('展开序列','Expand'),()=>{
        if(expanded.has(id))expanded.delete(id);else expanded.add(id);
        render();
      },'expandSequence'));
    }
    actions.actions(box,items);
  }
  function resource(item,node,box,items){
    const card=button('');cards.set(card,{item,box});
    card.dataset.kind=item.type;
    if(item.path)card.dataset.path=item.path;else card.dataset.component=item.key;
    card.title=[item.name,item.key,item.meta.usage,item.meta.tags?.join(' '),ui('右键查看更多操作','Right-click for actions')].filter(Boolean).join('\n');
    const name=el('span','cardName',item.name);
    const thumb=preview.make(item,bound);
    card.append(thumb,name,el('small','uses',item.rows.length));
    if(item.meta.favorite)card.append(el('span','fav','★'));
    if(item.type==='component')card.append(el('small','category',item.category));
    const run=catalog.runs.get(item.key);
    if(item.path)motion.attach(card,thumb,item,run&&!expanded.has(run[0].key)?run:null,()=>catalog.hub.record([item]));
    const current=()=>picked.get(box)?.includes(item)?picked.get(box):[item];
    card.onclick=e=>{
      const multi=e.metaKey||e.ctrlKey;
      let ids=[item];
      if(e.shiftKey&&items.includes(anchors.get(box))){
        const a=items.indexOf(anchors.get(box)),i=items.indexOf(item);
        ids=items.slice(Math.min(a,i),Math.max(a,i)+1);
      }else{
        anchors.set(box,item);
        const before=picked.get(box)??[];
        if(multi)ids=before.includes(item)?before.filter(f=>f!==item):[...before,item];
      }
      picked.set(box,ids);info(box);highlight();
    };
    card.oncontextmenu=e=>{e.preventDefault();if(!picked.get(box)?.includes(item))card.click();actions.popup(e.clientX,e.clientY,current());};
    card.ondblclick=()=>{
      if(item.path)actions.preview(item);
      else if(item.rows.length){catalog.hub.record([item]);select([item.rows[0].id],item.rows[0].cutIn);}
    };
    card.onkeydown=e=>{
      if(e.code==='Space'){e.preventDefault();if(!e.repeat)card.ondblclick();}
      if((e.metaKey||e.ctrlKey)&&e.code==='KeyA'){e.preventDefault();picked.set(box,items);info(box);highlight();}
    };
    card.draggable=true;
    card.ondragstart=e=>dragResources(e,current());
    node.append(card);
  }
  function presets(){
    const box=get('effectPresets');box.replaceChildren();
    if(p.tab!=='effects')return;
    box.append(button('导入 / 导出',()=>catalog.hub.open()),button('提取关键帧',()=>catalog.hub.extract()));
    catalog.hub.cards(box,search.value,'effect');
    const names={fadeIn:'Fade in',scaleIn:'Scale in',fadeOut:'Fade out',scaleOut:'Scale out'};
    for(const [side,list] of Object.entries(effects))for(const [type,label] of Object.entries(list)){
      const name=ui(label,names[type]);
      if(!name.toLowerCase().includes(search.value.trim().toLowerCase()))continue;
      box.append(button(name,actions.guard(()=>{
        const rows=catalog.selection.map(id=>bound.graph.nodes.get(id)).filter(n=>n&&!n.audio&&!n.disabled);
        if(!rows.length)throw Error(ui('请先选中可编辑的画面图层','Select editable visual layers'));
        const edits=rows.map(n=>[n.id,{animation:{...n.animation,[side]:{type,duration:Math.max(1,Math.round(scene.fps*.3))}}}]);
        commit(editLayers(scene,read().draft,Object.fromEntries(edits)));
      })));
    }
  }
  function render(){
    if(!bound)return;
    motion.reset();preview.reset();cards.clear();
    const tab=p.tab,detached=!!p.separate;
    panel.dataset.tab=tab;
    newPart.hidden=tab!=='components'&&!detached;
    get(detached?'joinParts':'detachParts').before(newPart);
    get('libraryTitle').textContent=activeTab()?.title??types.all;
    get('componentPanel').hidden=!detached||!!p.partsClosed;
    get('detachParts').hidden=tab!=='components'||detached||![...bar.children].some(b=>!b.hidden&&b.dataset.filter!=='components');
    organize.hidden=get('importSlot').hidden=!['assets','audio'].includes(tab);
    for(const b of bar.children)b.setAttribute('aria-pressed',b===activeTab()||b.dataset.filter==='components'&&!get('componentPanel').hidden);
    get('mediaTypes').hidden=tab!=='assets';
    for(const b of get('mediaTypes').children)b.setAttribute('aria-pressed',b.dataset.type===p.types);
    order();presets();
    const match=(item,field=search)=>[item.name,item.key,item.meta?.usage,item.category,item.folder,...(item.meta?.tags??[]),...item.rows.map(n=>n.name)]
      .some(s=>s?.toLowerCase().includes(field.value.trim().toLowerCase()));
    const sort=items=>items.sort((a,b)=>p.sort==='count'?b.rows.length-a.rows.length:p.sort==='name'?a.name.localeCompare(b.name):
      p.sort==='type'?(a.kind??a.category).localeCompare(b.kind??b.category):0);
    const assets=get('assets'),components=get('components'),texts=get('texts');
    assets.replaceChildren();components.replaceChildren();texts.replaceChildren();
    if(detached)get('partScroll').append(get('parts'));else get('images').after(get('parts'));
    switches.hidden=tab!=='favorites';sharedShortcut.hidden=tab==='favorites';
    favorites.setAttribute('aria-pressed',!showRecent);recent.setAttribute('aria-pressed',showRecent);
    const all=[...catalog.assets.values()],groups=[...catalog.components.values()];
    const history=tab==='favorites'&&showRecent;
    const matching=(history?catalog.hub.recentItems():tab==='favorites'?[...all,...groups].filter(t=>t.meta.favorite):
      ['audio','assets'].includes(tab)?all.filter(t=>(tab==='audio'?t.kind==='audio':p.types==='all'||t.kind===p.types)&&
      (p.folder==='*'||p.folder===t.folder||t.folder.startsWith(p.folder+'/'))):[]).filter(t=>match(t));
    catalog.runs=tab==='assets'&&!search.value?sequences(matching):new Map();
    const visible=matching.filter(item=>{
      const run=catalog.runs.get(item.key);
      return !run||item===run[0]||expanded.has(run[0].key);
    });
    const shown=history?visible:sort(visible);
    for(const t of shown)resource(t,assets,primary,shown);
    const partsShown=detached||tab==='components'?sort(groups.filter(t=>(detached||!p.category||t.category===p.category)&&match(t,detached?parts:search))):[];
    get('partsEmpty').hidden=!detached||!!partsShown.length;
    for(const t of partsShown)resource(t,components,detached?secondary:primary,partsShown);
    if(detached||tab==='components'){
      catalog.hub.cards(components,(detached?parts:search).value,'part');
      if(detached&&components.childElementCount)get('partsEmpty').hidden=true;
    }
    if(tab==='texts')for(const t of catalog.texts.filter(t=>match(t))){
      const row=t.rows[0],entry=button('',()=>{select([row.id],row.cutIn);revealText();});
      entry.dataset.id=row.id;entry.dataset.kind='text';entry.innerHTML=icon('text');
      entry.append(el('span','',t.name),el('small','',row.name));texts.append(entry);
    }
    for(const n of [assets,texts,components])n.parentElement.hidden=!n.childElementCount;
    if(history)get('libraryOrder').replaceChildren();
    const count=shown.length+texts.childElementCount+(detached?0:components.childElementCount)+get('effectPresets').childElementCount;
    get('missing').hidden=!!count||tab==='shapes';
    const foot=get('libraryFoot');
    foot.hidden=!['assets','components','favorites','audio'].includes(tab);
    foot.querySelector('small').textContent=count+ui(' 项',' items');
    for(const box of [primary,secondary]){
      const list=[...cards.values()].filter(c=>c.box===box).map(c=>c.item);
      const resolve=t=>list.find(v=>v.key===t.key&&v.type===t.type);
      picked.set(box,(picked.get(box)??[]).map(resolve).filter(Boolean));
      if(anchors.has(box)){
        const anchor=resolve(anchors.get(box));
        if(anchor)anchors.set(box,anchor);else anchors.delete(box);
      }
      info(box);
    }
    size();highlight();layout();
  }
  function highlight(scroll=false){
    const selected=new Set(catalog.selection),related=new Set(),linked=new Set();
    for(const id of selected){
      related.add(catalog.components.get(partKey(bound.graph.nodes.get(id))));
      for(const t of catalog.byLayer.get(id)??[]){
        const run=catalog.runs.get(t.key);
        related.add(run&&!expanded.has(run[0].key)?run[0]:t);
      }
    }
    for(const box of [primary,secondary]){
      const detach=box.querySelector('[data-detach]');
      if(detach)detach.disabled=!picked.get(box)?.[0]?.rows.some(n=>selected.has(n.id));
    }
    const seen=new Set();
    for(const [card,{item,box}] of cards){
      const on=picked.get(box)?.includes(item);
      card.setAttribute('aria-pressed',!!on);
      if(on&&box.closest('aside').offsetWidth)for(const n of item.rows)linked.add(n.id);
      card.classList.toggle('active',related.has(item));
      if(scroll&&related.has(item)&&!seen.has(box)){
        seen.add(box);card.scrollIntoView({block:'nearest'});
      }
    }
    for(const entry of get('texts').children)entry.classList.toggle('active',selected.has(entry.dataset.id));
    for(const node of document.querySelectorAll('[data-instance]'))node.setAttribute('aria-pressed',selected.has(node.dataset.instance));
    ctx.related(linked.size<=8?linked:new Set());
  }
  function index(){
    const sources=new Map();
    for(const n of scene.objects)for(const f of n.content?.asset?.options??[])sources.set(f.path,{...f,kind:f.kind??n.content.asset.kind});
    for(const [path,file] of files)if(!sources.has(path))sources.set(path,file);
    Object.assign(catalog,indexLibrary(scene,bound,read().draft,sources,read().current.manifest.resources));
    render();
  }
  const update=(sample,ids)=>{
    const changed=ids.join('\n')!==catalog.selection.join('\n');
    catalog.selection=[...ids];
    if(bound!==sample){bound=sample;index();}
    else{
      if(changed)for(const box of [primary,secondary]){
        const replace=box.querySelector('[data-replace]');
        if(replace)actions.refreshReplace(replace,picked.get(box)[0]);
      }
      highlight(changed);
    }
  };
  update.file=path=>catalog.assets?.get(path);
  update.files=()=>[...catalog.assets?.values()??[]];
  update.components=()=>[...catalog.components?.values()??[]];
  update.add=items=>{
    for(const file of items)files.set(file.path,file);
    const button=bar.querySelector('[data-filter=assets]');
    if(button.hidden){p.hidden=p.hidden.filter(id=>id!=='assets');button.hidden=false;}
    p.types='all';p.folder='*';index();activate('assets');
  };
  catalog.add=update.add;catalog.showParts=()=>{p.category='';parts.value='';activate('components');render();};
  update.record=catalog.hub.record;update.effects=catalog.hub.inspector;
  update.createPart=create;
  update.connect=tools=>{catalog.insert=tools.insert;};
  update.canReplace=actions.canReplace;update.replaceTrack=actions.replaceTrack;
  update.replace=actions.replace;update.copy=actions.copy;
  new ResizeObserver(()=>highlight()).observe(get('studio'));
  return update;
}
