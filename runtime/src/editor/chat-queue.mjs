import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';

export function inlineImageOption(owner,refresh){
  const required=!!owner.requireInline;
  const inline=button(required?ui('必须随正文发送','Inline required'):ui('附图可选','Inline optional'),()=>{
    owner.requireInline=!required;
    refresh();
  });
  inline.ariaPressed=String(required);
  inline.title=ui('要求随正文发送时，客户端不支持图片或能力未确认将暂停发送。',
    'Require inline images to pause sending if image input is unsupported or unconfirmed.');
  inline.dataset.inlineImage='';return inline;
}

// Waiting turns belong to this conversation, distinct from native in-flight messages.
// Each entry captures its own selection, media and frame when queued.
export function chatQueue({store,prompt,lifetime,snapshot,clear,send,steer,canSteer,steerMode,busy,warn,waiting,rebase}){
  const items=store.queue??=[];
  const list=el('div','aiQueue'),actions=el('div','queueActions');
  const enqueue=button(ui('排队发送','Queue'),()=>{
    if(waiting()||!busy())return;
    if(!prompt.value.trim()&&!store.chatImages?.length&&!store.attachment){prompt.focus();return;}
    try{items.push(snapshot());}catch(error){warn(error);return;}
    clear();draw();prompt.focus();
  });
  enqueue.id='aiQueueSend';
  const now=button(ui('追加到本轮','Add now'),async()=>{
    if(!canSteer())return;
    let entry;
    try{entry=snapshot();}catch(error){warn(error);return;}
    if(entry.targetChanged){
      warn(ui('目标已变更，请排队发送。','New target. Queue this message.'));return;
    }
    if(entry.attachment||entry.chatImages?.length||entry.files.length||/@【/.test(entry.text)){
      warn(ui('立即补充只支持文字。带引用的消息请排队发送。','Queue messages with attachments or references.'));return;
    }
    if(!entry.text.trim())return prompt.focus();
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
  const blocked=item=>item.parent&&!item.parent.ready;
  const resume=()=>void drain(true);
  function draw(){
    list.replaceChildren();list.hidden=!items.length;
    for(const [i,item] of items.entries()){
      const line=el('div','queueRow');
      const scope=item.parent?.ready?item.parent.scope:item.scope;
      const range=scope?.kind==='range'?ui('帧 ','Frames ')+scope.from+'–'+(scope.to-1):'';
      const layers=(scope?.ids??scope?.targets??[]).join(', ');
      const count=(item.chatImages?.length??0)+(item.attachment?1:0);
      const text=el('span','',[count&&ui(count+' 张图',count+' image(s)'),item.text].filter(Boolean).join(' · '));
      text.title=[text.textContent,layers,range,...(item.chatImages??[]).map(row=>row.name)].filter(Boolean).join(' · ');
      const remove=button('×',()=>{items.splice(i,1);draw();});
      remove.title=remove.ariaLabel=ui('从队列移除','Remove from queue');
      const state=item.failed?ui('未完成','Unfinished'):!busy()&&blocked(item)?ui('等待可编辑稿','Needs draft'):ui('待发送 ','Queued ')+(i+1);
      line.append(el('small','',state),text);
      if(!busy()&&!starting){
        const edit=button(ui('编辑','Edit'),()=>{
          const input=el('textarea');input.value=item.text;
          input.ariaLabel=ui('修改排队消息','Edit queued message');
          const done=button(ui('保存','Save'),()=>{
            if(!input.value.trim()&&!count)return;
            item.text=input.value;draw();
          });
          line.replaceChildren(input,done,button(ui('取消','Cancel'),draw));input.focus();
        });
        line.append(edit);
        if(count)line.append(inlineImageOption(item,draw));
      }
      line.append(remove);list.append(line);
    }
    const head=items[0];
    if(!head||busy()||starting||waiting())return;
    if(head.failed)list.append(el('small','',head.error||ui('请核对是否已执行，重试将重新发送。','Check execution before resending.')));
    const label=blocked(head)||head.stale?ui('按当前稿和原范围发送','Send on current draft with saved scope'):
      head.failed?ui('重试','Retry'):ui('继续队列','Resume queue');
    list.append(button(label,resume));
  }
  async function drain(manual=false){
    if(starting||busy()||waiting()||lifetime.aborted||!items.length)return;
    // Never replay a failed or uncertain send just because a later turn finished.
    if(items[0].failed&&!manual){draw();return;}
    let index=0;
    if(blocked(items[0])){
      if(manual)rebase(items[0]);
      else index=items.findIndex(item=>!item.failed&&!blocked(item));
      if(index<0){draw();return;}
    }
    starting=true;
    const [entry]=items.splice(index,1);
    if(manual&&entry.stale)rebase(entry);
    const turn={...entry,preserve:true};
    draw();
    try{
      await send(turn);
    }catch(error){
      entry.error=error.message;entry.stale=turn.stale;warn(error);
    }finally{
      if(!turn.completed){
        entry.failed=true;
        entry.scope=turn.scope;
        if(turn.handled)delete entry.error;
        items.splice(index,0,entry);
      }
      starting=false;draw();
    }
  }
  function finish(ok){
    sync();
    if(!ok){draw();return;}
    setTimeout(()=>{if(!lifetime.aborted)void drain();},0);
  }
  draw();
  return {list,actions,enqueue,sync,draw,finish};
}
