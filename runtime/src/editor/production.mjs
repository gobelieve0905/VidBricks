import {batchTools,queueClient} from './batch-tools.mjs';
import {localeTools} from './locale-tools.mjs';
import {sizeTools} from './size-tools.mjs';
import {ui} from '../../../src/language.mjs';
import {button,dropdown,el,field,input,modal} from './forms.mjs';
import {production,setProduction,editionTitle,editionKey,addEdition,updateEdition,projectView,
  targetOf,ownChanges,resetEdit,bind,variableValue,variableFields,setVariable,setVariantValues,isMaster} from '../editions.mjs';
import {aiService,comparison,modelPicker} from './assistant.mjs';
import {assertFresh} from '../guard.mjs';
import {selectScene} from '../scene.mjs';
import {lengthOf,shotAt} from '../insert.mjs';

const tabs=()=>[['variant',ui('创意版本','Creatives')],['variables',ui('变量','Variables')],['size',ui('多画幅','Sizes')],['locale',ui('多语言','Languages')],['batch',ui('批量交付','Batch export')]];
const label=k=>({variant:ui('创意','Creative'),size:ui('画幅','Size'),locale:ui('语言','Language'),
  mix:ui('当前组合','Combination'),master:ui('母版','Master')})[k];
const short=v=>v===undefined?'—':typeof v==='string'?v:JSON.stringify(v);
const nameOf=(doc,id,choice)=>editionTitle(doc,id,choice,label('master'));
export function row(...items) {
  const body=el('div','buttonRow');body.append(...items);return body;
}
export function heading(title,hint) {
  const box=el('div','editionHeading');
  box.append(el('h3','',title));
  if(hint)box.append(el('small','',hint));
  return box;
}
function summary(path,bound) {
  const key=path[0]==='layers'?2:1,n=bound.graph.nodes.get(path[key]);
  const kind=path.at(-1);
  const field={text:ui('文案','Text'),color:ui('颜色','Color'),asset:ui('素材','Media'),tint:ui('填色','Tint'),
    typography:ui('排版','Type'),animation:ui('动效','Animation'),keys:ui('关键帧','Keys'),positions:ui('位置','Position'),scales:ui('缩放','Scale')};
  return (n?.name??path[key]??'')+' · '+(field[kind]??field[path[0]]??(kind===path[key]?path[0]:kind));
}

export function mountProduction(ctx) {
  const {read,get,choose,scene,pause,occupied}=ctx;
  const id=scene.id,queue=queueClient(ctx),prefs={};
  let last='variant';
  get('production').onclick=()=>{
    if(occupied())return;
    pause();
    const shell=modal('productionSheet',ui('批量制作','Versions and production'));
    const {dialog,main,head,footer,safe,warn}=shell;
    const api=aiService(read);
    api.questionHost=dialog;
    const nav=el('nav','editionTabs'),body=el('div','editionBody');
    const guide=el('div','productionGuide');
    const desk=el('section','productionDesk');
    desk.append(guide,body);main.append(nav,desk);
    nav.ariaLabel=ui('批量制作工具','Production tools');
    nav.onkeydown=e=>{
      const offset={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[e.key];
      if(!offset)return;
      e.preventDefault();
      const buttons=[...nav.querySelectorAll('button')],index=buttons.indexOf(e.target);
      buttons[(index+offset+buttons.length)%buttons.length].click();
      nav.querySelector('.active')?.focus();
    };
    const current=el('strong','editingTarget');
    head.insertBefore(current,head.querySelector('.close'));
    const close=button(ui('返回编辑','Edit on canvas'),()=>dialog.close(),'primary');
    close.id='editEdition';
    const stop=button(ui('停止','Stop'),()=>controller?.abort());stop.hidden=true;
    footer.append(stop,close);
    let controller;
    const run=async(message,job)=>{
      if(controller)return;
      const base=read();
      const own=new AbortController();controller=own;
      stop.hidden=false;close.disabled=true;main.inert=true;
      warn(message);
      try {
        const result=await job(own.signal);
        own.signal.throwIfAborted();
        assertFresh(base,read());warn('');
        return result;
      } catch(err){
        if(!own.signal.aborted)throw err;
        warn(ui('已停止','Stopped'));
      } finally {controller=undefined;stop.hidden=true;close.disabled=false;main.inert=false;}
    };
    dialog.addEventListener('close',()=>controller?.abort());
    function draw(page=last) {
      warn('');last=page;
      const {master,choice,current:view,frame,bound}=read();
      const data=production(master,id);
      const name=nameOf(master,id,choice);
      current.textContent=ui('正在编辑 · ','Editing · ')+name;current.title=current.textContent;
      const hints={
        variant:ui('从母版派生方案，单独修改每一版的文字或画面。','Create variations with their own text or visuals.'),
        variables:ui('绑定需要一起更新的价格、文案和素材。','Link prices, text and assets for shared updates.'),
        size:ui('建立横屏、竖屏或方形画幅，分别检查构图。','Adapt layouts and check framing for each size.'),
        locale:ui('按语言检查译文、字体和字幕时间。','Review translations, fonts and caption timing.'),
        batch:ui('勾选要交付的组合，检查文件名与导出条件。','Select outputs and review filenames and delivery requirements.')
      };
      guide.replaceChildren(heading(tabs().find(([key])=>key===page)[1],hints[page]));
      if(page!=='batch')guide.append(button(ui('选择交付组合 →','Choose outputs →'),safe(()=>draw('batch'))));
      nav.replaceChildren();body.replaceChildren();
      for(const [key,text] of tabs()) {
        const tab=button(text,safe(()=>draw(key)),key===page?'active':'');
        tab.dataset.page=key;tab.setAttribute('aria-pressed',key===page);
        if(key!=='batch')tab.append(el('small','',String(data[key==='variables'?key:key+'s'].length)));
        nav.append(tab);
      }
      const save=(doc,active=choice,tab=page)=>{choose(doc,active);draw(tab);};
      const base=selectScene(master.manifest,id);
      const shared={...ctx,...shell,body,api,id,data,master,choice,view,frame,bound,base,page,draw,save,run};
      if(page==='variables')return variables(shared);
      if(page==='batch')return batchTools(shared,queue,prefs);
      const side=el('aside','editionList'),work=el('div','editionWork');
      body.append(side,work);
      const items=data[page+'s'];
      const checks=[];
      const getOption=item=>item?{[page]:item.id}:{};
      for(const [i,item] of [undefined,...items].entries()) {
        const active=editionKey(getOption(item))===editionKey(choice);
        const title=item?.name??label('master'),check=input(i<Math.min(4,items.length+1),'checkbox');
        check.setAttribute('aria-label',ui('比较 ','Compare ')+title);
        const entry=el('div',active?'editionEntry selected':'editionEntry');
        const pick=button(title,safe(()=>save(master,getOption(item))));
        pick.dataset.edition=item?.id??'master';pick.title=title;
        entry.append(check,pick,el('small','',item?page==='size'?item.width+'×'+item.height:page==='locale'?String(Object.keys(item.translations??{}).length):String(item.changes.length):'◆'));
        side.append(entry);checks.push({check,choice:getOption(item)});
      }
      const compare=button(ui('同帧比较','Compare frame'),safe(async()=>{
        const choices=checks.filter(c=>c.check.checked).map(c=>c.choice);
        const samples=await preview(shared,master,choices);
        if(samples)work.replaceChildren(heading(ui('同帧比较','Same frame')+' · '+frame),comparison(samples),
          row(button(ui('返回','Back'),()=>draw())));
      }));
      compare.id='compareEditions';
      side.append(compare);
      const target=targetOf(choice);
      const sub={...shared,side,work,target};
      if(!isMaster(choice))editSummary(sub);
      if(page==='variant')creatives(sub);
      if(page==='size')sizeTools(sub);
      if(page==='locale')localeTools(sub);
    }
    draw();shell.show();
  };
  queue.show=()=>{last='batch';get('production').click();};
  return queue;
}

async function preview(ctx,doc,choices) {
  if(!choices.length)throw Error(ui('请勾选版本','Select versions'));
  const {id,frame,run,api}=ctx;
  const result=await run(ui('正在生成同帧预览…','Rendering comparisons…'),
    signal=>api({action:'previews',doc,id,frame,choices},signal));
  return result?.compare;
}

function editSummary({choice,id,master,work,target,bound,save,safe,draw}) {
  const issues=[];
  projectView(master,id,choice,issues);
  const changes=ownChanges(master,id,choice);
  const headingText=ui('仅修改','Editing only ')+label(target)+' · '+nameOf(master,id,choice);
  const top=heading(headingText,ui('其他内容随母版更新。','Remaining fields inherit from the master.'));
  const list=el('div','editionDiff');
  for(const [i,change] of changes.entries()) {
    const entry=el('article','changeRow');
    const issue=issues.find(item=>item.index===i&&item.entry.changes===changes);
    const detail=el('div');
    detail.append(el('strong','',summary(change.path,bound)),el('small','',short(change.value??ui('默认值','Default'))));
    if(issue) {
      detail.append(el('div','warning',ui('母版已改 · ','Master changed · ')+short(issue.base)));
      entry.append(button(ui('保留此版','Keep'),safe(()=>save(resetEdit(master,id,choice,i,true)))));
    }
    entry.prepend(detail);
    const reset=button(ui('恢复继承','Inherit'),safe(()=>save(resetEdit(master,id,choice,i))));
    reset.dataset.reset=String(i);entry.append(reset);list.append(entry);
  }
  const resetAll=button(ui('全部恢复继承','Reset all'),safe(()=>save(resetEdit(master,id,choice))));
  resetAll.disabled=!changes.length;
  const back=button(ui('编辑母版','Edit master'),safe(()=>save(master,{})));
  const actions=row(back,resetAll);
  if(target!=='mix') {
    const rename=button(ui('重命名','Rename'),safe(()=>{
      const name=window.prompt(ui('版本名称','Version name'),nameOf(master,id,choice));
      if(name?.trim())save(updateEdition(master,id,choice,item=>({...item,name:name.trim()})));
    }));
    const drop=button(ui('删除此版','Delete'),safe(()=>{
      if(confirm(ui('移除此版本和相关组合的独立修改？可撤销。','Remove version and associated combination edits? Undo is available.')))
        save(updateEdition(master,id,choice,()=>null),{});
    }));
    actions.append(rename,drop);
  }
  work.append(top,actions);
  if(changes.length)work.append(list);
}

function creatives(ctx) {
  const {master,id,save,safe,work,api,run,frame,base,studio,read,warn,draw}=ctx;
  const names=el('textarea');names.id='variantNames';names.placeholder=ui('每行一个名称，例如「悬念开场」','One name per line');
  function create(changes=[]){
    const list=names.value.split('\n').map(s=>s.trim()).filter(Boolean);
    if(!list.length)throw Error(ui('请填写版本名','Enter version names'));
    let doc=master,first;
    for(const name of list) {
      const made=addEdition(doc,id,'variant',name,{changes:structuredClone(changes)});
      doc=made.doc;first??=made.item;
    }
    save(doc,{variant:first.id});
  }
  const add=button(ui('从母版创建','Create from master'),safe(()=>create()));
  add.id='addVariants';
  const actions=row(add);
  if(ctx.target==='variant'){
    const fork=button(ui('从当前版创建','Create from current'),safe(()=>create(ownChanges(master,id,ctx.choice))),'primary');
    fork.id='forkVariants';
    fork.title=ui('沿用当前版的独立修改，之后可分别编辑。','Copy the current overrides and edit independently.');
    actions.append(fork);
  }
  work.append(heading(ui('新建创意版本','New creative versions'),ui('每行一个名字。价格、素材和公共片段从母版继承。','One name per line. Inherit media, copy and timing from the master.')),
    names,actions);
  const ai=el('details','editionAI');ai.id='createVariants';
  ai.append(el('summary','',ui('AI 批量创作','Generate multiple versions')));
  const fields=el('div','editionFields'),grid=el('div','twoFields');
  const model=modelPicker(api,warn),count=input(5,'number',1),brief=el('textarea');
  const variable=dropdown([['',ui('按要求创作','Follow brief')],...production(master,id).variables.map(v=>[v.id,v.name+' · '+v.field])]);
  variable.id='variantExperiment';
  brief.id='variantBrief';brief.placeholder=ui('例如，给开头写五个不同的短标题，保持后段不变。','Create five different opening headlines.');
  const scope=dropdown([['shot',ui('当前镜头','Current shot')],['selection',ui('选中图层','Selection')],
    ['range',ui('帧区间','Frame range')],['all',ui('全片','Whole composition')]]);
  const shot=shotAt(base,master.values,frame);
  const from=input(shot.from,'number',0,lengthOf(base)-1),to=input(shot.to,'number',1,lengthOf(base));
  grid.append(field('count',ui('数量','Count'),count),field('scope',ui('范围','Scope'),scope),
    field('from',ui('入点（帧）','In frame'),from),field('to',ui('出点（不含）','End, exclusive'),to));
  scope.onchange=()=>{from.disabled=to.disabled=scope.value!=='range';};scope.onchange();
  const generate=button(ui('生成创意提议','Preview ideas'),safe(async()=>{
    const token=read();
    const variants=await run(ui('正在根据母版生成创意…','Generating versions from master…'),signal=>
      api({action:'variants',id,doc:master,frame,model:model.value,prompt:brief.value,count:count.valueAsNumber,variable:variable.value||undefined,
        scope:{kind:scope.value,ids:studio.selection(),from:from.valueAsNumber,to:to.valueAsNumber}},signal));
    if(!variants)return;
    const {next,choices}=variants;
    const images=await preview(ctx,next,choices);
    if(!images)return;
    const accept=button(ui('加入草稿','Add to draft'),safe(()=>{assertFresh(token,read());save(next,choices[0]);}),'primary');
    accept.id='acceptVariants';
    work.replaceChildren(heading(ui('创意提议','Proposed variants')+' · '+choices.length,
      choices.map(c=>nameOf(next,id,c)).join(' / ')),row(button(ui('放弃','Discard'),()=>draw()),accept),comparison(images));
    work.scrollTop=0;
  }),'primary');
  generate.id='generateVariants';
  fields.append(grid,field('variable',ui('实验变量','Experiment variable'),variable),field('model',ui('模型','Model'),model),brief,row(generate));
  ai.append(fields);work.append(ai);
}

function variables(ctx) {
  const {body,choice,master,view,id,save,safe,studio,bound,change,draw,updateLibrary,data}=ctx;
  const box=el('div','editionWork variables');
  body.append(box);
  box.append(heading(ui('变量','Variables'),ui('绑定多个同类字段后，改动其中一处将同步到其他绑定项。','Editing one linked field updates its peers.')));
  const rows=bound.graph.all.filter(n=>!n.removed&&variableFields(n).length);
  const fields={text:ui('文案或价格','Text or price'),asset:ui('素材','Media'),color:ui('文字颜色','Text color'),tint:ui('填色','Fill')};
  for(const variable of data.variables) {
    const value=variableValue(view,id,variable);
    const first=bound.graph.nodes.get(variable.ids[0]);
    const fieldName=variable.field;
    const editor=fieldName==='asset'?dropdown(updateLibrary.files().filter(f=>f.kind===first?.content?.asset?.kind)
      .map(f=>[f.path,f.name]),value):input(value??'',['color','tint'].includes(fieldName)?'color':'text');
    editor.disabled=value===undefined;
    const apply=button(ui('应用','Apply'),safe(()=>{change(setVariable(view,id,variable,editor.value));draw();}));
    const entry=el('div','variableRow');
    entry.dataset.variable=variable.name;
    entry.append(field(fieldName,variable.name+' · '+variable.ids.length,editor),apply);
    if(isMaster(choice))entry.append(button(ui('解除绑定','Unlink'),safe(()=>save(setProduction(master,id,
      {...data,variables:data.variables.filter(item=>item!==variable)})))));
    box.append(entry);
    if(data.variants.length){
      const batch=el('details','editionAI');
      batch.append(el('summary','',ui('将此值应用到指定创意版本','Apply this value to selected variants')));
      const targets=data.variants.map(item=>{
        const check=input(false,'checkbox');
        const label=el('label');label.append(check,' '+item.name);
        batch.append(label);
        return {check,id:item.id};
      });
      batch.append(button(ui('仅更新勾选版本','Update checked variants only'),safe(()=>{
        const ids=targets.filter(t=>t.check.checked).map(t=>t.id);
        if(editor.disabled)throw Error(ui('当前变量不可用','Variable unavailable'));
        save(setVariantValues(master,id,variable.id,ids,editor.value));
      })));
      box.append(batch);
    }
  }
  if(!isMaster(choice)) {
    box.append(row(button(ui('回母版管理绑定','Manage on master'),safe(()=>save(master,{})))));
    return;
  }
  const name=input();name.id='variableName';
  const type=dropdown(Object.entries(fields));type.id='variableType';
  const selected=studio.selection();
  const list=el('div','variableTargets');
  function targets() {
    list.replaceChildren();
    for(const n of rows.filter(n=>variableFields(n).includes(type.value))) {
      const entry=el('label'),check=input(selected.includes(n.id),'checkbox');
      check.value=n.id;
      const value=variableValue(view,id,{field:type.value,ids:[n.id]});
      entry.append(check,el('span','',n.name+' · '+value));list.append(entry);
    }
  }
  type.onchange=targets;targets();
  const apply=button(ui('建立绑定','Bind fields'),safe(()=>{
    const ids=[...list.querySelectorAll('input:checked')].map(n=>n.value);
    save(bind(master,id,name.value,type.value,ids));
  }),'primary');
  apply.id='bindVariable';
  box.append(heading(ui('绑定变量','Bind a variable'),ui('首个勾选项的当前值会应用到全部目标。','Use the first selected value for all targets.')),
    row(field('name',ui('名称','Name'),name),field('variableType',ui('属性','Property'),type)),list,row(apply));
}
