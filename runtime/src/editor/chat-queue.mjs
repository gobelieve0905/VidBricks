import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';

// Waiting turns belong to this conversation, distinct from native in-flight messages.
// Each entry captures its own selection, media and frame when queued.
export function chatQueue({store,prompt,lifetime,snapshot,clear,send,steer,canSteer,steerMode,busy,warn,waiting}){
  const items=store.queue??=[];
  const list=el('div','aiQueue'),actions=el('div','queueActions');
  const enqueue=button(ui('排队发送','Queue'),()=>{
    if(waiting()||!busy())return;
    if(!prompt.value.trim()){prompt.focus();return;}
    items.push(snapshot());clear();draw();prompt.focus();
  });
  enqueue.id='aiQueueSend';
  const now=button(ui('追加到本轮','Add now'),async()=>{
    if(!canSteer())return;
    const entry=snapshot();
    if(!entry.text.trim())return prompt.focus();
    if(entry.attachment||entry.files.length||/@【/.test(entry.text)){
      warn(ui('立即补充只支持文字。带引用的消息请排队发送。','Queue messages with attachments or references.'));return;
    }
    await steer(entry.text);
  });
  now.id='aiSend';
  actions.append(enqueue,now);
  enqueue.title=ui('本轮完成后发送（回车）','Send after this turn (Enter)');
  function sync(){
    const mode=steerMode(),session=mode==='session';
    now.hidden=!mode;
    now.textContent=session?ui('追加到会话','Add to chat'):ui('追加到本轮','Add now');
    now.disabled=!canSteer();
    now.title=now.disabled?ui('当前无法追加，可排队发送','Unavailable now. You can queue a message.'):
      session?ui('现在发给客户端，由它决定何时处理','Send now. The client decides when to process it.'):
        ui('让 Agent 在这次任务中处理补充要求','Update the current task');
  }
  sync();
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
    sync();
    if(!ok){draw();return;}
    // Let the outgoing request release its editor controls before the next one.
    setTimeout(()=>{if(!lifetime.aborted)void drain();},0);
  }
  draw();
  return {list,actions,enqueue,sync,draw,finish};
}
