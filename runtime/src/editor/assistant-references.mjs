import {readResources,resourceType} from './insert.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,imeKey} from './forms.mjs';
import {lengthOf,shotAt} from '../insert.mjs';

// Capture only what accompanied the candidate. The composer can already
// contain another message and different roles for the very same media.
export function candidateBrief(params){
  const {prompt='',references=[],files=[]}=params??{};
  const privateText=params?.privateNotes||/\bBearer\s+\S+|\bsk-[\w-]+|(?:api[_-]?key|access[_-]?token|password)\s*[=:]\s*\S+|:\/\/[^/\s:@]+:[^/\s@]+@/i.test(prompt);
  if(privateText)return {withheld:true};
  return {text:prompt,files:[...files],references:references.filter(r=>r.token&&prompt.includes(r.token)).map(r=>({...r})),
    temporary:!!(params?.attachment||params?.chatImages?.length)};
}

export function forkCandidate(step,selection){
  if(step?.result?.previewOnly)throw Error(ui('请先回到可编辑的草稿','Return to an editable draft first'));
  const message=step?.result?.next?step.request:undefined;
  const text=message?.text??'',tokens=new Map(),steps=[];
  for(const ref of message?.references??[]){
    const item={...ref};
    if(item.purpose==='required')item.purpose='reference'; // derived from the new chat's file selection
    tokens.set(ref.token,item);
  }
  if(step?.result?.native&&step.result.next){
    // Keep the editable candidate and verification inputs. Session IDs,
    // model replies, history, approvals and old checks belong to the source.
    const {action,scope,generation,version,revision,choice,base,request}=step;
    const {next,proof,nextScope,previewBase,compare,drawings,sounds,changes,affected,replacesScene,warnings}=step.result;
    steps.push({action,scope,generation,version,revision,choice,base,request,number:1,brief:text,
      result:{native:true,next,proof,nextScope,previewBase,compare,drawings,sounds,changes,affected,replacesScene,warnings,
        scope:step.result.scope,checked:false,revalidated:true}});
  }
  const scope=steps[0]?.result.nextScope??steps[0]?.scope;
  const targets=scope?(scope.kind==='selection'?scope.ids:scope.targets):selection;
  return {text,tokens,files:[...message?.files??[]],selection:[...targets??[]],
    steps,versionNumber:steps.length,fromProject:{withheld:!!message?.withheld,temporary:!!message?.temporary,
      unlinked:!!step?.result?.next&&!steps.length}};
}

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
  for(const item of updateLibrary.components())
    list.push({type:'component',name:item.name,id:item.key,detail:item.key,ids:item.rows.map(n=>n.id)});
  return list;
}

export function referenceScope(base,refs,ctx){
  refs=refs.filter(r=>!r.referenceOnly);
  const shots=refs.filter(r=>r.type==='shot');
  if(shots.length>1)throw Error(ui('一次只能引用一个镜头','Reference one shot at a time'));
  const range=shots[0]??(base.kind==='range'?base:base.kind==='shot'&&ctx?
    shotAt(ctx.scene,ctx.read().draft,ctx.read().frame):null);
  const ids=[...new Set(refs.flatMap(r=>{
    if(r.type==='layer')return [r.id];
    if(r.type!=='component')return [];
    const rows=ctx?.updateLibrary.components().find(t=>t.key===r.id)?.rows;
    if(!rows)return r.ids;
    const visible=rows.filter(n=>!range||n.cutIn<range.to&&n.cutOut>range.from);
    if(!visible.length)throw Error(ui('所选时段没有该组件实例','No instances in range'));
    return visible.map(n=>n.id);
  }))];
  if(shots.length){
    const {from,to}=shots[0];
    const targets=ids.length?ids:base.kind==='selection'?base.ids:base.targets;
    return {kind:'range',from,to,...(targets?.length?{targets}:{})};
  }
  if(!ids.length)return base;
  return ['range','shot'].includes(base.kind)?{...base,targets:ids}:{kind:'selection',ids};
}

// Mentions used for comparison stay readable. Check the expanded scope as
// well, since selecting a group authorizes changes to its descendants.
export function checkReferences(refs,scope,graph){
  const ids=new Set(scope.ids);
  for(const ref of refs)if(ref.referenceOnly){
    const excluded=new Set(ref.type==='component'?ref.ids:[ref.id]);
    if(scope.kind==='all'||graph.all.some(n=>ids.has(n.id)&&
      (excluded.has(n.id)||graph.ancestors(n).some(p=>excluded.has(p.id)))))
      throw Error(ui('请选中修改目标，并将仅参考的对象移出修改范围。','Select edit targets outside the reference layers.'));
  }
}

export function referencePicker(ctx,prompt,tokens){
  const labels={layer:ui('图层','Layer'),asset:ui('素材','Media'),shot:ui('镜头','Shot'),component:ui('组件','Part')};
  const menu=el('div','aiMentions');
  menu.id='aiMentions';menu.hidden=true;
  menu.setAttribute('role','listbox');
  menu.ariaLabel=ui('可用引用','Available references');
  prompt.setAttribute('aria-autocomplete','list');
  prompt.setAttribute('aria-controls',menu.id);
  const refs=(text=prompt.value)=>[...tokens].filter(([token])=>text.includes(token)).map(([token,r])=>({...r,token}));
  function remove(token){
    const {value,selectionStart,selectionEnd,selectionDirection}=prompt;
    let from=selectionStart,to=selectionEnd;
    // Each chip covers all occurrences. Count only the removed characters
    // before each endpoint, even when it falls inside a mention.
    const before=distance=>Math.min(token.length,Math.max(0,distance));
    const next=value.replaceAll(token,(_,index)=>{
      from-=before(selectionStart-index);
      to-=before(selectionEnd-index);
      return '';
    });
    if(next===value)return;
    prompt.value=next;
    prompt.setSelectionRange(from,to,selectionDirection);
    prompt.focus();
    prompt.dispatchEvent(new Event('input'));
  }
  let query,index=0,options=[],matches=[];
  function hide(){
    if(!query)return;
    query=undefined;matches=[];options=[];
    menu.hidden=true;menu.replaceChildren();
    prompt.removeAttribute('aria-activedescendant');
  }
  // Moving a caret need not fire input, and selectionchange may arrive after
  // the next click. Check again before using the old replacement range.
  function current(){
    return query&&!prompt.disabled&&prompt.selectionStart===query.end&&prompt.selectionEnd===query.end&&
      prompt.value===query.text;
  }
  function moved(){if(query&&!current())hide();}
  function highlight(){
    [...menu.children].forEach((n,i)=>n.setAttribute('aria-selected',i===index));
    const item=menu.children[index];
    if(item){
      prompt.setAttribute('aria-activedescendant',item.id);
      item.scrollIntoView({block:'nearest'});
    }
  }
  function choose(r,start=prompt.selectionStart){
    const name=r.name.replace(/[【】\n]/g,' ');
    let token='@【'+labels[r.type]+' · '+name+'】';
    if(tokens.has(token)&&tokens.get(token).detail!==r.detail)token=token.slice(0,-1)+' · '+r.detail+'】';
    const previous=tokens.get(token);
    if(r.type==='asset'&&previous?.purpose&&prompt.value.includes(token))r={...r,purpose:previous.purpose};
    tokens.set(token,r);
    prompt.setRangeText(token+' ',start,prompt.selectionEnd,'end');
    hide();prompt.focus();prompt.dispatchEvent(new Event('input'));
  }
  function insert(items){
    if(prompt.disabled||prompt.closest('[inert]'))return;
    const available=catalog(ctx);
    for(const item of items){
      const r=available.find(t=>t.type===item.type&&t.detail===item.key);
      if(r)choose(r);
    }
  }
  prompt.addEventListener('resources',e=>insert(e.detail));
  prompt.addEventListener('dragover',e=>{
    if(e.dataTransfer.types.includes(resourceType)){e.preventDefault();e.dataTransfer.dropEffect='copy';}
  });
  prompt.addEventListener('drop',e=>{
    if(e.dataTransfer.types.includes(resourceType)){e.preventDefault();insert(readResources(e.dataTransfer));}
  });
  function search(){
    const prefix=prompt.value.slice(0,prompt.selectionStart);
    const match=prefix.match(/@([^@\n【】]*)$/);
    if(!match||prompt.disabled||prompt.selectionEnd!==prefix.length){hide();return;}
    query={text:prompt.value,start:prefix.length-match[0].length,end:prefix.length};
    const q=match[1].trim().toLowerCase();
    matches=catalog(ctx).filter(r=>
      [labels[r.type],r.name,r.detail].some(t=>t.toLowerCase().includes(q)));
    options=[];index=0;menu.replaceChildren();
    showMore();
    if(!options.length)return hide();
    menu.hidden=false;highlight();
  }
  function showMore(){
    const origin=query;
    menu.querySelector('[data-more]')?.remove();
    const page=matches.slice(options.length,options.length+40);
    options.push(...page);
    for(const r of page){
      const item=button('',()=>{
        if(query!==origin)return;
        if(!current())return hide();
        choose(r,origin.start);
      });
      item.id='aiMention'+menu.childElementCount;item.setAttribute('role','option');
      item.append(el('span','',labels[r.type]),el('strong','',r.name),el('small','',r.detail));
      item.onmousedown=e=>e.preventDefault();
      menu.append(item);
    }
    if(options.length<matches.length){
      const more=button(ui('显示更多','Show more')+' · '+options.length+'/'+matches.length,()=>{
        if(origin===query&&current())showMore();
      });
      more.dataset.more='';more.onmousedown=e=>e.preventDefault();
      menu.append(more);
    }
  }
  prompt.addEventListener('keydown',e=>{
    if(menu.hidden||imeKey(e)||e.defaultPrevented||e.metaKey||e.ctrlKey)return;
    if(!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key))return;
    if(e.shiftKey&&e.key!=='Escape'){hide();return;}
    e.preventDefault();
    if(e.key==='Escape'||!current())hide();
    else if(e.key==='Enter')choose(options[index],query.start);
    else {
      if(e.key==='ArrowDown'&&index===options.length-1&&options.length<matches.length)showMore();
      index=(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;highlight();}
  });
  for(const event of ['selectionchange','keyup','pointerup'])prompt.addEventListener(event,moved);
  prompt.addEventListener('blur',hide);
  prompt.addEventListener('compositionstart',hide);
  prompt.addEventListener('compositionend',search);
  prompt.addEventListener('input',e=>{if(!e.isComposing)search();});
  function valid(text=prompt.value){
    const chosen=refs(text);
    const available=catalog(ctx);
    for(const r of chosen){
      const current=available.find(t=>t.type===r.type&&t.detail===r.detail);
      if(!current)throw Error(ui('引用已失效，请重新选择','Choose the reference again')+' '+r.token);
      Object.assign(r,current);
    }
    if((text.match(/@【[^】]*】/g)??[]).some(token=>!tokens.has(token)))
      throw Error(ui('请从列表重新选择引用','Select references from the list'));
    return chosen;
  }
  return {menu,refs,valid,hide,remove};
}
