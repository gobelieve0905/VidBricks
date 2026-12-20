import {frameRateField} from './export-options.mjs';
import {ui} from '../../../src/language.mjs';
import {el,field,input,button,dropdown} from './forms.mjs';
import {row,heading} from './production.mjs';
import {pattern,combinations,planRows} from '../matrix.mjs';
import {axes,projectView,changeEdition,setVariable,withScene} from '../editions.mjs';
import {inspectEdition} from '../preflight.mjs';
import {textWarnings,mediaWarnings} from './inspect.mjs';
import {selectScene} from '../scene.mjs';
import {assertFresh} from '../guard.mjs';

const phases={
  queued:['等待','Queued'],running:['正在导出','Running'],paused:['已暂停','Paused'],cancelling:['正在取消','Cancelling'],
  cancelled:['已取消','Cancelled'],done:['已交付','Done'],failed:['失败','Failed'],complete:['已结束','Complete'],interrupted:['已中断','Interrupted']
};
const labels={variant:['创意','Creative'],size:['画幅','Size'],locale:['语言','Language']};
const alerts={bounds:['画面越界','Out of bounds'],obscured:['可能被遮挡','Possible overlap'],missing:['缺少素材','Missing media'],
  translation:['原文变更','Source changed'],duration:['时长冲突','Duration mismatch'],glyph:['缺字','Missing glyphs'],
  overflow:['文字溢出','Overflow'],review:['样式待复核','Review type'],invalid:['无法预览','Cannot preview']};
const active=status=>['running','paused','cancelling'].includes(status);
const phase=status=>ui(...phases[status]??phases.failed);
function bar(value) {
  const p=el('progress');p.max=100;p.value=value;p.setAttribute('aria-label',value+'%');return p;
}
export function queueClient({get,read}) {
  let state,listener,timer,observer,seq=0;
  async function call(action='status',args={}) {
    const {version,revision}=read(),ticket=++seq;
    const response=await fetch('/batch',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,token:state?.token,version,revision,...args})});
    if(!response.ok)throw Error(await response.text());
    const result=await response.json();
    if(ticket!==seq)return state;
    state=result;
    clearTimeout(timer);
    const inProgress=active(state?.status);
    if(inProgress) {
      get('production').dataset.queue=state.percent+'%';
      timer=setTimeout(poll,850);
    } else delete get('production').dataset.queue;
    observer?.(state,inProgress);
    if(listener?.node.isConnected)listener.notify(state);else listener=null;
    return state;
  }
  async function poll(){
    try {await call();}
    catch {if(active(state?.status))timer=setTimeout(poll,2500);}
  }
  return {call,get:()=>state,observe(fn){observer=fn;},watch(node,notify) {listener={node,notify};}};
}
function queueView(ctx,client,node) {
  const {read,warn,safe}=ctx;
  const tools=el('div','buttonRow'),summary=el('div','queueSummary'),list=el('div','taskList');
  const manifest=el('small','manifestPath'),jobs=el('details');
  jobs.append(el('summary','',ui('单项进度与失败原因','Item progress and errors')),list);
  node.append(summary,tools,jobs,manifest);
  let phaseKey;
  function draw(state) {
    node.hidden=!state;
    if(!state)return;
    const {total,done,failed,cancelled,percent,status}=state;
    summary.replaceChildren(el('strong','',phase(status)+' · '+percent+'%'),bar(percent),
      el('span','',done+' / '+total+ui(' 已交付',' delivered')+' · '+failed+ui(' 失败',' failed')+' · '+cancelled+ui(' 取消',' cancelled')));
    manifest.textContent=state.manifest;
    const current=state.token+status+':'+Boolean(failed)+':'+Boolean(cancelled);
    if(current!==phaseKey) {
      phaseKey=current;tools.replaceChildren();
      const add=(id,name,action,args)=>{
        const btn=button(name,safe(async()=>{
          if(action==='retry'&&!state.jobs[0]?.point&&read().dirty)throw Error(ui('重试前请保存修复','Save fixes before retrying'));
          await client.call(action,args);
        }));
        btn.id=id;tools.append(btn);
      };
      if(status==='paused')add('resumeBatch',ui('继续','Resume'),'resume');
      if(status==='running')add('pauseBatch',ui('暂停','Pause'),'pause');
      if(['running','paused'].includes(status))add('cancelBatch',ui('取消队列','Cancel batch'),'cancel');
      if(!active(status)&&(failed||cancelled))add('retryBatch',ui('仅重试未交付项','Retry unfinished'),'retry');
      if(failed)jobs.open=true;
    }
    const start=ctx.body.querySelector('#startBatch');
    if(start)start.disabled=active(status);
    const offset=list.scrollTop;
    list.replaceChildren();
    for(const job of state.jobs) {
      const entry=el('article','queueTask');
      entry.dataset.job=job.key;entry.dataset.state=job.status;
      const text=el('div');text.append(el('strong','',job.file));
      if(job.error)text.append(el('small','warning',job.error));
      if(job.destination)text.title=job.destination;
      entry.append(text,bar(job.percent),el('span','',phase(job.status)+' · '+job.percent+'%'));
      if(!active(status)&&['failed','cancelled'].includes(job.status)) {
        entry.append(button(ui('重试','Retry'),safe(async()=>{
          if(!job.point&&read().dirty)throw Error(ui('重试前请保存修复','Save fixes before retrying'));
          await client.call('retry',{keys:[job.key]});
        })));
      }
      list.append(entry);
    }
    list.scrollTop=offset;
    if(state.error)warn(state.error);
  }
  client.watch(node,draw);draw(client.get());void client.call().catch(warn);
}
const included=(checked,name,onchange)=>{
  const node=el('label','inlineCheck'),check=input(checked,'checkbox');
  node.append(check,el('span','',name));check.onchange=()=>onchange(check.checked);return node;
};
function fixAsset(ctx,item,issue) {
  const {master,id,safe,updateLibrary,save}=ctx;
  const choices=updateLibrary.files().filter(file=>file.kind===issue.media&&file.path!==issue.asset);
  const files=dropdown(choices.map(f=>[f.path,f.name]));
  const repair=button(ui('仅替换此组合','Replace in this combination'),safe(()=>{
    const media=updateLibrary.file(files.value);
    if(!media)throw Error(ui('请先向素材库中导入文件','Import a replacement into the media library first'));
    const view=projectView(master,id,item.choice);
    const revised=setVariable(view,id,{field:'asset',ids:[issue.id]},media.path);
    const scene=selectScene(revised.manifest,id);
    const objects=scene.objects.map(n=>{
      if(n.id!==issue.id)return n;
      const asset=n.content.asset;
      const cleaned={...asset,default:asset.default===issue.asset?media.path:asset.default,
        options:asset.options.filter(o=>o.path!==issue.asset)};
      return {...n,content:{...n.content,asset:cleaned}};
    });
    const fixed=changeEdition(master,id,item.choice,view,withScene(revised,{...scene,objects}));
    save(fixed,item.choice);
  }));
  repair.dataset.fix=issue.id;
  return row(files,repair);
}

export function batchTools(ctx,client,prefs) {
  const {dialog,body,id,master,api,data,read,safe,run,warn,frame,choose,select,registry}=ctx;
  const work=el('div','editionWork batchView');
  const queue=el('section','queue');queue.hidden=true;
  body.append(work);work.append(queue);
  prefs.selected??={};prefs.excluded??=new Set();prefs.results??=new Map();
  if(prefs.master!==master) {prefs.master=master;prefs.results.clear();}
  const {selected,excluded,results}=prefs;
  const axesBox=el('div','matrixAxes');
  const template=input(prefs.template??pattern);template.id='filePattern';
  const filter=input(prefs.search??'','search');filter.id='filterBatch';filter.placeholder=ui('筛选版本或文件名','Filter versions or files');
  const problems=input(false,'checkbox');
  const count=el('strong');count.id='combinationCount';
  const grid=el('div','combinationList'),pages=el('div','buttonRow');
  const limit=8;
  let all=[],planned=[],page=0,renderId=0,thumbControl;
  const preflight=button(ui('预检与缩略图','Check and preview'),safe(()=>inspect()));
  preflight.id='inspectBatch';
  const rate=frameRateField('batchFps');
  rate.control.value=prefs.fps??'';
  rate.control.oninput=()=>{prefs.fps=rate.control.value;};
  const start=button(ui('开始批量导出','Start batch'),safe(async()=>{
    if(!rate.control.reportValidity())return;
    if(read().dirty)throw Error(ui('请先保存工程，批量交付使用已保存版本','Save the project before exporting'));
    if(!planned.length)throw Error(ui('请选择要导出的组合','Select combinations to export'));
    if(planned.some(item=>!results.has(item.key)))await inspect();
    if(planned.some(item=>!results.has(item.key)))return;
    const flagged=planned.filter(item=>results.get(item.key)?.issues.length);
    if(flagged.length&&!confirm(ui('有 '+flagged.length+' 个组合需要复核，仍要开始吗？缺失素材会单独记为失败，其余继续。',
      flagged.length+' combinations need review. Start anyway? Missing media will fail independently.')))return;
    await client.call('start',{id,choices:planned.map(v=>v.choice),template:template.value,fps:rate.value()});
    work.scrollTop=0;
  }),'primary');
  start.id='startBatch';
  for(const k of axes) {
    const items=data[k+'s'];
    const section=el('details','matrixChoice');section.open=true;
    const summary=el('summary','',ui(...labels[k])+' · '+items.length);section.append(summary);
    const list=el('div','axisItems');
    const values=items.map(v=>v.id);
    selected[k]=selected[k]?.filter(v=>!v||values.includes(v))??(values.length?values:['']);
    const update=()=>{
      list.replaceChildren();
      for(const item of [{id:'',name:ui('母版','Master')},...items]) {
        const label=included(selected[k].includes(item.id),item.name,value=>{
          if(value)selected[k].push(item.id);else selected[k]=selected[k].filter(id=>id!==item.id);
          page=0;draw();
        });
        label.firstChild.dataset.axis=k;label.firstChild.value=item.id;label.title=item.name;list.append(label);
      }
    };
    update();
    section.append(row(button(ui('全选','All'),()=>{selected[k]=values.length?[...values]:[''];update();page=0;draw();}),
      button(ui('清空','None'),()=>{selected[k]=[];update();page=0;draw();})),list);
    axesBox.append(section);
  }
  const edit=(choice,issue)=>{
    choose(master,choice);dialog.close();
    if(issue?.id)select([issue.id],issue.frame);
  };
  const matching=item=>[item.file,...Object.values(item.params)].join(' ').toLowerCase().includes(filter.value.trim().toLowerCase())&&
    (!problems.checked||results.get(item.key)?.issues.length);
  const exclude=button(ui('排除筛选结果','Exclude filtered'),()=>{for(const item of all.filter(matching))excluded.add(item.key);draw();});
  const include=button(ui('全部纳入','Include all'),()=>{excluded.clear();draw();});
  exclude.id='excludeButton';include.id='includeAll';
  work.append(heading(ui('选择交付组合','Choose combinations'),
    ui('各维度独立勾选。筛选只改变显示范围，取消勾选才会排除导出。','Filtering changes the list. Uncheck items to exclude them.')),
    axesBox,field('naming',ui('命名模板 · {seq} {id} {variant} {size} {locale} {width} {height}','Filename · {seq} {id} {variant} {size} {locale} {width} {height}'),template),
    row(filter,labelFor(problems,ui('仅问题项','Issues only')),exclude,include),row(count,rate.label,preflight,start),pages,grid);
  queueView(ctx,client,queue);
  function labelFor(control,name){const label=el('label','inlineCheck');label.append(control,name);return label;}
  function draw() {
    thumbControl?.abort();const seq=++renderId;
    grid.replaceChildren();pages.replaceChildren();warn('');
    all=[];planned=[];
    try {
      const choices=combinations(selected);
      all=planRows(master,id,choices,template.value);
      planned=planRows(master,id,all.filter(item=>!excluded.has(item.key)).map(item=>item.choice),template.value);
    } catch(error){count.textContent='0';warn(error);return;}
    const lookup=new Map(planned.map(item=>[item.key,item]));
    const visible=all.map(item=>lookup.get(item.key)??item).filter(matching);
    count.textContent=ui('待导出 ','Export ')+planned.length+' / '+all.length+ui(' · 筛选 ',' · Showing ')+visible.length;
    count.dataset.total=all.length;count.dataset.included=planned.length;count.dataset.visible=visible.length;
    const total=Math.max(1,Math.ceil(visible.length/limit));page=Math.max(0,Math.min(total-1,page));
    const prev=button('‹',()=>{page--;draw();}),next=button('›',()=>{page++;draw();});
    prev.disabled=!page;next.disabled=page+1>=total;
    pages.append(prev,el('small','',(page+1)+' / '+total),next);
    const thumbnails=[];
    for(const item of visible.slice(page*limit,(page+1)*limit)) {
      const card=el('article','combination');card.dataset.combination=item.key;
      const data=el('div','comboData'),thumb=button(ui('预览','Preview'),safe(()=>load(thumb,item,seq)));
      thumb.className='comboThumbnail';
      const chosen=included(!excluded.has(item.key),item.file,include=>{
        if(include)excluded.delete(item.key);else excluded.add(item.key);draw();
      });
      chosen.title=item.file;
      data.append(chosen,el('small','',[item.params.variant,item.params.size,item.params.locale].join(' · ')));
      const checked=results.get(item.key);
      if(checked) {
        if(checked.checked)data.append(el('small',checked.issues.length?'':'passed',
          (checked.checked<checked.total?ui('抽帧预检','Sampled'):ui('逐帧预检','Full check'))+' · '+checked.checked+' / '+checked.total+ui(' 帧',' f')));
        for(const issue of checked.issues) {
          const label=ui(...(alerts[issue.kind]??alerts.invalid));
          const detail=issue.message?.startsWith(label+' · ')?issue.message.slice(label.length+3):issue.message;
          const action=button([label,issue.name,detail].filter(Boolean).join(' · '),safe(()=>edit(item.choice,issue)),'issue');
          action.dataset.issue=issue.kind;data.append(action);
          if(issue.kind==='missing')data.append(fixAsset(ctx,item,issue));
        }
        if(!checked.issues.some(issue=>['missing','glyph','invalid'].includes(issue.kind)))thumbnails.push([thumb,item]);
      }
      const open=button(ui('单独精修','Edit'),safe(()=>edit(item.choice)));
      open.dataset.adjust='';card.append(thumb,data,open);grid.append(card);
    }
    thumbControl=new AbortController();
    void (async()=>{for(const [thumb,item] of thumbnails) {
      if(seq!==renderId||!work.isConnected)return;
      await load(thumb,item,seq).catch(()=>{});
    }})();
  }
  async function load(thumb,item,seq) {
    if(thumb.disabled||!work.isConnected)return;
    thumb.disabled=true;thumb.textContent='…';
    try {
      const {compare:[image]}=await api({action:'previews',id,frame,doc:master,choices:[item.choice]},thumbControl.signal);
      if(seq!==renderId)return;
      const img=el('img');img.alt=item.file;img.src=image.src;
      thumb.replaceChildren(img);thumb.title=ui('查看大图','View preview');
      thumb.onclick=()=>{
        const view=el('dialog','previewCombo'),full=el('img');full.src=image.src;full.alt=item.file;
        view.append(full,el('p','',item.file),button(ui('关闭','Close'),()=>view.close()));
        view.onclose=()=>view.remove();document.body.append(view);view.showModal();
      };
    } catch(err) {
      thumb.textContent=ui('预览失败','Error');thumb.title=err.message;
      if(err.name!=='AbortError'&&seq===renderId)warn(err);
    } finally {thumb.disabled=false;}
  }
  async function inspect() {
    if(!planned.length)throw Error(ui('请先选择组合','Select combinations'));
    const before=read();
    const checked=await run(ui('正在逐项检查…','Checking combinations…'),async signal=>{
      const available=new Set((await (await fetch('/library',{signal})).json()).map(f=>f.path));
      const entries=[];
      for(const [i,item] of planned.entries()) {
        signal.throwIfAborted();
        warn(ui('预检 ','Checking ')+(i+1)+' / '+planned.length);
        try {
          const check=inspectEdition(master,id,item.choice,registry,{available,measure:textWarnings,
            durations:mediaWarnings,full:planned.length<=24&&(ctx.base.duration??ctx.base.timing.duration)<=1800});
          entries.push([item.key,check]);
        }catch(error){entries.push([item.key,{issues:[{kind:'invalid',message:error.message}]}]);}
        if(i%3===0)await new Promise(resolve=>requestAnimationFrame(()=>resolve()));
      }
      return entries;
    });
    if(!checked)return;
    assertFresh(before,read());
    for(const [key,check] of checked)results.set(key,check);
    draw();
  }
  template.oninput=()=>{prefs.template=template.value;draw();};
  filter.oninput=()=>{prefs.search=filter.value;page=0;draw();};problems.onchange=()=>{page=0;draw();};
  dialog.addEventListener('close',()=>thumbControl?.abort(),{once:true});
  draw();
}
