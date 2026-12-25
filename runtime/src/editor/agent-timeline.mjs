import {ui} from '../../../src/language.mjs';
import {button,dropdown,el} from './forms.mjs';

// Only render public conversation fields. Protocol payloads, permissions and
// transient previews must never enter a project or a shared conversation log.
export function exchange(record,signal){
  const node=el('section','agentExchange');
  if(record.title)node.append(el('strong','',record.title));
  if(record.detail)node.append(el('div','agentPrompt',record.detail));
  const reply=()=>node.append(el('div','agentReply',record.reply??ui('已取消','Cancelled')));
  if(!signal){reply();return {node};}
  const answer=new Promise(resolve=>{
    const field=record.choices?.length?dropdown(record.choices):el('textarea');
    field.setAttribute('aria-label',record.title||ui('回复','Reply'));
    const actions=el('div','agentReplyActions');
    const finish=value=>{
      signal.removeEventListener('abort',cancel);
      field.remove();actions.remove();
      record.reply=value;
      reply();resolve(value);
    };
    const cancel=()=>finish(null);
    const send=button(ui('回复','Reply'),()=>finish(field.value),'primary');
    field.oninput=()=>{send.disabled=!field.value.trim();};
    field.oninput();
    field.onkeydown=e=>{
      e.stopPropagation();
      if(!e.isComposing&&e.key==='Enter'&&!e.shiftKey&&field.tagName==='TEXTAREA'){
        e.preventDefault();if(!send.disabled)send.click();
      }
    };
    actions.append(button(ui('取消','Cancel'),cancel),send);
    node.append(field,actions);
    signal.addEventListener('abort',cancel,{once:true});
    queueMicrotask(()=>{if(field.isConnected)field.focus({preventScroll:true});});
  });
  return {node,answer};
}

export function appendActivity(container,e,label){
  if(!label||['receiving','request','preparing','nativeUsage'].includes(e.phase))return;
  const last=container.lastElementChild;
  if(e.phase==='tool'||e.phase==='nativeToolEnd'||e.phase==='toolFinished'){
    const finished=e.phase!=='tool';
    let group=last?.matches('.agentTools')?last:null;
    if(!group){
      group=el('details','agentTools');
      group.append(el('summary'));
      container.append(group);
    }
    const key=JSON.stringify([e.source,e.call,e.tool]);
    const existing=finished&&[...group.children].find(n=>n.dataset.pending===key);
    const row=existing||el('div','agentTool');
    if(!existing)group.append(row);
    if(finished)delete row.dataset.pending;
    else row.dataset.pending=key;
    row.textContent=finished?label:e.tool||label;
    row.classList.toggle('agentError',finished&&e.status!=='returned');
    if(row.classList.contains('agentError'))group.open=true;
    if(group.childElementCount>61)group.children[1].remove();
    const count=group.childElementCount-1;
    group.firstChild.textContent=(count>1?ui(count+' 次调用 · ',count+' calls · '):'')+
      (finished?label:label.includes(e.tool)?label:label+' · '+(e.tool||''));
  }else{
    if(last?.textContent===label)return;
    const prose=['commentary','brief','verified','retry'].includes(e.phase);
    const line=el('p',prose?'aiComment':e.phase==='reasoning'?'aiStep agentThinking':'aiStep',label);
    container.append(line);
  }
  if(container.childElementCount>60)container.firstChild.remove();
}

export function snapshotActivity(events){
  return [...events.children].map(n=>n.cloneNode(true));
}
export function pastActivity(lines){
  const block=el('details','aiTrace'),body=el('div');
  body.append(...lines.map(n=>n.cloneNode(true)));
  block.append(el('summary','',ui('查看之前的进度','Earlier activity')),body);
  block.open=!!body.querySelector('.aiComment,.agentError');
  return block;
}
