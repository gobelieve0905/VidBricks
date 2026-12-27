import {directives} from '../turn-directives.mjs';
import {briefRows} from './assistant-ideas.mjs';
import {requestScope} from '../creation-impact.mjs';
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
  const kinds={edit:ui('准备修改','Change'),keep:ui('保持不变','Preserve'),confirm:ui('需要确认','Confirm')};
  function showClauses(){
    clauses.replaceChildren();
    if(!task.open)return;
    const text=prompt.value,rows=briefRows(text);
    if(rows.length<2)return;
    for(const row of rows){
      const line=el('div');
      const change=button('#'+row.number+' · '+kinds[row.kind]+' · '+row.value,()=>{
        prompt.focus();prompt.setSelectionRange(row.start,row.end);
      });
      change.title=ui('在输入框中修改对象或范围','Edit target or range in the brief');
      const remove=button(ui('撤回','Remove'),()=>{
        if(text!==prompt.value)return;
        writePrompt(text.slice(0,row.start)+text.slice(row.end+1));
        prompt.focus();
      });
      line.append(change,remove);clauses.append(line);
    }
  }
  function describeTask(){
    const text=prompt.value.trim();
    const state=read(),actual=target(),ids=actual.ids??actual.targets??[];
    task.hidden=!text;showClauses();
    if(!text){task.open=false;taskTitle.textContent=taskTitle.title=taskBody.textContent='';return;}

    let scope=ids.map(id=>state.bound.graph.nodes.get(id)?.name??id).join(', ')||ui('当前合成','Composition');
    if(task.open){
      try{
        const impact=requestScope(scene,{prompt:text,selection:ids,frame:state.frame},state.current.values);
        if(impact.kind==='rule')scope+=' · '+ui('长期规则 · 检查后续关卡与锁定副本','Rule · check subsequent levels and locked copies');
        if(impact.kind==='operation')scope+=' · '+ui('仅本次操作 · ','Single operation · ')+impact.event;
      }catch(error){scope+=' · '+error.message;}
    }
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
