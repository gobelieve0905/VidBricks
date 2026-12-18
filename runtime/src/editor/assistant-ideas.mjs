import {ui} from '../../../src/language.mjs';
import {button,el} from './forms.mjs';
import {icon} from './icons.mjs';

export function quickIdeas(rows){
  const ideas=[];
  const editable=key=>rows.filter(n=>!n.disabled&&!n.protect?.includes(key));
  if(editable('text').some(n=>n.content?.text))
    ideas.push([ui('精简文案','Shorten copy'),ui('精简选中文字，保留原意、品牌名和数字，保持排版不变。','Shorten the selected text while keeping names, numbers and layout.')]);
  if(editable('style').some(n=>n.content?.color))
    ideas.push([ui('突出重点','Add contrast'),ui('调整选中图层的颜色，让主要信息更醒目，保持构图不变。','Adjust colors to emphasize the main message without changing the composition.')]);
  if(editable('style').some(n=>n.audio))
    ideas.push([ui('降低音量','Lower volume'),ui('将选中音轨的音量降低 20%，保持音效与对象同步。','Lower the selected audio by 20% and keep it in sync.')]);
  if(editable('animation').some(n=>!n.audio))
    ideas.push([ui('轻柔入场','Fade in'),ui('为选中的视觉元素加上 8 帧淡入，保持退场动画和声画同步。','Add an 8-frame fade-in to selected visuals. Preserve exits and audio sync.')]);
  if(editable('scale').some(n=>!n.audio&&n.scalable))
    ideas.push([ui('放大主体','Enlarge'),ui('将选中主体在原有基础上放大 5%，保持中心位置和时长。','Enlarge the subject by 5% while keeping its center and duration.')]);
  return ideas.slice(0,3);
}

export function assistantIdeas({api,read,model,scene,append,lifetime}){
  const box=el('section','aiIdeas'),bar=el('div','ideaBar'),items=el('div','ideaList');
  const label=el('strong','',ui('快捷修改','Quick edits'));
  const ask=button('',request);
  ask.id='aiSuggest';
  ask.title=ui('使用当前模型分析所选图层，不改动草稿','Ask the current model about selected layers without editing');
  const note=el('small');
  note.setAttribute('role','status');
  bar.append(label,ask);box.append(bar,items,note);
  let requestController,selection;
  function idle(){
    ask.innerHTML=icon('spark',14)+ui('AI 建议','AI ideas');
    requestController=undefined;
  }
  function cancel(){
    requestController?.abort();
    idle();
    note.textContent='';
  }
  lifetime.addEventListener('abort',cancel);
  function show(ideas){
    items.replaceChildren(...ideas.map(([title,text])=>{
      const item=button(title,()=>append(text));
      item.title=text;
      return item;
    }));
  }
  async function request(){
    if(requestController){cancel();return;}
    const controller=requestController=new AbortController();
    ask.textContent=ui('停止分析','Stop');
    note.textContent=ui('正在分析选中图层…','Analyzing selected layers…');
    const {frame,current}=read();
    try {
      const result=await api({action:'suggest',model:model.value,language:document.documentElement.lang.split('-')[0],
        id:scene.id,frame,doc:current,scope:{kind:'selection',ids:selection}},controller.signal);
      if(controller.signal.aborted)return;
      label.textContent=ui('点击添加到要求','Add to brief');
      show(result.suggestions.map(t=>[t,t]));
      note.textContent='';
    } catch(err){
      if(!controller.signal.aborted)note.textContent=err.message;
    } finally {if(requestController===controller)idle();}
  }
  function update(ids){
    cancel();selection=ids;
    box.hidden=!ids.length;
    const rows=ids.map(id=>read().bound.graph.nodes.get(id)).filter(Boolean);
    label.textContent=ui('快捷修改','Quick edits');
    ask.disabled=!rows.some(n=>!n.disabled);
    show(quickIdeas(rows));
    if(ask.disabled)note.textContent=ui('所选图层已锁定','Selection locked');
  }
  return {box,update,cancel};
}
