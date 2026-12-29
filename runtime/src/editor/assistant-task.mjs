import {directives} from '../turn-directives.mjs';
import {briefRows} from './assistant-ideas.mjs';
import {ui} from '../../../src/language.mjs';
import {button,el,modal} from './forms.mjs';

// Preserve both texts verbatim. Only add a line break when neither side
// already supplies one. Never interpret a selection as consent to replace it.
export function offerText(draft,text,lifetime,apply){
  if(!draft||draft===text)return apply(text);
  const label=ui('复用文字','Reuse text');
  const {dialog,main,footer,show}=modal('aiDraftReuse',label,'text');
  dialog.ariaLabel=label;
  main.append(el('strong','',ui('当前草稿','Current draft')),el('div','',draft),
    el('strong','',ui('要复用的文字','Text to reuse')),el('div','',text));
  const close=()=>dialog.close();
  const cancel=button(ui('取消','Cancel'),close);
  cancel.autofocus=true;
  footer.append(cancel,
    button(ui('替换文字','Replace text'),()=>dialog.close('replace'),'replace'),
    button(ui('追加到末尾','Append'),()=>dialog.close('append'),'primary append'));
  lifetime.addEventListener('abort',close,{once:true});
  dialog.addEventListener('close',()=>{
    lifetime.removeEventListener('abort',close);
    if(lifetime.aborted)return;
    if(dialog.returnValue==='replace')apply(text);
    if(dialog.returnValue==='append')apply(draft+(draft.endsWith('\n')||text.startsWith('\n')?'':'\n')+text);
  },{once:true});
  show();
}

export function taskSummary({prompt,read,scene,writePrompt,target}){
  const task=el('details','taskScope');
  const taskTitle=el('summary'),taskBody=el('small');
  const clauses=el('div','briefRows');
  task.append(taskTitle,taskBody,clauses);
  let removed;
  let clausesText,clausesOpen,clausesRemoved;
  function restore(event){
    if(!event.currentTarget.isConnected||!removed||removed.after!==prompt.value||prompt.disabled)return;
    const {text,selection}=removed;
    removed=undefined;
    writePrompt(text);
    prompt.focus();prompt.setSelectionRange(...selection);
  }
  function removeRow(text,rows,index){
    if(text!==prompt.value||prompt.disabled)return;
    const row=rows[index],prev=rows[index-1],next=rows[index+1];
    // Keep paragraph breaks over an adjacent comma. For the final item
    // remove the separator before it, keeping any final punctuation.
    let from=row.start,to=next?.start;
    if(prev&&(!next||/[\r\n]/.test(text.slice(row.end,next.start)))){
      from=prev.end;to=row.end;
      if(text[from]==='。'&&text[to]!=='。')from++;
    }
    const selection=[prompt.selectionStart,prompt.selectionEnd,prompt.selectionDirection];
    const shift=p=>Math.min(p,from)+Math.max(0,p-to);
    removed={text,selection,after:text.slice(0,from)+text.slice(to)};
    writePrompt(removed.after);
    prompt.focus();prompt.setSelectionRange(shift(selection[0]),shift(selection[1]),selection[2]);
  }
  function showClauses(){
    if(removed?.after!==prompt.value)removed=undefined;
    const open=task.open,text=prompt.value;
    if(!open){
      if(clauses.childElementCount)clauses.replaceChildren();
      clausesText=text;clausesOpen=open;clausesRemoved=removed;
      return;
    }
    if(clausesText===text&&clausesOpen===open&&clausesRemoved===removed)return;
    clauses.replaceChildren();
    clausesText=text;clausesOpen=open;clausesRemoved=removed;
    const rows=briefRows(text);
    if(removed)clauses.append(button(ui('撤销移除','Undo removal'),restore,'undoBriefRemoval'));
    if(rows.length<2)return;
    for(const [index,row] of rows.entries()){
      const line=el('div');
      const change=button('#'+row.number+' · '+row.value,()=>{
        if(text!==prompt.value||!line.isConnected)return;
        prompt.focus();prompt.setSelectionRange(row.start,row.end);
      });
      change.title=ui('在输入框中修改对象或范围','Edit target or range in the brief');
      const remove=button(ui('移除','Remove'),()=>{if(line.isConnected)removeRow(text,rows,index);});
      remove.ariaLabel=ui('移除第 '+row.number+' 项','Remove item '+row.number);
      line.append(change,remove);clauses.append(line);
    }
  }
  function describeTask(){
    const text=prompt.value.trim();
    const state=read(),actual=target(),ids=actual.ids??actual.targets??[];
    task.hidden=!text;showClauses();
    if(!text){task.open=false;taskTitle.textContent=taskTitle.title=taskBody.textContent='';return;}

    let scope=ids.map(id=>state.bound.graph.nodes.get(id)?.name??id).join(', ')||ui('当前合成','Composition');
    if(actual.kind==='range')scope+=ui(' · 第 '+actual.from+'–'+(actual.to-1)+' 帧',' · Frames '+actual.from+'–'+(actual.to-1));
    const gate=directives(text);
    if(gate.readOnly)scope=ui('仅咨询','Read only')+' · '+scope;
    else if(gate.choice)scope=ui('等你选择后再改','Wait for your choice')+' · '+scope;
    else if(gate.review)scope=ui('先确认设计','Review first')+' · '+scope;
    scope+=' · '+(scene.name??scene.id);
    taskBody.textContent=ui('发送前可移除上方引用，修改将先预览。','Remove references before sending. Preview edits before applying.');
    taskTitle.textContent=ui('本次任务 · ','This task · ')+scope;
    taskTitle.title=scope;
  }
  task.ontoggle=describeTask;
  return {task,describeTask};
}

export function showSuggestions(ideas,suggestions,choose){
  const more=el('details');
  more.append(el('summary','',ui('更多操作','More actions')));
  suggestions.forEach(([title,text],i)=>{
    const choice=button(title,()=>choose(text));
    choice.title=text;
    (i<4?ideas:more).append(choice);
  });
  if(suggestions.length>4)ideas.append(more);
}
