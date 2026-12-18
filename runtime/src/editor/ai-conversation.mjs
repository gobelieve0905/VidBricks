import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field} from './forms.mjs';

const levels=[['off','关闭'],['minimal','最低'],['low','低'],['medium','中'],['high','高'],['xhigh','超高'],['max','最高']];
const strength=value=>ui(levels.find(([v])=>v===value)?.[1]??'默认',value||'Default');
const title=t=>t.status==='failed'?ui('失败','Failed'):t.status==='paused'?ui('已停止','Stopped'):
  t.action==='plan'?ui('分镜','Plan'):t.action==='generate'?ui('成片预览','Video preview'):ui('修改建议','Proposal');
const summary=t=>Array.isArray(t.result)?t.result.join(' · '):String(t.result??'');
const group=t=>t.session??'legacy';

export function aiConversation({api,id,store,model,footer,lifetime,warn,change,reuse,adjust}){
  const box=el('div','aiSessions'),bar=el('div','aiSessionBar'),picker=dropdown([]);
  picker.id='aiSession';picker.setAttribute('aria-label',ui('历史会话','Chat history'));
  const fresh=button(ui('新会话','New chat'),()=>choose(crypto.randomUUID()));
  fresh.id='aiNewChat';bar.append(picker,fresh);
  const history=el('details','aiLog'),heading=el('summary'),rows=el('div');
  history.append(heading,rows);box.append(bar,history);
  const thinking=dropdown([['',ui('跟随模型','Model default')],...levels.map(([v])=>[v,strength(v)])]);
  thinking.id='aiThinking';thinking.value=store.thinking||'';
  thinking.onchange=()=>{store.thinking=thinking.value;};
  const info=el('small','aiModelInfo');
  function syncModel(){
    const data=model.models;
    const current=model.value?data?.models.find(m=>m.provider+'/'+m.id===model.value):data?.selected;
    thinking.disabled=current?.reasoning===false;
    if(thinking.disabled)thinking.value='';
    const name=model.value||(current?current.provider+'/'+current.id:'');
    info.textContent=name+(thinking.disabled?ui(' · 无推理选项',' · No reasoning control'):
      !model.value&&data?.thinking?ui(' · 默认强度 ',' · Default effort ')+strength(data.thinking):'');
    info.hidden=!info.textContent;model.title=name;
  }
  model.addEventListener('modelsready',syncModel);model.addEventListener('change',syncModel);syncModel();
  const level=field('thinking',ui('推理强度','Reasoning effort'),thinking);
  let turns=[],seq=0,active=false;
  const list=()=>turns.filter(t=>group(t)===store.id);
  function display(){
    const sessions=new Map();
    for(const t of turns)sessions.set(group(t),t);
    const selected=store.id??=group(turns.at(-1)??{session:crypto.randomUUID()});
    if(!sessions.has(selected))sessions.set(selected,null);
    picker.replaceChildren();
    for(const [key,t] of [...sessions].reverse()){
      const name=t?new Date(t.at).toLocaleDateString(undefined,{month:'numeric',day:'numeric'})+' · '+t.prompt.slice(0,38):ui('新会话','New chat');
      const option=new Option(name,key);option.title=t?.prompt??name;picker.add(option);
    }
    picker.value=selected;picker.title=picker.selectedOptions[0]?.title||'';
    const messages=list();
    history.hidden=!messages.length;
    heading.textContent=ui('会话记录','Messages')+' · '+messages.length+(messages.length?' · '+title(messages.at(-1)):'');
    rows.replaceChildren();
    for(const t of messages){
      const row=el('article'),stamp=new Date(t.at).toLocaleString();
      const use=button(t.prompt,()=>{if(!active)reuse(t.prompt);});
      use.title=ui('点击复用要求','Reuse brief');
      row.append(el('small','',[stamp,t.model,t.thinking&&strength(t.thinking)].filter(Boolean).join(' · ')),use,
        el('div',t.status==='failed'?'failed':'',title(t)+' · '+summary(t)));
      rows.append(row);
    }
    rows.scrollTop=rows.scrollHeight;
  }
  function choose(key){
    if(active||!change()){picker.value=store.id;return;}
    store.id=key;display();history.open=!!list().length;
    reuse('',true);
  }
  picker.onchange=()=>choose(picker.value);
  async function reload(){
    const token=++seq;
    try{
      const data=await api({action:'history'});
      if(lifetime.aborted||seq!==token)return;
      turns=data.turns.filter(t=>t.composition===id&&typeof t.prompt==='string');
    }catch(error){warn(error);}
    if(!lifetime.aborted&&seq===token)display();
  }
  const loaded=reload();
  const live=el('div','aiActivity'),status=el('div'),meta=el('small'),note=el('input');
  live.hidden=true;status.setAttribute('role','status');
  note.placeholder=ui('补充本轮要求…','Add instructions…');
  note.maxLength=2000;
  const edit=button(ui('调整并重试','Revise & retry'),()=>{if(note.value.trim())adjust(note.value.trim());});
  const line=el('div','aiSessionBar');line.append(note,edit);
  live.append(status,meta,line);footer.prepend(live);
  let timer,start,actual,phase,attempt;
  const tick=()=>{meta.textContent=[actual,attempt,Math.floor((Date.now()-start)/1000)+'s'].filter(Boolean).join(' · ');};
  function report(e){
    if(lifetime.aborted)return;
    if(e.model)actual=e.model+' · '+strength(e.thinking);
    if(e.attempt===2)attempt=ui('第 2 次尝试','Attempt 2');
    const text={
      preparing:ui('正在连接模型','Connecting'),request:ui('模型已就绪，等待输出','Model ready, awaiting output'),
      receiving:ui('正在接收方案','Receiving proposal'),validate:ui('正在校验方案','Validating'),
      retry:ui('校验未通过，正在自动修正','Validation failed, retrying'),invalid:e.reason,
      shot:ui('正在合成镜头 ','Building shot ')+e.index+' / '+e.total,render:ui('正在渲染预览','Rendering preview')
    };
    phase=text[e.phase]||e.phase;
    status.textContent=phase+(e.characters?' · '+e.characters+ui(' 字符',' characters'):'');
    tick();
  }
  function begin(text,editable=true){
    active=true;box.inert=true;level.inert=true;live.hidden=false;
    line.hidden=!editable;note.value='';start=Date.now();actual=model.title;attempt='';
    report({phase:text});timer=setInterval(tick,1000);
  }
  function end(){
    clearInterval(timer);active=false;box.inert=false;level.inert=false;live.hidden=true;
    if(!lifetime.aborted)void reload();
  }
  lifetime.addEventListener('abort',()=>clearInterval(timer));
  return {box,level,info,report,loaded,begin,end,
    session:()=>store.id,params:()=>({session:store.id,thinking:thinking.value||undefined}),
    context:()=>list().filter(t=>!t.status).slice(-8).map(t=>({prompt:t.prompt.slice(0,2000),result:summary(t).slice(0,1800),status:'preview'}))};
}
