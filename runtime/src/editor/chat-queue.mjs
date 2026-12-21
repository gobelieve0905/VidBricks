import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';
import {icon} from './icons.mjs';

// Waiting turns belong to this conversation, distinct from native in-flight messages.
// Each entry captures its own selection, media and frame when queued.
export function chatQueue({store,prompt,lifetime,snapshot,clear,send,steer,busy,warn,waiting}){
  const items=store.queue??=[];
  const list=el('div','aiQueue'),actions=el('div','queueActions');
  const menu=el('div','queueMenu');
  const enqueue=button(ui('排队发送','Queue'),()=>{
    if(waiting()||!busy())return;
    if(!prompt.value.trim()){prompt.focus();return;}
    items.push(snapshot());clear();draw();prompt.focus();close();
  },'primary');
  enqueue.id='aiQueueSend';
  const more=button('',()=>{menu.hidden=!menu.hidden;more.ariaExpanded=String(!menu.hidden);});
  more.id='aiSendOptions';more.title=more.ariaLabel=ui('发送方式','Send options');
  more.innerHTML=icon('down',14)||'⌄';
  const now=button(ui('立即补充本轮','Update current task'),async()=>{
    close();
    const entry=snapshot();
    if(!entry.text.trim())return prompt.focus();
    if(entry.attachment||entry.files.length||/@【/.test(entry.text)){
      warn(ui('立即补充只支持文字。带引用的消息请排队发送。','Queue messages with attachments or references.'));return;
    }
    await steer(entry.text);
  });
  now.id='aiSend';
  menu.append(now);
  actions.append(enqueue,more,menu);
  function close(){menu.hidden=true;more.ariaExpanded='false';}
  close();
  document.addEventListener('pointerdown',e=>{if(!actions.contains(e.target))close();},{signal:lifetime});
  actions.onkeydown=e=>{if(e.key==='Escape'){close();prompt.focus();}};
  let starting=false;
  function draw(){
    list.replaceChildren();list.hidden=!items.length;
    for(const [i,item] of items.entries()){
      const line=el('div','queueRow');
      const text=el('span','',item.text);text.title=item.text;
      const remove=button('×',()=>{items.splice(i,1);draw();});
      remove.title=remove.ariaLabel=ui('从队列移除','Remove from queue');
      line.append(el('small','',ui('待发送 ','Queued ')+(i+1)),text,remove);
      list.append(line);
    }
    if(items.length&&!busy()&&!starting&&!waiting())list.append(button(ui('继续队列','Resume queue'),drain));
  }
  async function drain(){
    if(starting||busy()||waiting()||lifetime.aborted||!items.length)return;
    starting=true;
    const entry=items.shift();
    const turn={...entry,preserve:true};
    draw();
    try{
      await send(turn);
    }catch(error){warn(error);}
    finally{
      // A rejected reference or cancelled question has not started a turn.
      if(!turn.handled)items.unshift(entry);
      starting=false;draw();
    }
  }
  function finish(ok){
    close();
    if(!ok){draw();return;}
    // Let the outgoing request release its editor controls before the next one.
    setTimeout(()=>{if(!lifetime.aborted)void drain();},0);
  }
  draw();
  return {list,actions,enqueue,close,draw,finish};
}
