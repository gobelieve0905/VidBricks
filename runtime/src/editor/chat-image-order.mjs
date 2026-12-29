import {ui} from '../../../src/language.mjs';
import {el} from './forms.mjs';

// Each select keeps just the current position at rest. Even a long draft
// only creates the full set of destinations for the active control.
function positions(control,all){
  const n=control.dataset.position;
  const options=all?Array.from(control.closest('ol').children,(_,i)=>new Option(String(i+1))):[new Option(n)];
  control.replaceChildren(...options);control.value=n;
}

export function imageOrder(list,composer,lifetime,change){
  const status=el('span','imageOrderStatus');
  status.role='status';composer.append(status);
  const index=item=>Array.prototype.indexOf.call(list.children,item);
  let source,marker,timer;
  function clear(){
    if(marker)delete marker.dataset.drop;
    marker=null;
  }
  function end(){
    clear();
    source?.classList.remove('moving');source=null;
  }
  function reset(){
    clearTimeout(timer);status.textContent='';end();
  }
  lifetime.addEventListener('abort',reset,{once:true});
  function number(rows){
    for(const [i,row] of rows.entries()){
      const item=list.children[i],view=item.firstElementChild,remove=item.querySelector('[data-remove-image]');
      const name=(i+1)+' · '+row.name;
      view.ariaLabel=item.classList.contains('invalid')?ui('无法读取 · ','Cannot read · ')+name:ui('预览 ','Preview ')+name;
      remove.ariaLabel=remove.title=ui('移除 ','Remove ')+name;
      const control=item.querySelector('select');
      if(!control){view.title=view.ariaLabel;continue;}
      view.title=view.ariaLabel+ui(' · 拖动或按 Shift + 左右键调整顺序',' · Drag or press Shift + ← / → to reorder');
      control.title=control.ariaLabel=ui('调整图片顺序 · ','Change image position · ')+name;
      control.dataset.position=String(i+1);
      if(control.options.length===rows.length)control.value=String(i+1);
      else positions(control,false);
    }
  }
  function move(item,to,focus){
    const from=index(item);
    if(from<0||to<0||to>=list.children.length||to===from)return;
    const rows=change(from,to);
    if(!rows)return;
    const before=list.children[to+(from<to?1:0)]??null;
    if(list.moveBefore)list.moveBefore(item,before);
    else list.insertBefore(item,before);
    number(rows);
    item.scrollIntoView({block:'nearest',inline:'nearest'});
    focus.focus({preventScroll:true});
    const message=rows[to].name+ui(' 已移至第 ',' moved to position ')+(to+1)+' / '+rows.length;
    clearTimeout(timer);status.textContent='';
    timer=setTimeout(()=>{status.textContent=message;},300);
  }
  function enable(item,view){
    const select=el('select');
    select.onpointerdown=select.onfocus=()=>{if(select.options.length===1)positions(select,true);};
    select.onblur=()=>positions(select,false);
    select.onchange=()=>move(item,Number(select.value)-1,select);
    item.append(select);
    view.setAttribute('aria-keyshortcuts','Shift+ArrowLeft Shift+ArrowRight');
    view.onkeydown=e=>{
      if(!e.shiftKey||e.metaKey||e.ctrlKey||e.altKey||e.isComposing||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      move(item,Number(select.dataset.position)-1+(e.key==='ArrowLeft'?-1:1),view);
    };
    view.draggable=true;
    view.ondragstart=e=>{
      // No image URL, filename or file contents in the system drag payload.
      e.dataTransfer.clearData();e.dataTransfer.setData('application/x-vidbricks-image-order','move');
      e.dataTransfer.effectAllowed='move';
      source=item;item.classList.add('moving');
    };
    view.ondragend=end;
  }
  list.ondragleave=e=>{if(!list.contains(e.relatedTarget))clear();};
  list.ondragover=list.ondrop=e=>{
    if(!source||source.parentNode!==list)return;
    e.preventDefault();e.dataTransfer.dropEffect='move';
    const x=e.clientX-list.getBoundingClientRect().left+list.scrollLeft;
    const from=index(source);
    let to=0;
    for(const item of list.children)if(item!==source&&x>=item.offsetLeft+item.offsetWidth/2)to++;
    clear();
    if(e.type==='drop'){
      const item=source;end();move(item,to,item.firstElementChild);
    }else if(to!==from){
      marker=list.children[to];marker.dataset.drop=to<from?'before':'after';
    }
  };
  return {enable,number,reset};
}
