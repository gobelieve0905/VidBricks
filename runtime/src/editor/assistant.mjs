import {creationTools} from './creation.mjs';
import {ui} from '../../../src/language.mjs';
import {formatModel} from '../../../src/models.mjs';
import {properties,scopeFor,protection,assertFresh} from '../guard.mjs';
import {lengthOf} from '../insert.mjs';
import {button,dropdown,el,field,input,modal} from './forms.mjs';

export function aiService(read) {
  return async (payload,signal)=>{
    const {version,revision}=read();
    const res=await fetch('/ai',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...payload,version,revision}),signal});
    if(!res.ok)throw Error(await res.text());
    return res.json();
  };
}

const modelKey='vidbricks.ai.model';
export const chosenModel=()=>sessionStorage.getItem(modelKey)??'';
export function modelPicker(api,warn) {
  const select=dropdown([['',ui('Pi 默认模型','Default Pi model')]]);
  select.id='aiModel';
  const previous=chosenModel();
  if(previous){select.add(new Option(previous,previous));select.value=previous;}
  select.onchange=()=>sessionStorage.setItem(modelKey,select.value);
  void api({action:'models'}).then(({selected,models})=>{
    const initial=select.value;
    select.replaceChildren(new Option(ui('默认','Default')+(selected?' · '+selected.id:''),''));
    for (const model of models)select.add(new Option(formatModel(model),model.provider+'/'+model.id));
    if(initial&&[...select.options].some(o=>o.value===initial))select.value=initial;
    if(!models.length)warn(ui('未发现可用模型，请在 Pi 中配置。手动编辑仍可使用。','Configure a model in Pi. Manual editing is available.'));
  }).catch(warn);
  return select;
}
const stringify=v=>typeof v==='string'?v:JSON.stringify(v)??'—';
export function comparison(parts) {
  const box=el('div','comparisons');
  for(const {src,frame,name} of parts??[]) {
    const figure=el('figure');
    const image=el('img');image.alt=name??ui('帧预览','Frame preview');image.src=src;
    const label=name??(box.childElementCount?ui('提议','Proposal'):ui('当前草稿','Draft'));
    figure.append(image,el('figcaption','',label+' · '+frame+ui(' 帧',' f')));
    box.append(figure);
  }
  return box;
}
export function protectTools({scene,read,ids,commit,changed,warn}) {
  const box=el('details','protectTools');
  const summary=el('summary','',ui('保护手调属性','Protect manual changes')+' · '+ids.length);
  box.append(summary);
  const row=el('div','protectList');box.append(row);
  if(!ids.length)row.append(el('small','',ui('先在画布或时间轴选中图层','Select layers in the canvas or timeline first.')));
  else for(const [key,label] of Object.entries(properties)) {
    const locks=ids.filter(id=>read().bound.graph.nodes.get(id)?.protect?.includes(key));
    const check=input(locks.length===ids.length,'checkbox');
    check.indeterminate=!!locks.length&&locks.length<ids.length;
    check.dataset.lock=key;
    const wrapper=el('label');
    wrapper.append(check,ui(label,key));row.append(wrapper);
    check.onchange=()=>{
      try {
        commit(protection(scene,read().draft,ids,[key],check.checked));
        changed();
      } catch(error){check.checked=!check.checked;warn(error);}
    };
  }
  return box;
}

export function mountAssistant(ctx) {
  const {get,read,scene,studio,commit,change,occupied,pause}=ctx;
  const api=aiService(read);
  let pending,promptText='';
  get('assistant').onclick=()=>{
    if(occupied())return;
    pause();
    const {dialog,main,footer,warn,show,safe}=modal('aiSheet',ui('AI 创作与改稿','AI studio'),'spark');
    const left=el('div','aiForm'),right=el('div','aiResult');
    main.append(left,right);
    const selected=studio.selection();
    const mode=dropdown([['refine',ui('精修草稿','Refine draft')],['generate',ui('从提示词生成','Generate from a brief')]],pending?.action);
    mode.id='aiMode';
    const model=modelPicker(api,warn);
    const scope=dropdown([['selection',ui('选中图层','Selection')],['shot',ui('当前镜头','Current shot')],
      ['range',ui('时间区间','Frame range')],['all',ui('整个合成','Whole composition')]],selected.length?'selection':'all');
    const controls=el('div','scopeControls');
    const span=el('div','twoFields'),summary=el('small','scopeSummary');
    const duration=lengthOf(scene),from=input(read().frame,'number',0,duration-1),to=input(Math.min(read().frame+3*scene.fps,duration),'number',1,duration);
    span.append(field('from',ui('入点（帧）','In frame'),from),field('to',ui('出点（不含）','End, exclusive'),to));
    const inputScope=()=>({kind:scope.value,ids:selected,from:from.valueAsNumber,to:to.valueAsNumber});
    const describe=()=>{
      span.hidden=scope.value!=='range';
      try {
        const {ids,from,to}=scopeFor(scene,read().draft,inputScope(),read().frame);
        const names=ids.map(id=>read().bound.graph.nodes.get(id)?.name);
        summary.textContent=ids.length+ui(' 层',' layers')+' · '+from+'–'+(to-1)+ui(' 帧',' f')+' · '+names.slice(0,4).join(' / ')+(names.length>4?' …':'');
        summary.title=names.join(' / ');
      }catch(err){summary.textContent=err.message;}
    };
    const prompt=el('textarea');prompt.maxLength=8000;prompt.id='aiPrompt';prompt.value=promptText;
    prompt.placeholder=ui('例如，只让商品在第二镜头缓慢放大，保留价格和构图。','Describe the change. Leave protected fields untouched.');
    prompt.oninput=()=>{promptText=prompt.value;};
    let controller;
    const accept=button(ui('应用到草稿','Apply to draft'),safe(()=>{
      assertFresh(pending,read());
      if(!pending?.result?.next)throw Error(ui('请重新预览','Preview the proposal first'));
      change(pending.result.next);
      if(pending.action==='generate'){studio.clear();void studio.seek(0);}
      pending=null;promptText='';dialog.close();
    }),'primary');
    accept.id='aiAccept';
    const discard=button(ui('放弃方案','Discard'),safe(async()=>{pending=null;render();if(creation.enabled())await creation.open();}));
    discard.id='aiDiscard';
    const run=button(ui('生成提议','Preview change'),safe(async()=>{
      if(creation.enabled())return creation.start();
      if(controller){controller.abort();return;}
      const base=read();
      const params={action:mode.value,prompt:prompt.value,model:model.value,scope:inputScope(),
        id:scene.id,frame:base.frame,doc:base.current};
      if(!params.prompt.trim())throw Error(ui('请填写创作要求','Enter a brief first'));
      scopeFor(scene,base.draft,params.scope,base.frame);
      pending=null;render();
      controller=new AbortController();mode.disabled=true;
      run.textContent=ui('停止','Stop');warn(ui('正在读取草稿并试渲染…','Reading the draft and rendering a sample…'));
      try {
        const result=await api(params,controller.signal);
        pending={result,generation:base.generation,version:base.version,revision:base.revision,choice:base.choice};
        warn('');render();
      } catch(error) {warn(controller.signal.aborted?ui('已停止，草稿未改动','Stopped. Draft unchanged.'):error);}
      finally {controller=undefined;mode.disabled=false;run.textContent=ui('生成提议','Preview change');}
    }),'primary');
    run.id='aiRequest';
    function render() {
      const result=pending?.result;
      right.replaceChildren();
      run.classList.toggle('primary',!result?.next);
      discard.hidden=!result;
      accept.hidden=!result?.next;
      accept.disabled=false;
      if(!result) {
        right.append(el('h3','',ui('本次改稿','This revision')),
          el('p','',ui('先检查作用范围，再输入修改要求。提议在工程副本中预览，接受后进入撤销历史。','Review the scope, then describe an edit. Accepted proposals are undoable.')));
        const turns=el('div','turns');
        right.append(turns);
        void api({action:'history'}).then(({turns:list})=>{
          for(const turn of list.slice(-6).reverse()){
            const card=button(turn.prompt,()=>{prompt.value=promptText=turn.prompt;prompt.focus();});
            card.title=turn.prompt;turns.append(card);
          }
        }).catch(warn);
        return;
      }
      const {changes=[],outside=[],conflicts=[],affected=[],compare}=result;
      right.append(el('h3','',ui('修改预览','Preview')+' · '+changes.length+ui(' 项',' edits')));
      if(compare)right.append(comparison(compare));
      const summary=el('small','',ui('影响图层 ','Affected layers ')+affected.length+' · '+ui('范围外 ','Out of scope ')+outside.length+' · '+ui('冲突 ','Conflicts ')+conflicts.length);
      summary.title=affected.join(' / ');right.append(summary);
      for(const text of [...conflicts,...outside.map(id=>ui('范围外 · ','Out of scope · ')+id)])
        right.append(el('p','warning',text));
      for(const {label,before,after} of changes) {
        const item=el('article','difference');
        item.append(el('strong','',label),el('del','',stringify(before)),el('ins','',stringify(after)));
        right.append(item);
      }
      try {assertFresh(pending,read());}
      catch(err){accept.disabled=true;warn(err);}
    }
    const reset=()=>{pending=null;render();describe();};
    const locks=protectTools({scene,read,ids:selected,commit,changed:reset,warn});
    for(const n of [scope,from,to])n.onchange=reset;
    controls.append(field('scope',ui('作用范围','Scope'),scope),span,summary,locks);
    left.append(field('mode',ui('操作','Action'),mode),field('model',ui('模型','Model'),model),
      controls,field('prompt',ui('创作要求','Brief'),prompt),run);
    footer.append(run,discard,accept);
    dialog.addEventListener('close',()=>controller?.abort());
    const ready=(base,result)=>{
      pending={action:mode.value,result,generation:base.generation,version:base.version,revision:base.revision,choice:base.choice};
      render();
    };
    const creation=creationTools({ctx,api,left,right,footer,prompt,model,mode,dialog,run,warn,safe,ready,clear:()=>{pending=null;render();}});
    function setup() {
      controls.hidden=creation.enabled();
      creation.setup.hidden=!creation.enabled();creation.proceed.hidden=true;
      prompt.placeholder=creation.enabled()?ui('例如，为三款气泡茶做一条竖屏广告，前 3 秒抓住注意力，结尾给出价格。','Describe the product, audience and timing.'):
        ui('例如，只让商品在第二镜头缓慢放大，保留价格和构图。','Describe the change. Leave protected fields untouched.');
      run.textContent=creation.enabled()?ui('生成分镜','Plan shots'):ui('生成提议','Preview change');
      describe();render();
      if(!pending)void creation.open().catch(warn);
    }
    mode.onchange=()=>{pending=null;warn('');setup();};
    show();setup();prompt.focus();
  };
}
