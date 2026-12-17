import {draggableAsset} from './insert.mjs';
import {assetUrl} from '../scene.mjs';
import {ui} from '../../../src/language.mjs';
import {icon,kind} from './icons.mjs';

export function library({get,scene,pause,select,apply,revealText,media=[]}){
  const files=new Map();
  for(const source of scene.objects){
    const asset=source.content?.asset;
    for(const item of asset?.options??[])files.set(item.path,{...item,kind:asset.kind});
  }
  for(const file of media)if(!files.has(file.path))files.set(file.path,file);
  const dialog=get('preview');
  const search=get('find');
  let bound,selection,filter='all';
  const categories=[...get('filters').children];
  const display=get('displayMode');
  display.onclick=()=>{
    const list=get('assets').classList.toggle('list');
    display.innerHTML=icon(list?'grid':'list',17);
    display.title=list?ui('网格视图','Grid view'):ui('列表视图','List view');
    display.setAttribute('aria-label',display.title);
  };
  function filterLibrary(reset=true){
    const active=categories.find(button=>button.dataset.filter===filter);
    const title=get('libraryTitle');
    title.textContent=active.title;
    get('resources').classList.toggle('single',filter!=='all');
    if(filter!=='all'){
      const count=document.createElement('small');
      count.textContent=get(filter).childElementCount;
      title.append(count);
    }
    for(const button of categories)button.setAttribute('aria-pressed',button===active);
    let empty=true;
    for(const {dataset:{filter:id}} of categories){
      if(id==='all')continue;
      const list=get(id),section=list.parentElement;
      section.querySelector('small').textContent=list.childElementCount;
      section.hidden=!list.childElementCount||(filter!=='all'&&filter!==id);
      if(!section.hidden)empty=false;
    }
    display.hidden=get('images').hidden;
    get('missing').hidden=!empty;
    if(reset)get('resources').scrollTop=0;
  }
  categories.forEach((button,i)=>{
    button.onclick=()=>{
      if(!get('library').offsetWidth)get('unfold').click();
      filter=button.dataset.filter;filterLibrary();
    };
    button.onkeydown=e=>{
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;
      e.preventDefault();
      const next=categories[(i+(e.key==='ArrowDown'?1:-1)+categories.length)%categories.length];
      next.focus();next.click();
    };
  });
  search.onkeydown=e=>{
    if(e.key==='Escape'){
      e.preventDefault();
      if(search.value){search.value='';render();}
      else search.blur();
    }
  };
  const matches=value=>value.toLowerCase().includes(search.value.trim().toLowerCase());
  function preview(file){
    pause();
    const media=document.createElement(file.kind==='image'?'img':file.kind);
    if(file.kind!=='image')media.controls=true;
    media.src=assetUrl(file.path);
    get('media').replaceChildren(media);
    get('addAsset').dataset.path=file.path;
    get('filename').textContent=file.name||file.path;
    const targets=get('targets');
    targets.replaceChildren();
    for(const n of bound.graph.all){
      if(n.removed||n.disabled||!n.content?.asset)continue;
      const field=bound.describe(n.id).controls.find(c=>c.key==='asset');
      if(field?.options.includes(file.path))targets.add(new Option(n.name,n.id));
    }
    if([...targets.options].some(o=>o.value===selection.at(-1)))targets.value=selection.at(-1);
    get('replace').hidden=!targets.length;
    get('apply').onclick=()=>{dialog.close();apply(targets.value,file.path);};
    dialog.showModal();
  }
  dialog.onclose=()=>get('media').replaceChildren();
  function render(){
    const assets=get('assets'),list=get('components');
    const texts=get('texts');
    assets.replaceChildren();list.replaceChildren();texts.replaceChildren();
    for(const file of files.values()){
      if(!matches(file.name+' '+file.path))continue;
      const card=document.createElement('button');
      if(file.kind==='image'){
        const image=document.createElement('img');image.src=assetUrl(file.path);image.alt='';
        card.append(image);
      }else card.innerHTML=icon(file.kind==='audio'?'music':'play',26);
      const name=document.createElement('span');
      name.textContent=file.name||file.path.split('/').at(-1);
      card.dataset.path=file.path;
      draggableAsset(card,file);
      card.title=ui('预览与替换','Preview and replace')+' · '+file.path;
      card.append(name);card.onclick=()=>preview(file);assets.append(card);
    }
    const groups=new Map();
    for(const row of bound.graph.all){
      if(row.removed)continue;
      const text=(row.content?.text!==undefined||row.props.text!==undefined)&&bound.describe(row.id).controls.find(field=>field.key==='text');
      if(text&&matches(text.value+' '+row.name)){
        const entry=document.createElement('button');
        entry.innerHTML=icon('text')+'<span></span><small></small>';
        entry.dataset.kind='text';
        entry.dataset.id=row.id;
        entry.querySelector('span').textContent=text.value||ui('空文本','Empty text');
        entry.querySelector('small').textContent=row.name;
        entry.title=row.name+' · '+text.value;
        entry.onclick=()=>{select([row.id],row.cutIn);revealText();};
        texts.append(entry);
      }
      if(!matches(row.component+' '+row.name))continue;
      if(!groups.has(row.component))groups.set(row.component,[]);
      groups.get(row.component).push(row);
    }
    for(const [component,rows] of groups){
      const entry=document.createElement('button');
      entry.dataset.kind=kind(rows[0]);
      entry.innerHTML=icon(entry.dataset.kind,16)+'<span></span><small></small>';
      entry.querySelector('span').textContent=component;
      entry.querySelector('small').textContent=rows.length;
      entry.title=ui('选中实例','Select instances')+' · '+rows.map(r=>r.name).join(' / ');
      entry.onclick=()=>select(rows.map(r=>r.id));
      list.append(entry);
    }
    filterLibrary(false);
    highlight();
  }
  function highlight(){
    const current=selection.map(id=>bound.graph.nodes.get(id)?.component);
    const assets=selection.map(id=>bound.describe(id).controls.find(field=>field.key==='asset')?.value);
    for(const card of get('assets').children)card.classList.toggle('active',assets.includes(card.dataset.path));
    for(const entry of get('texts').children)entry.classList.toggle('active',selection.includes(entry.dataset.id));
    for(const entry of get('components').children)
      entry.classList.toggle('active',current.includes(entry.querySelector('span').textContent));
  }
  search.oninput=()=>{render();get('resources').scrollTop=0;};
  const update=(sample,ids)=>{
    selection=ids;
    if(bound!==sample){bound=sample;render();}
    else highlight();
  };
  update.file=path=>files.get(path);
  update.files=()=>[...files.values()];
  update.add=items=>{
    for(const file of items) files.set(file.path,file);
    filter='assets';search.value='';render();get('resources').scrollTop=0;
  };
  return update;
}
