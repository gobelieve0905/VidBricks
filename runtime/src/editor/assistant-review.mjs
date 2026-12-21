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

const fieldNames={x:'水平位置',y:'垂直位置',scale:'缩放',text:'文字',color:'颜色',asset:'素材',
  opacity:'透明度 / 音量',shift:'时移',in:'入点',out:'出点',parent:'分组',order:'层级',keys:'关键帧',name:'名称',
  props:'属性',typography:'排版',animation:'动画',enter:'入场',exit:'退场',hidden:'隐藏',exists:'图层',timing:'时序'};
export function conflictText(c){
  if(c.override)return c.name+' · '+(c.layer===null?ui('手调时序将被替换','Timing overrides will be replaced'):
    ui('整片替换会覆盖已有调整','Replacing the video will overwrite existing edits'));
  const name=c.manualPath.map(k=>ui(fieldNames[k]??k,k)).join(' / ');
  const short=v=>stringify(v).slice(0,70);
  return c.name+' · '+name+' · '+c.from+'–'+(c.to-1)+ui(' 帧',' f')+'\n'+
    (c.path[0]==='exists'?ui('图层将被替换或删除','Layer replacement or deletion'):
      short(c.before)+' → '+short(c.value));
}

export function renderReview({current,live,scene,studio,read,versions,card,right,conflict,prompt,task,
  safe,busy,selectVersion,togglePreview,writePrompt,reset}){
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
  if(result.previewOnly&&!result.conflict)right.append(el('p','',ui('独立方案，仅预览。原稿保持不变。','Independent preview. Your draft is unchanged.')));
  if(result.conflict){
    conflict.hidden=false;
    conflict.append(el('p','',result.conflict.reason));
    for(const option of result.conflict.options)conflict.append(button(option.label,()=>{
      togglePreview(false);
      writePrompt(option.prompt);
      prompt.focus();
    }));
  }
  if(result.progress?.report?.reuseNotice)right.append(el('p','warning',result.progress.report.reuseNotice));
  if(result.summary)right.append(el('p','',result.summary));
  for(const note of result.warnings??[])right.append(el('p','warning',note));
  if(result.visual&&!result.visual.changed)right.append(el('small','',ui('此抽检帧未见画面差异，请查看事件前后。','No difference at this frame. Check adjacent frames.')));
  const details=el('details','aiDiff');
  details.append(el('summary','',ui('查看修改','Changes')+' · '+changes.length));
  if(current.assessment?.length){
    const review=el('details','briefReview');
    review.append(el('summary','',ui('逐条核对','Review requirements')));
    const states={changed:ui('有变化，待核对','Changed · check'),conflict:ui('保留项冲突','Conflict'),
      unverified:ui('未核实落实情况','Unverified'),review:ui('需要确认','Confirm')};
    for(const row of current.assessment){
      review.append(el('p','', '#'+row.number+' · '+row.value+' · '+states[row.state]));
      for(const c of row.actual.slice(0,8))review.append(el('small','',c.layer+' · '+c.path.join('.')+' · '+c.from+'–'+(c.to-1)+'f'));
    }
    review.append(button(ui('修订要求并放弃旧预览','Revise and discard preview'),()=>{
      if(busy()||prompt.value.trim()&&prompt.value!==current.brief&&!confirm(ui('替换输入框中的要求？','Replace the current brief?')))return;
      reset();writePrompt(current.brief);task.open=true;prompt.focus();
    }));
    right.append(review);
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
  if(changes.length||validation)right.append(details);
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
  (result.summary?details:right).append(summary);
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

export function renderThread({thread,conversation,editing,steps,safe,back,lastApply,read}){
  const list=conversation();
  thread.hidden=!editing()||!list.length;
  thread.replaceChildren();
  if(thread.hidden)return;
  const bar=el('div','aiThreadBar');
  bar.append(el('strong','',ui('本次对话','Conversation')+' · '+list.length));
  const rollback=button(steps.length?ui('撤回上轮','Undo turn'):ui('撤回应用','Undo apply'),safe(back));
  rollback.id='aiBack';
  rollback.hidden=!steps.length&&lastApply?.master!==read().master;
  bar.append(rollback);
  thread.append(bar);
}
