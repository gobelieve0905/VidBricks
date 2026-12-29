import {checkMedia} from './media-check.mjs';
import {custom,detachParts,editShared} from './custom-parts.mjs';
import {contentValue} from '../../../src/content.mjs';
import {assetUrl,mediaStyle} from '../scene.mjs';
import {dimensions} from './insert.mjs';
import {rangeValues} from '../guard.mjs';
import {shotAt} from '../insert.mjs';
import {isMaster} from '../editions.mjs';
import {ui} from '../../../src/language.mjs';
import {editResources} from '../../../src/resources.mjs';
import {copyInstances,compatibleMedia,editableAsset,usageTargets,replaceMedia} from './library-model.mjs';
import {button,el,dropdown,modal,field,input} from './forms.mjs';
import {imageZoom} from './zoom.mjs';

import {soundEditor} from './sound.mjs';
export function resourceActions(ctx,catalog){
  const {get,scene,pause,select,read,change,commit,error,occupied}=ctx;
  const dialog=get('preview'),menu=el('div','resourceMenu');
  menu.popover='auto';document.body.append(menu);
  const guard=fn=>(...args)=>{
    if(occupied()||get('viewport').classList.contains('proposal'))return;
    try{fn(...args);}catch(err){error(err);}
  };
  const edit=guard(fn=>{
    if(!isMaster(read().choice))throw Error(ui('请在母版中整理资源','Organize resources in the master'));
    change(editResources(read().current,fn));
  });
  function metadata(items,fields){
    edit(data=>{
      for(const item of items){
        const map=item.type==='asset'?data.assets:data.components;
        Object.defineProperty(map,item.key,{value:{...item.meta,...fields},configurable:true,writable:true,enumerable:true});
      }
    });
  }
  function folder(items=[]){
    const name=prompt(ui('文件夹名称，使用 / 分级','Folder name, use / for subfolders'))?.trim();
    if(name)edit(data=>{
      if(!data.folders.includes(name))data.folders.push(name);
      for(const item of items)data.assets[item.key]={...item.meta,folder:name};
    });
  }
  const replace=guard((ids,file,old,scope)=>{
    if(!ids.length)return;
    if(ids.length===1&&!old)return replaceTrack(ids[0],file);
    const shot=scope?.kind==='range'?scope:scope==='shot'&&shotAt(scene,read().draft,read().frame);
    const prefix=shot?(shot.name??ui('本镜头','Shot'))+' · '+shot.from+'–'+(shot.to-1)+'\n':'';
    if((old||ids.length>1)&&!confirm(prefix+ui('确认替换 ','Replace ')+ids.length+ui(' 层的素材为 ',' layer(s) with ')+file.name+'?'))return;
    const state=read(),targets=[...ids];
    async function apply(){
      const media=['video','audio'].includes(file.kind)?{...file,...await dimensions(file)}:file;
      if(occupied()||read().generation!==state.generation)throw Error(ui('工程已变更，请重新替换','Project changed. Try again.'));
      const next=replaceMedia(state,scene,targets,media,old,scope);
      await checkMedia(ctx,next,targets,media);
      if(occupied()||read().generation!==state.generation)throw Error(ui('工程已变更，请重新替换','Project changed. Try again.'));
      change(next);
      select(targets);catalog.hub.record([file]);
    }
    void apply().catch(error);
  });
  const copy=guard((items,frame,pivot)=>{
    const ids=items.map(t=>t.rows.find(n=>catalog.selection.includes(n.id))?.id??t.rows.find(n=>!n.disabled)?.id);
    const result=copyInstances(scene,read().draft,ids,frame,pivot);
    commit(result.values);select(result.ids,frame);catalog.hub.record(items);
  });
  let viewer;
  function clearPreview(){
    viewer?.dispose();
    viewer=null;
    const main=get('media'),player=main.querySelector('audio,video');
    if(player){
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
    main.replaceChildren();
  }
  function preview(file){
    pause();catalog.stop();catalog.hub.record([file]);
    clearPreview();
    const name=file.name||file.path,main=get('media');
    const media=el(file.kind==='image'?'img':file.kind);
    const filename=get('filename');
    filename.title=filename.textContent=name;
    main.append(media);
    if(file.kind==='image'){
      media.alt=name;
      viewer=imageZoom({dialog,head:dialog.querySelector('header'),main},media);
      media.onload=()=>{
        if(!main.contains(media))return;
        viewer.setReady(true);
        filename.title+=' · '+media.naturalWidth+' × '+media.naturalHeight;
      };
    }else media.controls=true;
    media.src=assetUrl(file.path);
    get('addAsset').dataset.path=file.path;
    const targets=get('targets');
    targets.replaceChildren();
    for(const n of read().bound.graph.all){
      if(editableAsset(read().bound,n,file.kind))targets.add(new Option(n.name,n.id));
    }
    if([...targets.options].some(o=>o.value===catalog.selection.at(-1)))targets.value=catalog.selection.at(-1);
    get('replace').hidden=!targets.length;
    get('apply').onclick=()=>{dialog.close();replace([targets.value],file);};
    dialog.showModal();
  }
  dialog.onclose=()=>{if(!dialog.open)clearPreview();};
  function send(items){
    if(!get('aiPrompt'))get('assistant').click();
    get('aiPrompt')?.dispatchEvent(new CustomEvent('resources',{detail:items}));
  }
  function references(box,item){
    const rows=item.rows,group=el('div','usedBy');
    const choices=el('div','instanceList');
    const all=button('');
    const find=el('input');find.type='search';find.placeholder=ui('筛选实例','Find instances');
    const tools=el('div','resourceTools');
    tools.append(find,all);
    if(item.type==='component'){
      const sendSelection=button('@ AI',guard(()=>{
        const instances=rows.filter(n=>catalog.selection.includes(n.id));
        if(!instances.length)throw Error(ui('先选中要引用的实例','Select instances first'));
        send(instances.map(n=>({type:'layer',key:n.id})));
      }));
      sendSelection.title=ui('只引用选中的实例','Reference selected instances only');
      tools.append(sendSelection);
    }
    group.append(tools,choices);
    let anchor;
    function filter(){
      const visible=rows.filter(n=>(n.name+' '+n.id).toLowerCase().includes(find.value.toLowerCase()));
      all.textContent=ui('全选 ','All ')+visible.length;
      all.onclick=()=>select(visible.map(n=>n.id));all.disabled=!visible.length;
      choices.replaceChildren();
      for(const [i,n] of visible.entries()){
        const b=button(n.name,e=>{
          let ids=[n.id];
          if(e.shiftKey&&anchor!==undefined)ids=visible.slice(Math.min(anchor,i),Math.max(anchor,i)+1).map(n=>n.id);
          else {
            anchor=i;
            if(e.metaKey||e.ctrlKey)ids=catalog.selection.includes(n.id)?catalog.selection.filter(id=>id!==n.id):[...catalog.selection,n.id];
          }
          select(ids,n.cutIn);catalog.hub.record([item]);
        });
        b.dataset.instance=n.id;b.title=n.name+' · '+n.id;
        b.setAttribute('aria-pressed',catalog.selection.includes(n.id));
        b.append(el('small','',n.cutIn+'–'+(n.cutOut-1)));
        choices.append(b);
      }
    }
    find.oninput=()=>{anchor=undefined;filter();};filter();box.append(group);
  }
  function refreshReplace(b,item){
    const {bound}=read();
    b.disabled=!catalog.selection.length||!catalog.selection.every(id=>editableAsset(bound,bound.graph.nodes.get(id),item.kind));
  }
  function actions(box,items,context=false){
    const single=items.length===1,item=items[0],assets=items.every(t=>t.type==='asset');
    const tools=el('div','resourceTools');
    const add=(name,fn,disabled=false)=>{
      const b=button(name,()=>{if(context)menu.hidePopover();fn();});
      b.disabled=disabled;tools.append(b);return b;
    };
    box.append(tools);
    if(context&&(assets||items.every(t=>t.type==='component'||t.part||t.effect))){
      add(catalog.hub.shareLabel,()=>catalog.hub.share(items)).dataset.publicShare='';
      add(ui('导出资源…','Export resources…'),()=>catalog.hub.write(items)).dataset.share='';
      if(single&&(item.part||item.type==='component'&&item.rows.some(n=>!n.audio)))
        add(catalog.hub.mediaLabel,()=>catalog.hub.media(item)).dataset.exportMedia='';
      add(ui('复制资源包','Copy package'),()=>catalog.hub.write(items,true));
      if(items.every(t=>t.part||t.effect))return;
    }
    if(assets)add(ui('添加','Add'),()=>catalog.insert(items));
    else if(items.every(t=>t.type==='component'))add(ui('复制实例','Duplicate'),()=>copy(items));
    if(assets&&single){
      const b=add(ui('替换选中','Replace selected'),()=>replace(catalog.selection,item));
      b.dataset.replace='';refreshReplace(b,item);
      if(context)add(ui('预览','Preview'),()=>preview(item));
    }
    add(ui('引用到 AI','Send to AI'),guard(()=>send(items)));
    const favorite=!items.every(t=>t.meta.favorite);
    add(context?(favorite?ui('收藏','Favorite'):ui('取消收藏','Unfavorite')):favorite?'☆':'★',
      ()=>metadata(items,{favorite})).title=ui('切换收藏','Toggle favorite');
    if(assets){
      const remove=add(ui('删除','Remove'),guard(()=>{
        const used=items.filter(t=>t.rows.length);
        if(used.length)throw Error(ui('请先替换或解除引用：','Replace or unlink first: ')+used.map(t=>t.name).join('、'));
        if(confirm(ui('从项目素材库删除选中的素材？可撤销，保留磁盘文件。','Remove from the project library? Undo is available. Files stay on disk.')+'\n'+items.slice(0,4).map(t=>t.name).join('、')+' ('+items.length+')'))
          metadata(items,{removed:true,favorite:false});
      }));
      remove.dataset.removeMedia='';
    }
    if(single&&!assets){
      add(ui('编辑共享','Edit shared'),guard(()=>editShared({scene,read,commit},item,catalog.selection))).dataset.shared='';
      add(ui('解除关联','Detach'),guard(()=>{
        const ids=item.rows.filter(n=>catalog.selection.includes(n.id)).map(n=>n.id);
        commit(detachParts(scene,read().draft,ids));select(ids);
      })).dataset.detach='';
    }
    if(context){
      if(single&&assets&&item.kind==='audio'&&/\.wav$/i.test(item.path))
        add(ui('编辑合成参数','Edit synthesis'),guard(()=>soundEditor(ctx,item).catch(error))).dataset.editSound='';
      if(assets)add(ui('AI 识别与分类','Analyze with AI'),()=>catalog.analyze(items)).dataset.analyze='';
      if(single)add(ui('重命名','Rename'),()=>{
        const name=prompt(ui('显示名称','Display name'),item.name)?.trim();
        if(name)metadata(items,{name});
      });
      if(assets){
        const folders=dropdown([['?',ui('移动到文件夹…','Move to…')],['',ui('未分类','Unfiled')],...catalog.folders], '?');
        folders.onchange=()=>{menu.hidePopover();metadata(items,{folder:folders.value});};
        tools.append(folders);
        add(ui('移到新文件夹','Move to new folder'),()=>folder(items));
      }
      return;
    }
    if(!single){
      add('···',()=>popup(tools.getBoundingClientRect().left,tools.getBoundingClientRect().top,items));
      return;
    }
    add('···',()=>popup(tools.getBoundingClientRect().left,tools.getBoundingClientRect().top,items)).title=ui('更多操作','More actions');
    if(item.meta.usage)box.append(el('small','usage',item.meta.usage));
    if(assets&&item.rows.length){
      const targets=usageTargets(read(),scene,item,'all');
      if(targets.length){
        const selectFile=dropdown([['',ui('替换为…','Replace with…')],...[...catalog.assets.values()]
          .filter(f=>f.key!==item.key&&targets.every(n=>compatibleMedia(n,f.kind))).map(f=>[f.key,f.name])]);
        selectFile.setAttribute('aria-label',ui('选择新素材','New media'));
        const row=el('div','resourceTools');row.append(selectFile);
        for(const [scope,label] of [['shot',ui('本镜头','Shot')],['selection',ui('选中实例','Selection')],['all',ui('全部','All')]]){
          const apply=button(label,()=>{
            const ids=usageTargets(read(),scene,item,scope).filter(n=>scope!=='selection'||catalog.selection.includes(n.id)).map(n=>n.id);
            if(ids.length)replace(ids,catalog.assets.get(selectFile.value),item.path,scope);
            else error(Error(ui('当前范围没有可替换的引用','No editable references in this scope')));
          });
          apply.disabled=true;row.append(apply);
        }
        const range=button(ui('指定帧段','Frame range'),()=>{
          const box=modal('replaceRange',ui('仅替换指定帧段','Replace in frame range'),'component');
          const state=read(),end=state.bound.graph.duration-1;
          const from=input(state.frame,'number',0,end,1),to=input(end,'number',0,end,1);
          box.main.append(field('from',ui('首帧','First frame'),from),field('to',ui('末帧','Last frame'),to),
            el('small','',ui('保留原裁切、时长与同步关系','Keep crop, duration and sync')));
          box.footer.append(button(ui('替换','Replace'),box.safe(()=>{
            if(read().generation!==state.generation)throw Error(ui('工程已变化','Project changed'));
            const scope={kind:'range',from:from.valueAsNumber,to:to.valueAsNumber+1};
            const ids=usageTargets(state,scene,item,scope).map(n=>n.id);
            if(!ids.length)throw Error(ui('区间内没有可替换的引用','No editable references in range'));
            replace(ids,catalog.assets.get(selectFile.value),item.path,scope);
            box.dialog.close();
          })));
          box.show();
        });
        range.disabled=true;row.append(range);
        selectFile.onchange=()=>{for(const b of row.querySelectorAll('button'))b.disabled=!selectFile.value;};
        box.append(row);
      }
      if(targets.length<item.rows.length)box.append(el('small','usage',ui('可替换 ','Editable ')+targets.length+' / '+item.rows.length));
    }
    if(item.rows.length)references(box,item);
  }
  function popup(x,y,items){
    menu.replaceChildren();actions(menu,items,true);menu.showPopover();
    menu.style.left=Math.max(0,Math.min(x,innerWidth-menu.offsetWidth-6))+'px';
    menu.style.top=Math.max(0,Math.min(y,innerHeight-menu.offsetHeight-6))+'px';
  }
  const canReplace=n=>!n.locked&&!!n.content?.asset&&editableAsset(read().bound,n,n.content.asset.kind);
  const replaceTrack=guard((id,initial)=>{
    const {bound,generation,draft,frame}=read();
    const n=bound.graph.nodes.get(id);
    if(!n||!canReplace(n))return;
    pause();catalog.stop();
    const files=[...catalog.assets.values()].filter(f=>compatibleMedia(n,f.kind));
    const {dialog,main,footer,show,warn}=modal('replaceTrack',ui('替换轨道素材','Replace track media')+' · '+n.name);
    const choice=dropdown([['',ui('选择素材…','Choose media…')],...files.map(f=>[f.path,f.name===f.path?f.name:f.name+' · '+f.path])],initial?.path);
    choice.setAttribute('aria-label',ui('新素材','New media'));
    const native=['Artwork','Video'].includes(n.component)&&!n.mediaOverride;
    let visual=native;
    const [w,h]=n.size??[scene.width,scene.height];
    const box=el('div','mediaFrame'),grid=el('div','cropGrid');
    if(n.content.asset.kind!=='audio'){
      box.style.aspectRatio=w+' / '+h;
      box.style.width='min(100%, '+(28*w/h)+'vh)';
    }
    const original=n.crop??{};
    const fit=dropdown([['cover',ui('等比填满并裁剪','Cover')],['contain',ui('等比完整显示','Contain')],
      ['fill',ui('拉伸至画框','Stretch')]],original.fit??'cover');
    const zoom=input(original.zoom??100,'number',10,400,1);
    const zoomY=input(original.zoomY??zoom.value,'number',10,400,1);
    const linked=input(zoom.value===zoomY.value,'checkbox');
    const x=input(original.x??50,'range',0,100,1),y=input(original.y??50,'range',0,100,1);
    grid.append(field('fit',ui('画面适配','Fit'),fit),field('linked',ui('锁定宽高比','Lock aspect ratio'),linked),
      field('zoom',ui('宽度 (%)','Width (%)'),zoom),field('zoomY',ui('高度 (%)','Height (%)'),zoomY),
      field('x',ui('水平焦点','Horizontal focus'),x),field('y',ui('垂直焦点','Vertical focus'),y));
    const crop=()=>({fit:fit.value,zoom:+zoom.value,zoomY:+zoomY.value,x:+x.value,y:+y.value});
    let media,failed,loading,valid,checking,problem;
    const customImage=!native&&n.content.asset.kind==='image';
    const candidate=file=>replaceMedia(read(),scene,[id],{...file,duration:media.duration},null,null,visual?crop():undefined);
    const apply=button(ui('确认替换','Replace'),()=>{
      try{
        if(occupied()||generation!==read().generation)throw Error(ui('工程已变更，请重新替换','Project changed. Try again.'));
        const file=catalog.assets.get(choice.value);
        if(!file||failed||loading||checking||problem)return;
        const next=candidate(file);
        change(next);dialog.close();select([id]);catalog.hub.record([file]);
      }catch(err){warn(err);}
    },'primary');
    function render(){
      valid=[zoom,zoomY].every(i=>i.value!==''&&i.checkValidity());
      apply.disabled=!media||failed||loading||!valid||!!checking||!!problem;
      if(visual&&media&&valid)Object.assign(media.style,mediaStyle(crop()));
      const short=media?.tagName==='VIDEO'&&media.duration*scene.fps<(n.cutOut-n.cutIn)+(n.props.trimBefore??0);
      if(failed)warn(ui('素材无法加载，请更换文件','Unable to load media'));
      else if(!valid)warn(ui('缩放范围为 10–400%','Scale must be 10–400%'));
      else if(problem)warn(problem);
      else if(checking)warn(ui('正在试绘原组件效果…','Testing the original drawing…'));
      else if(short)warn(ui('视频较短，末帧将保持至轨道结束','Short video. Hold last frame until track end.'));
      else warn('');
    }
    grid.oninput=e=>{
      // Moving the focus doesn't change dimensions, validity or duration.
      if(valid&&media&&(e.target===x||e.target===y)){
        const point=x.value+'% '+y.value+'%';
        media.style.objectPosition=media.style.transformOrigin=point;
        return;
      }
      if(linked.checked){
        if(e.target===zoomY)zoom.value=zoomY.value;
        else zoomY.value=zoom.value;
      }
      render();
    };
    const reset=button(ui('重置裁剪','Reset crop'),()=>{
      fit.value='cover';linked.checked=true;zoom.value=zoomY.value=100;x.value=y.value=50;render();
    });
    function clear(){
      checking?.abort();checking=problem=null;
      if(!media)return;
      media.onerror=media.onload=media.onloadedmetadata=null;media.pause?.();media.removeAttribute('src');media.remove();media=null;
    }
    choice.onchange=()=>{
      clear();failed=false;
      const file=catalog.assets.get(choice.value);
      visual=native||!!file&&file.kind!==n.content.asset.kind;
      grid.hidden=reset.hidden=!visual||!file;box.hidden=!file;
      if(file){
        media=el(file.kind==='image'?'img':file.kind);
        if(file.kind!=='image')media.controls=true;
        loading=true;
        const ready=async()=>{
          loading=false;
          if(file.kind==='audio'&&!n.props?.loop&&n.props?.trimBefore>=Math.ceil(media.duration*scene.fps)){
            problem=ui('起播位置超过新音源时长，请先调小源偏移再替换。','Start is beyond this audio file. Reduce the source offset first.');
          }
          if(customImage&&file.kind==='video'){
            const task=checking=new AbortController();
            render();
            try{await checkMedia(ctx,candidate(file),[id],file,task.signal);}
            catch(err){if(!task.signal.aborted)problem=err.message;}
            if(task.signal.aborted)return;
            checking=null;
          }
          render();
        };
        if(file.kind==='image')media.onload=ready;
        else{
          media.preload='auto';
          media.onloadedmetadata=ready;
        }
        media.onerror=()=>{failed=true;render();};
        box.append(media);media.src=assetUrl(file.path);
      }
      render();
    };
    dialog.onclose=clear;
    if(customImage)main.append(el('small','',ui(
      '视频将逐帧交给原组件绘制。确认前抽帧检查，替换后请预览完整动效。',
      'The original component draws video frames. Sample frames are checked before replacing. Review the full animation.')));
    else if(!native&&n.content.asset.kind!=='audio')main.append(el('small','',ui(
      '图片与视频互换时使用标准画框，保留图层动画。组件内部绘制将暂停，换回原素材可恢复。',
      'Switching media types uses a standard frame with layer motion. Restore the original asset to resume custom drawing.')));
    main.append(el('small','',ui('原素材 · ','Original · ')+contentValue(rangeValues(scene,draft,frame),n,'asset')),choice,box,grid,reset,
      el('small','',ui('替换此轨道全部时段，保留位置、时长和动画。','Replace all segments. Keep position, timing and animation.')));
    footer.append(button(ui('取消','Cancel'),()=>dialog.close()),apply);
    choice.onchange();
    if(!files.length)warn(ui('请先导入兼容素材','Import compatible media first'));
    show();
  });
  return {canReplace,replaceTrack,popup,actions,preview,folder,replace,copy,guard,refreshReplace};
}
