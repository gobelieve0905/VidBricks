import {ui} from '../../../src/language.mjs';
import {answerField,button,el} from './forms.mjs';

// Render a small Markdown subset with text nodes only. Raw HTML, links and
// command output must never create active content in the editor.
export function prose(node,text){
  let block;
  for(const [i,line] of String(text).split('\n').entries()){
    if(/^\s*```/.test(line)){
      if(block)block=null;
      else{block=el('pre','agentCode');node.append(block);}
      continue;
    }
    if(block){block.append(line+'\n');continue;}
    if(i&&node.lastChild?.tagName!=='PRE')node.append('\n');
    const heading=/^#{1,6}\s+/.test(line);
    const target=heading?el('strong'):node;
    if(heading)node.append(target);
    const copy=line.replace(/^#{1,6}\s+/,'').replace(/^(\s*)[-*]\s+/,'$1• ');
    let at=0;
    for(const m of copy.matchAll(/`([^`]+)`|\*\*(.+?)\*\*/g)){
      target.append(copy.slice(at,m.index),el(m[1]?'code':'strong','',m[1]||m[2]));
      at=m.index+m[0].length;
    }
    target.append(copy.slice(at));
  }
  return node;
}

// Only the display summary stays in memory. Drop arguments, option IDs,
// permission details and form contents when the request settles.
export function questionRecord(q){
  const {kind,title,detail,choices,descriptions,multiple,allowOther,placeholder,prefill,fields,pages,ordinary,scope,decisions}=q;
  return {kind,title,detail,choices,descriptions,multiple,allowOther,placeholder,prefill,fields,pages,ordinary,scope,decisions};
}
const display=value=>Array.isArray(value)?value.join(ui('、',', ')):value;
function summary(node,record){
  node.replaceChildren();
  if(record.title)node.append(el('strong','',record.title));
  if(record.detail)node.append(el('div','agentPrompt',record.detail));
  if(record.results){
    for(const [label,answer] of record.results)node.append(el('div','agentPrompt',label),el('div','agentReply',answer));
  }else node.append(el('div','agentReply',record.reply??ui('已取消','Cancelled')));
}
function decisionLabel(kind){
  return ({allow_session:ui('本会话允许','Allow for session'),allow_turn:ui('允许本轮','Allow for turn'),
    stop_turn:ui('拒绝并停止本轮','Decline and stop turn'),allow_once:ui('允许本次','Allow once'),reject_once:ui('拒绝本次','Decline once'),
    allow_always:ui('允许并记住','Allow and remember'),reject_always:ui('拒绝并记住','Decline and remember')})[kind]??ui('取消','Cancel');
}
function confirmCard(node,q,actions,finish,cancel){
  const yes=q.ordinary?ui('确认','Confirm'):q.scope==='turn'?ui('允许本轮','Allow for this turn'):ui('允许本次','Allow once');
  const no=q.ordinary?ui('取消','Cancel'):ui('拒绝','Decline');
  node.classList.add('agentConfirm');
  node.append(el('div','questionHeading',q.ordinary?ui('请确认','Confirm'):ui('权限请求','Permission request')),
    el('strong','',q.title||'Agent'));
  if(q.detail&&q.detail!==q.title)node.append(el('div','agentPrompt',q.detail));
  if(q.decisions){
    const list=el('div','permissionDecisions');
    if(q.decisions.some(d=>d.kind==='allow_session'))
      node.append(el('small','',ui('选择「本会话允许」后，同类操作在当前会话中可直接执行。','Session approval also covers matching operations in this chat.')));
    if(q.decisions.some(d=>d.kind.endsWith('_always')))
      node.append(el('small','',ui('选择「记住」后，原生客户端会保存这项决定。','Remembered decisions are saved by the native client.')));
    for(const d of q.decisions){
      const label=decisionLabel(d.kind);
      const choice=button(label,()=>finish(d.id,label),d.kind==='allow_once'?'primary':'');
      if(d.label)choice.append(el('small','',d.label));
      list.append(choice);
    }
    node.append(list);
    if(!q.decisions.some(d=>d.kind==='stop_turn'))actions.append(button(ui('取消','Cancel'),cancel));
  }else actions.append(button(no,()=>finish(false,q.ordinary?no:ui('已拒绝','Declined'))),
    button(yes,()=>finish(true,yes),'primary'));
  node.append(actions);
}

export function exchange(record,signal){
  const node=el('section','agentExchange');
  if(!signal){summary(node,record);return {node};}
  const answer=new Promise(resolve=>{
    const actions=el('div','agentReplyActions');
    let done=false,index=0;
    const finish=(value,label)=>{
      if(done)return;
      done=true;
      signal.removeEventListener('abort',cancel);
      if(record.pages&&value)record.results=record.pages.map((p,i)=>[p.detail||p.title,display(value[i])]);
      record.reply=label??(record.fields?(value==null?ui('已取消','Cancelled'):value?ui('已提交表单','Form sent'):ui('已拒绝','Declined')):display(value));
      if(record.kind==='confirm')delete record.detail;
      for(const key of ['decisions','fields','prefill','pages','choices','descriptions'])delete record[key];
      node.classList.remove('agentConfirm');
      summary(node,record);resolve(value);
    };
    const cancel=()=>finish(null);
    if(signal.aborted)return cancel();
    signal.addEventListener('abort',cancel,{once:true});
    if(record.kind==='confirm')return confirmCard(node,record,actions,finish,cancel);
    const pages=record.pages??[record],fields=pages.map(answerField);
    const review=el('div','questionReview'),body=el('div','questionBody');
    const back=button(ui('上一步','Back'),()=>show(index-1));
    const send=button('',()=>{
      if(record.pages&&index<pages.length)return show(index+1);
      finish(record.pages?fields.map(f=>f.value):fields[0].value);
    },'primary');
    if(record.fields)actions.append(button(ui('拒绝','Decline'),()=>finish('')));
    actions.append(button(ui('取消','Cancel'),cancel,'questionCancel'),back,send);
    node.append(body,actions);
    function show(i){
      index=i;
      const page=pages[i],field=fields[i];
      body.replaceChildren();back.hidden=!i;
      send.disabled=false;
      if(!page){
        body.append(el('strong','',ui('核对回答','Review answers')),el('small','',ui('点击任一回答即可修改','Select an answer to edit it')),review);
        review.replaceChildren();
        pages.forEach((p,j)=>{
          const row=button('',()=>show(j));
          row.append(el('small','',p.detail||p.title),el('span','',display(fields[j].value)));
          row.title=ui('点击修改','Edit answer');
          review.append(row);
        });
        send.textContent=ui('确认提交','Submit');
      }else{
        if(record.pages)body.append(el('div','questionHeading',[ui('问题 ','Question ')+(i+1)+' / '+pages.length,page.title].filter(Boolean).join('  ·  ')));
        else if(page.title)body.append(el('strong','',page.title));
        if(page.detail&&(!page.title||page.detail!==page.title))body.append(el('div','agentPrompt',page.detail));
        field.setAttribute('aria-label',page.title||page.detail||ui('回复','Reply'));
        body.append(field);
        send.textContent=record.pages?i===pages.length-1?ui('核对回答','Review'):ui('下一步','Next'):ui('回复','Reply');
        field.oninput=()=>{
          const v=field.value;
          send.disabled=Array.isArray(v)?!v.length:!v.trim();
        };
        field.oninput();
        field.onkeydown=e=>{
          e.stopPropagation();
          if(page.prefill===undefined&&!e.isComposing&&e.key==='Enter'&&!e.shiftKey&&field.tagName==='TEXTAREA'){
            e.preventDefault();if(!send.disabled)send.click();
          }
        };
      }
      queueMicrotask(()=>{
        if(!node.isConnected||done)return;
        (field?.querySelector('input:checked,input,select,textarea')??field??review.firstChild)?.focus({preventScroll:true});
        node.scrollIntoView({block:'nearest'});
      });
    }
    show(0);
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
    const comment=['commentary','brief','verified','retry'].includes(e.phase);
    const line=comment?prose(el('div','aiComment'),label):el('p',e.phase==='reasoning'?'aiStep agentThinking':'aiStep',label);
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
