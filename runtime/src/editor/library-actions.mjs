import {custom,detachParts,editShared} from './custom-parts.mjs';
import {assetUrl} from '../scene.mjs';
import {shotAt} from '../insert.mjs';
import {isMaster} from '../editions.mjs';
import {ui} from '../../../src/language.mjs';
import {editResources} from '../../../src/resources.mjs';
import {copyInstances,editableAsset,usageTargets,replaceMedia} from './library-model.mjs';
import {button,el,dropdown,modal} from './forms.mjs';

export function resourceActions({get,scene,pause,select,read,change,commit,error,occupied},catalog){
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
    const shot=scope==='shot'&&shotAt(scene,read().draft,read().frame);
    const prefix=shot?(shot.name??ui('本镜头','Shot'))+' · '+shot.from+'–'+(shot.to-1)+'\n':'';
    if((old||ids.length>1)&&!confirm(prefix+ui('确认替换 ','Replace ')+ids.length+ui(' 层的素材为 ',' layer(s) with ')+file.name+'?'))return;
    change(replaceMedia(read(),scene,ids,file,old,scope));
    select(ids);catalog.hub.record([file]);
  });
  const copy=guard((items,frame,pivot)=>{
    const ids=items.map(t=>t.rows.find(n=>catalog.selection.includes(n.id))?.id??t.rows.find(n=>!n.disabled)?.id);
    const result=copyInstances(scene,read().draft,ids,frame,pivot);
    commit(result.values);select(result.ids,frame);catalog.hub.record(items);
  });
  function preview(file){
    pause();catalog.stop();catalog.hub.record([file]);
    const media=el(file.kind==='image'?'img':file.kind);
    if(file.kind!=='image')media.controls=true;
    media.src=assetUrl(file.path);
    get('media').replaceChildren(media);
    get('addAsset').dataset.path=file.path;
    get('filename').textContent=file.name||file.path;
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
  dialog.onclose=()=>get('media').replaceChildren();
  function send(items){
    if(items.length>40)throw Error(ui('一次最多引用 40 项','Reference up to 40 items at once'));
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
      if(assets)add(ui('AI 识别与分类','Analyze with AI'),()=>catalog.analyze(items)).dataset.analyze='';
      if(assets||single&&custom(item.rows[0]))add(ui('加入公共库','Add to shared library'),()=>catalog.hub.open(items)).dataset.share='';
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
          .filter(f=>f.kind===item.kind&&f.key!==item.key).map(f=>[f.key,f.name])]);
        selectFile.setAttribute('aria-label',ui('选择新素材','New media'));
        const row=el('div','resourceTools');row.append(selectFile);
        for(const [scope,label] of [['shot',ui('本镜头','Shot')],['all',ui('全部','All')]]){
          const apply=button(label,()=>{
            const ids=usageTargets(read(),scene,item,scope).map(n=>n.id);
            if(ids.length)replace(ids,catalog.assets.get(selectFile.value),item.path,scope);
            else error(Error(ui('本镜头没有可替换的引用','No editable references in this shot')));
          });
          apply.disabled=true;row.append(apply);
        }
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
  const replaceTrack=guard(id=>{
    const n=read().bound.graph.nodes.get(id);
    if(!n||!canReplace(n))return;
    pause();
    const kind=n.content.asset.kind;
    const files=[...catalog.assets.values()].filter(f=>f.kind===kind);
    const {dialog,main,footer,show,warn}=modal('replaceTrack',ui('替换轨道素材','Replace track media')+' · '+n.name);
    const choice=dropdown([['',ui('选择同类型素材…','Choose matching media…')],...files.map(f=>[f.path,f.name===f.path?f.name:f.name+' · '+f.path])]);
    choice.setAttribute('aria-label',ui('新素材','New media'));
    const preview=el(kind==='image'?'img':kind);
    preview.hidden=true;
    if(kind!=='image')preview.controls=true;
    const apply=button(ui('替换','Replace'),()=>{
      const file=catalog.assets.get(choice.value);
      if(file){dialog.close();replace([id],file);}
    },'primary');
    choice.onchange=()=>{
      apply.disabled=!choice.value;
      preview.hidden=apply.disabled;
      if(choice.value)preview.src=assetUrl(choice.value);
      else preview.removeAttribute('src');
    };
    dialog.onclose=()=>{preview.pause?.();preview.removeAttribute('src');};
    apply.disabled=true;
    main.append(choice,preview,el('small','',ui('仅替换此轨道的全部时段，保留位置、时长和动画。','Replace this track across all segments. Keep position, timing and animation.')));
    footer.append(button(ui('取消','Cancel'),()=>dialog.close()),apply);
    if(!files.length)warn(ui('请先在素材库导入同类型素材','Import matching media into the library first'));
    show();
  });
  return {canReplace,replaceTrack,popup,actions,preview,folder,replace,copy,guard,refreshReplace};
}
