import {ui} from '../../../src/language.mjs';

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

export function taskIdeas(rows,{master=true,files=0,shot=0}={}){
  const ideas=quickIdeas(rows);
  const add=(title,text)=>ideas.push([title,text]);
  if(rows.length){
    add(ui('AI 建议','AI ideas'),ui('只提建议，你觉得选中的内容有哪些值得改进的地方？','Review only. What would you improve about this selection?'));
    if(rows.some(n=>n.content?.asset&&!n.disabled&&!n.protect?.includes('asset')))
      add(ui('替换素材','Replace asset'),ui('只替换选中对象的素材，保留位置和动效。','Replace the selected asset and keep its position and motion.'));
    if(rows.length>1)add(ui('保留选区','Keep selection'),ui('只提建议，保留所选对象，检查关联音画是否同步。','Review only. Keep selected objects and check audio sync.'));
  }else if(master){
    if(files)add(ui('从素材起稿','Use assets'),ui('使用已选素材制作视频。','Create a video with the selected files.'));
    add(ui('新建视频','New video'),ui('制作一条视频，主题是','Create a video about '));
    add(ui('参考视频','Reference video'),ui('参考视频的镜头节奏，用自己的素材制作视频。','Create a video using the reference video for timing only.'));
  }
  if(shot){
    add(ui('限时修改','Edit shot'),ui('只修改第 '+shot+' 镜头，保留其他时段。','Edit only shot '+shot+'. Preserve all other frames.'));
    add(ui('重构选段','Rebuild shot'),ui('重构第 '+shot+' 镜头，保留时长和音轨。','Rebuild shot '+shot+' and preserve duration and audio.'));
  }
  add(ui('检查作品','Review'),ui('只提建议，检查构图、可读性和声画同步。','Review only. Check composition, readability and sync.'));
  return ideas;
}

// Only split for display. Offsets stay in the textarea's UTF-16 coordinates.
const brackets={'(':')','（':'）','[':']','{':'}','《':'》','「':'」','『':'』'};
const quotes={'“':'”','‘':'’','"':'"',"'":"'",'【':'】'};
export function briefRows(text){
  const rows=[],stack=[];
  let start=0,quote='',ticks=0;
  for(let i=0;i<=text.length;i++){
    const c=text[i];
    if(c){
      if(!quote&&c==='`'){
        const begin=i;
        while(text[i+1]===c)i++;
        const count=i+1-begin;
        if(!ticks)ticks=count;
        else if(count===ticks)ticks=0;
        continue;
      }
      if(ticks)continue;
      if(c==='\\'&&quote!=='】'&&i+1<text.length){i++;continue;}
      if(quote){
        if(c!==quote)continue;
        if((c==="'"||c==='’')&&/[a-z]/i.test(text[i-1])&&/[a-z]/i.test(text[i+1]??''))continue;
        quote='';
        continue;
      }
      if(c==="'"&&/[a-z0-9]/i.test(text[i-1]??''))continue;
      if(quotes[c]){quote=quotes[c];continue;}
      if(brackets[c]){stack.push(brackets[c]);continue;}
      if(stack.at(-1)===c){stack.pop();continue;}
      if(stack.length||!/[，,；;。\r\n]/.test(c))continue;
      if(c===','&&/\d/.test(text[i-1])&&/\d/.test(text[i+1]))continue;
    }
    const part=text.slice(start,i),value=part.trim();
    if(value){
      const from=start+part.indexOf(value);
      rows.push({number:rows.length+1,value,start:from,end:from+value.length});
    }
    start=i+1;
  }
  return rows;
}

// A mention identifies a layer, not the user's intention for that layer.
// Only link changes from this turn, using the bindings sent with the request.
export function reviewBrief(rows,references,readChanges){
  const layers=new Map();
  const review=rows.map(row=>{
    const actual=[];
    for(const r of references){
      if(!r.token||!row.value.includes(r.token))continue;
      const ids=r.type==='layer'?[r.id]:r.type==='component'?r.ids??[]:[];
      for(const id of ids){
        if(!id)continue;
        if(!layers.has(id))layers.set(id,new Set());
        layers.get(id).add(actual);
      }
    }
    return {...row,actual};
  });
  if(layers.size)for(const {layer,name,path,from,to} of readChanges()){
    const lists=layers.get(layer);
    if(!lists)continue;
    const evidence={layer,name,path,from,to};
    for(const list of lists)list.push(evidence);
  }
  return review;
}
