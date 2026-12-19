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

export function taskIdeas(rows,{master=true,files=0,shot=0}={}){
  const ideas=quickIdeas(rows);
  const add=(title,text)=>ideas.push([title,text]);
  if(rows.length){
    if(rows.some(n=>n.content?.asset&&!n.disabled&&!n.protect?.includes('asset')))
      add(ui('替换素材','Replace asset'),ui('只替换选中对象的素材，保留位置和动效。','Replace the selected asset and keep its position and motion.'));
    if(rows.length>1)add(ui('保留选区','Keep selection'),ui('只提建议，保留所选对象，检查关联音画是否同步。','Review only. Keep selected objects and check audio sync.'));
  }else if(master){
    if(files)add(ui('从素材起稿','Use assets'),ui('用已选素材制作广告，先确认画幅、时长和素材用途。','Create an ad with the selected files. Confirm format and duration first.'));
    add(ui('新建广告','New ad'),ui('制作一条 15 秒广告，主打','Create a 15-second ad featuring '));
    add(ui('参考视频','Reference video'),ui('参考视频的镜头节奏制作广告，保留自己的品牌与素材。','Create an ad using the reference video for timing only.'));
  }
  if(shot){
    add(ui('限时修改','Edit shot'),ui('只修改第 '+shot+' 镜头，保留其他时段。','Edit only shot '+shot+'. Preserve all other frames.'));
    add(ui('重构选段','Rebuild shot'),ui('重构第 '+shot+' 镜头，保留时长和音轨。','Rebuild shot '+shot+' and preserve duration and audio.'));
  }
  add(ui('检查作品','Review'),ui('只提建议，检查构图、可读性和声画同步。','Review only. Check composition, readability and sync.'));
  return ideas;
}

// Keep punctuation inside quoted copy and reference tokens intact.
export function briefRows(text){
  const rows=[];
  let start=0,close='';
  const pairs={'“':'”','「':'」','"':'"','【':'】','‘':'’','`':'`'};
  for(let i=0;i<=text.length;i++){
    const c=text[i];
    if(close&&c){if(c===close)close='';continue;}
    if(Object.hasOwn(pairs,c)){close=pairs[c];continue;}
    if(c&&!/[，,；;。\n]/.test(c))continue;
    const value=text.slice(start,i).trim();
    if(value){
      const kind=/^(?:请)?(?:保持|保留|不改|禁止|不要|keep\b|preserve\b)|不变$/i.test(value)?'keep':
        /几个|一会|稍微|一下|越来越|待确认|[?？]/.test(value)?'confirm':'edit';
      rows.push({number:rows.length+1,value,kind,start:start+text.slice(start,i).indexOf(value),end:i});
    }
    start=i+1;
  }
  return rows;
}

export function reviewBrief(rows,changes){
  return rows.map(row=>{
    const field=/价格|文字|标题|文案|text|price/i.test(row.value)?'text':
      /换图|素材|image/i.test(row.value)?'asset':/光晕|蒸汽|glow|steam/i.test(row.value)?'effects':null;
    const actual=changes.filter(c=>c.layer&&(row.value.includes(c.layer)||c.name&&row.value.includes(c.name))&&
      (!field||c.path.includes(field)));
    const state=actual.length?(row.kind==='keep'?'conflict':'changed'):row.kind==='edit'?'unverified':'review';
    return {...row,actual,state};
  });
}
