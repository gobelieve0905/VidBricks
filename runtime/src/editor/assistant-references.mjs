import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';
import {lengthOf} from '../insert.mjs';

function catalog({read,scene,updateLibrary}){
  const nodes=read().bound.graph.all.filter(n=>!n.removed);
  const list=nodes.map(n=>({type:'layer',name:n.name,id:n.id,detail:n.id}));
  for(const file of updateLibrary.files())
    list.push({type:'asset',name:file.name??file.path,path:file.path,detail:file.path});
  let shots=scene.shots?.length?scene.shots:nodes.filter(n=>n.group&&!n.parentId&&n.cutIn<n.cutOut)
    .map(n=>({name:n.name,from:n.cutIn,to:n.cutOut}));
  if(!shots.length)shots=[{name:scene.id,from:0,to:lengthOf(scene)}];
  for(const [i,s] of shots.entries()){
    list.push({type:'shot',name:(i+1)+' · '+(s.name??s.title??scene.id),from:s.from,to:s.to,detail:s.from+'–'+(s.to-1)});
  }
  return list;
}

export function referenceScope(base,refs){
  const ids=[...new Set(refs.filter(r=>r.type==='layer').map(r=>r.id))];
  const shots=refs.filter(r=>r.type==='shot');
  if(shots.length>1)throw Error(ui('一次只能引用一个镜头','Reference one shot at a time'));
  if(shots.length){
    const {from,to}=shots[0];
    return {kind:'range',from,to,...(ids.length?{targets:ids}:{})};
  }
  if(!ids.length)return base;
  return ['range','shot'].includes(base.kind)?{...base,targets:ids}:{kind:'selection',ids};
}

export function referencePicker(ctx,prompt,tokens,changed){
  const labels={layer:ui('图层','Layer'),asset:ui('素材','Media'),shot:ui('镜头','Shot')};
  const bar=el('div','aiRefs'),menu=el('div','aiMentions');
  menu.id='aiMentions';menu.hidden=true;
  menu.setAttribute('role','listbox');
  prompt.setAttribute('aria-controls',menu.id);
  const refs=()=>[...tokens].filter(([token])=>prompt.value.includes(token)).map(([token,r])=>({...r,token}));
  let start,index=0,filter='',options=[];
  function hide(){menu.hidden=true;prompt.removeAttribute('aria-activedescendant');}
  function highlight(){
    [...menu.children].forEach((n,i)=>n.setAttribute('aria-selected',i===index));
    const item=menu.children[index];
    if(item){
      prompt.setAttribute('aria-activedescendant',item.id);
      item.scrollIntoView({block:'nearest'});
    }
  }
  function choose(r){
    const name=r.name.replace(/[【】\n]/g,' ');
    let token='@【'+labels[r.type]+' · '+name+'】';
    if(tokens.has(token)&&tokens.get(token).detail!==r.detail)token=token.slice(0,-1)+' · '+r.detail+'】';
    tokens.set(token,r);
    prompt.setRangeText(token+' ',start,prompt.selectionEnd,'end');
    hide();prompt.focus();prompt.dispatchEvent(new Event('input'));
  }
  function search(){
    const prefix=prompt.value.slice(0,prompt.selectionStart);
    const match=prefix.match(/@([^@\n【】]*)$/);
    if(!match||prompt.disabled){hide();filter='';return;}
    start=prefix.length-match[0].length;
    const q=match[1].trim().toLowerCase();
    options=catalog(ctx).filter(r=>(!filter||r.type===filter)&&
      [labels[r.type],r.name,r.detail].some(t=>t.toLowerCase().includes(q))).slice(0,40);
    index=0;menu.replaceChildren();
    for(const r of options){
      const item=button('',()=>choose(r));
      item.id='aiMention'+menu.childElementCount;item.setAttribute('role','option');
      item.append(el('span','',labels[r.type]),el('strong','',r.name),el('small','',r.detail));
      item.onmousedown=e=>e.preventDefault();
      menu.append(item);
    }
    menu.hidden=!options.length;
    if(!menu.hidden)highlight();
  }
  for(const [type,title] of Object.entries(labels)){
    bar.append(button('@'+title,()=>{
      filter=type;
      prompt.focus();
      prompt.setRangeText('@',prompt.selectionStart,prompt.selectionEnd,'end');
      prompt.dispatchEvent(new Event('input'));
    }));
  }
  prompt.addEventListener('keydown',e=>{
    if(menu.hidden||e.isComposing||e.metaKey||e.ctrlKey)return;
    if(!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Escape')hide();
    else if(e.key==='Enter')choose(options[index]);
    else {index=(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;highlight();}
  });
  prompt.addEventListener('blur',()=>{hide();filter='';});
  prompt.addEventListener('compositionend',search);
  prompt.addEventListener('input',e=>{if(!e.isComposing)search();changed();});
  function valid(){
    const chosen=refs();
    const available=catalog(ctx);
    for(const r of chosen)if(!available.some(t=>t.type===r.type&&t.detail===r.detail))
      throw Error(ui('引用已失效，请重新选择','Choose the reference again')+' '+r.token);
    if((prompt.value.match(/@【[^】]*】/g)??[]).some(token=>!tokens.has(token)))
      throw Error(ui('请从列表重新选择引用','Select references from the list'));
    return chosen;
  }
  return {bar,menu,refs,valid,hide};
}
