import {ui} from '../../../src/language.mjs';
import {aiMessage,scopeMessage} from './ai-message.mjs';
import {creationSteps} from './creation-steps.mjs';
import {lengthOf} from '../insert.mjs';
import {properties,protection,assertFresh} from '../guard.mjs';
import {button,el} from './forms.mjs';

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
export function protectTools({scene,read,ids,commit,warn,section}) {
  // Existing projects may still have per-property locks. Allow removal only.
  const graph=read().bound.graph;
  const keys=new Set(ids.flatMap(id=>graph.nodes.get(id)?.protect??[]));
  if(!keys.size)return;
  const box=section();
  for(const key of keys){
    const label=ui(properties[key],key);
    const release=button(ui('解除保护 · '+label,'Unlock '+label),()=>{
      try {commit(protection(scene,read().draft,ids,[key],false));}
      catch(error){warn(error);}
    });
    release.dataset.unlock=key;
    box.append(release);
  }
}

const fieldNames={x:'水平位置',y:'垂直位置',scale:'缩放',scaleX:'宽度',scaleY:'高度',text:'文字',color:'颜色',asset:'素材',
  opacity:'透明度 / 音量',shift:'时移',in:'入点',out:'出点',parent:'分组',order:'层级',keys:'关键帧',name:'名称',
  props:'属性',typography:'排版',animation:'动画',enter:'入场',exit:'退场',hidden:'隐藏',exists:'图层',timing:'时序'};
const property=path=>path.map(k=>ui(fieldNames[k]??k,k)).join(' / ');
const span=({from,to})=>from+'–'+(to-1)+ui(' 帧',' f');
const short=v=>{const s=stringify(v);return s.length>70?s.slice(0,69)+'…':s;};
export function conflictText(c){
  const name=property(c.manualPath??c.path);
  const layer=c.dependent?c.name+' · '+property(c.path)+' → '+c.dependentName:c.name;
  if(c.path[0]==='duration')return layer+' · '+name+' · '+span(c)+ui(' 超出新时长',' exceeds new duration');
  return layer+' · '+name+' · '+span(c)+(c.override?ui(' · 已有调整',' · Existing override'):'')+'\n'+
    (c.path[0]==='exists'?ui('图层将被替换或删除','Layer replacement or deletion'):
      short(c.before)+' → '+short(c.value));
}

function impactPanel({current,review,split,studio,togglePreview,safe}){
  const {changes,effects,duration:[before,after],retained,affected,shots,removed}=review;
  const {result}=current,scope=current.scope??result.scope;
  const layers=new Map(studio.sequences().map(n=>[n.id,n]));
  const field=c=>c.path[0]==='opacity'?(layers.get(c.layer)?.audio?ui('音量','Volume'):ui('透明度','Opacity')):property(c.path);
  const box=el('details','aiDiff aiImpact');
  const area=scope?.kind==='selection'?ui('选中 ','Selection ')+scope.ids.length:
    Number.isInteger(scope?.from)&&scope.kind!=='all'?span(scope):ui('整片','Whole video');
  box.append(el('summary','',area+' · '+ui('影响图层 ','Affected layers ')+affected.length+
    ' · '+ui('保留手调 ','Manual edits kept ')+retained.length));
  const jump=(text,frame)=>button(text,safe(async()=>{
    togglePreview(true);await studio.seekPreview(Math.max(0,Math.min(after-1,frame)));
  }));
  if(before!==after)box.append(el('p','',ui('总帧数 ','Frames ')+before+' → '+after+
    (after<before?ui(' · 原稿尾段 ',' · Draft tail ')+span({from:after,to:before})+ui(' 超出新时长',' exceeds new duration'):'')));
  if(shots)for(const [i,list] of shots.entries())for(const shot of list){
    const text=(i?ui('候选 ','Preview '):ui('原稿 ','Draft '))+(shot.name??'')+' · '+span(shot)+' · '+(shot.to-shot.from)+ui(' 帧',' f');
    box.append(i?jump(text,shot.from):el('p','',text));
  }
  if(removed)box.append(el('p','warning',ui('有原图层被移除，无法按名称继承手调。','Some layers were removed. Manual edits cannot be matched by name.')));
  const coverage=result.coverage;
  if(coverage?.missing?.length){
    const gaps=el('details');
    gaps.append(el('summary','',ui('未复核区间 ','Unreviewed intervals ')+coverage.missing.length));
    for(const gap of coverage.missing)gaps.append(jump(span(gap),gap.from));
    box.append(gaps);
  }else if(!coverage)box.append(el('small','',ui('本版无逐帧复核记录','No frame review recorded for this version')));
  if(retained.length){
    const list=el('details');
    list.append(el('summary','',ui('保留的手调','Manual edits kept')));
    for(const m of retained)list.append(el('p','',(layers.get(m.layer)?.name??m.layer??ui('合成','Composition'))+' · '+field(m)+' · '+span(m)));
    box.append(list);
  }
  for(const e of effects){
    const time=([from,to])=>to>from?span({from,to})+' ('+(to-from)+')':ui('无有效帧','No active frames');
    const cause=[...new Set(e.causes.map(c=>c.name))].join(' / ');
    const label=(e.audio?ui('声音 ','Audio '):'')+(cause?cause+' → ':'')+e.name;
    box.append(jump(label+(e.moved?' · '+time(e.before)+' → '+time(e.value):ui(' · 父组变换',' · Parent transform')),e.value[0]));
  }
  const chosen=new Set();
  const partial=button(ui('预览勾选的修改','Preview selected changes'),safe(async()=>{
    partial.disabled=true;
    try{await split([...chosen]);}finally{partial.disabled=!chosen.size;}
  }));
  partial.disabled=true;partial.dataset.previewSelection='';
  for(const c of changes){
    const line=el('div','impactRow'),label=el('label');
    if(result.native&&result.proof&&!result.previewOnly&&c.layer&&
      !['exists','component','parent','family','order','anchor','link'].includes(c.path[0])){
      const pick=el('input');pick.type='checkbox';
      pick.dataset.layer=c.layer;pick.dataset.property=c.path.join('.');
      pick.onchange=()=>{if(pick.checked)chosen.add(c);else chosen.delete(c);partial.disabled=!chosen.size;};
      label.append(pick);
    }
    const text=el('span','',c.name+' · '+field(c)+'\n'+short(c.before)+' → '+short(c.value));
    text.title=(c.layer??'')+' · '+stringify(c.before)+' → '+stringify(c.value);
    label.append(text);line.append(label,jump(span(c),c.from));box.append(line);
  }
  if(box.querySelector('input')){
    box.append(el('small','',ui('关联修改无法单独采用时保留原版。','Inseparable edits stay in the original version.')),partial);
  }
  return box;
}

export function renderReview({current,live,scene,studio,read,versions,card,right,conflict,prompt,task,review,split,
  safe,selectVersion,togglePreview,reuse,reset}){
  const {result}=current;
  const {changes=[],outside=[],conflicts=[],affected=[],compare}=result;
  if(result.next){
    const composition=result.next.manifest.compositions.find(c=>c.id===scene.id);
    card.append(el('strong','',ui('预览 ','Preview ')+'V'+current.number+' · '+composition.width+' × '+composition.height+' · '+
      +(lengthOf(composition)/composition.fps).toFixed(2)+' s · '+composition.fps+' fps'));
    if(versions.length>1){
      const list=el('div','versionList');
      for(const branch of versions){
        const step=branch.at(-1),version=button('V'+step.number,safe(()=>selectVersion(branch)));
        version.ariaPressed=String(step===current);
        version.title=step.turn?.prompt||step.result.progress?.prompt||version.textContent;
        list.append(version);
      }
      card.append(list);
    }

  }
  const impact=review&&impactPanel({current,review,split,studio,togglePreview,safe});
  if(impact)right.append(impact);
  if(result.previewOnly&&!result.conflict)right.append(el('p','',ui('独立方案，仅预览。原稿保持不变。','Independent preview. Your draft is unchanged.')));
  if(result.conflict){
    conflict.hidden=false;
    conflict.append(el('p','',result.conflict.reason));
    for(const option of result.conflict.options)conflict.append(button(option.label,()=>
      reuse(option.prompt,()=>togglePreview(false))));
  }
  if(result.progress?.report?.reuseNotice)right.append(el('p','warning',result.progress.report.reuseNotice));
  if(result.summary)right.append(el('p','',result.summary));
  for(const note of result.warnings??[])right.append(el('p','warning',note));
  if(result.visual&&!result.visual.changed)right.append(el('small','',ui('此抽检帧未见画面差异，请查看事件前后。','No difference at this frame. Check adjacent frames.')));
  const details=el('details','aiDiff');
  details.append(el('summary','',changes.length?ui('查看修改','Changes')+' · '+changes.length:ui('查看对比与检查记录','Compare and review')));
  if(current.assessment?.length){
    const list=el('details','briefReview');
    list.append(el('summary','',ui('逐条核对','Review requirements')+' · '+current.assessment.length));
    if(current.assessment[0].unavailable)list.append(el('small','warning',
      ui('无法对比本轮图层，请核对原稿与预览。','Layer comparison unavailable. Check the draft and preview.')));
    for(const row of current.assessment){
      list.append(el('p','', '#'+row.number+' · '+row.value));
      if(!row.actual.length)continue;
      const evidence=el('details');
      evidence.append(el('summary','',ui('本轮引用图层的修改','Changes to mentioned layers this turn')+' · '+row.actual.length));
      evidence.ontoggle=()=>{
        if(!evidence.open||evidence.childElementCount>1)return;
        for(const c of row.actual)evidence.append(el('small','',c.layer+' · '+property(c.path)+' · '+span(c)));
      };
      list.append(evidence);
    }
    list.append(button(ui('修订要求并放弃旧预览','Revise and discard preview'),()=>
      reuse(current.brief,()=>{reset();task.open=true;})));
    if(impact)list.append(button(ui('查看整份预览的修改','See all preview changes'),()=>{
      impact.open=true;
      impact.firstElementChild.focus();
    },'allChanges'));
    right.append(list);
  }
  const validation=result.progress?.report?.validation;
  if(validation){
    const requirements=validation.requirements;
    const status=validation.gameplay==='passed'?ui('已发生事件通过','Observed events passed'):
      requirements?.items.some(i=>i.kind==='gameplay'&&i.status==='passed')?ui('操作画面已核对','Action frames checked'):
      validation.action||!requirements?ui('玩法未验证','Gameplay unverified'):undefined;
    details.append(el('p','',[ui('结构通过','Structure passed'),status,ui('视觉待审','Visual review needed')].filter(Boolean).join(' · ')));
    for(const item of requirements?.items??[]){
      if(item.status!=='passed')right.append(el('p','warning',ui('需求仍待核对','Requirements still pending')+' · '+item.reason));
      else details.append(el('p','',item.reason));
    }
    const witness=validation.action?.witness;
    if(witness)details.append(el('small','',ui('独显与合成画面均有变化','Changes in both isolated and full frames')+
      ' · '+witness.from+'–'+witness.to+'f · '+witness.ids.join(' / ')));
    for(const note of [...validation.missing,...validation.warnings])details.append(el('p','warning',note));
  }
  if(live&&result.progress?.agent&&result.progress.report?.frames?.length){
    right.append(creationSteps({scene:result.next.manifest.compositions.find(c=>c.id===scene.id),
      values:result.next.values,report:result.progress.report,studio,safe,show:()=>togglePreview(true),details,prompt}));
  }
  if(changes.length||validation||result.summary&&(compare||outside.length||conflicts.length))right.append(details);
  if(compare)(result.summary?details:right).append(comparison(compare));
  for(const pair of result.adjacent??[])details.append(comparison(pair));
  if(result.snapshot)right.append(el('small','',ui('已留快照 · ','Snapshot kept · ')+new Date(result.snapshot.date).toLocaleString(document.documentElement.lang)));

  if(result.progress?.report?.sources?.length||Object.keys(result.drawings??{}).length){
    right.append(el('p','aiSourceNotice',ui('含可编辑 TSX 组件，保存时写入独立目录。','Editable TSX components are saved in a separate folder.')));
    for(const [file,text] of Object.entries(result.drawings??{})){
      const source=el('details','aiSource');
      source.append(el('summary','',file));
      source.ontoggle=()=>source.open?source.append(el('pre','',text)):source.querySelector('pre')?.remove();
      right.append(source);
    }
  }
  const summary=el('small','',ui('影响图层 ','Affected layers ')+affected.length+' · '+ui('范围外 ','Out of scope ')+outside.length+' · '+ui('冲突 ','Conflicts ')+conflicts.length);
  const rows=read().bound.graph.nodes;
  summary.title=affected.map(id=>rows.get(id)?.name).filter(Boolean).join(' / ');
  if(!review||outside.length||conflicts.length)(result.summary?details:right).append(summary);
  for(const text of [...conflicts.map(aiMessage),...outside.map(id=>scopeMessage(id,studio.sequences()))])
    (result.summary?details:right).append(el('p','warning',text));
  for(const {label,before,after,frame} of changes) {
    const item=el('article','difference');
    item.append(el('strong','',label),el('del','',stringify(before)),el('ins','',stringify(after)));
    if(result.candidate&&Number.isInteger(frame)){
      for(const f of [frame-1,frame,frame+1].filter(f=>f>=0&&f<lengthOf(scene)))
        item.append(button(ui('第 ','Frame ')+f+ui(' 帧',''),safe(async()=>{
          assertFresh(current,read());await studio.seek(f);
        })));
    }
    details.append(item);
  }
}

export function renderThread({thread,turnCount,editing,steps,safe,back,lastApply,read}){
  const total=turnCount();
  thread.hidden=!editing()||!total;
  thread.replaceChildren();
  if(thread.hidden)return;
  const bar=el('div','aiThreadBar');
  bar.append(el('strong','',ui('本次对话','Conversation')+' · '+total));
  const rollback=button(steps.length?ui('撤回上轮','Undo turn'):ui('撤回应用','Undo apply'),safe(back));
  rollback.id='aiBack';
  rollback.hidden=!steps.length&&lastApply?.master!==read().master;
  bar.append(rollback);
  thread.append(bar);
}
