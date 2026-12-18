import {batchEffects,sharedFields,supportsField,templates} from '../effects.mjs';
import {modal,button,field,input,dropdown,el} from './forms.mjs';

export function effectBatch({read,scene,change,selection,refresh}){
  const {generation,bound,current}=read();
  const rows=bound.graph.all.filter(n=>!n.removed&&!n.audio).flatMap(n=>(n.effects??[]).map((f,index)=>({layer:n.id,name:n.name,index,f,locked:n.disabled})));
  if(!rows.length)throw Error('当前合成尚未应用效果，请先给图层添加效果');
  const choices=[...(current.manifest.resources?.portable??[]).filter(t=>t.effect),...templates.map(effect=>({name:'模板 · '+effect.name,effect}))];
  const box=modal('effectBatch','共享参数与批量替换');
  const scope=dropdown([['all','当前合成'],['selected','选中图层']],selection.length?'selected':'all');
  const mode=dropdown([['link','共享参数'],['unlink','解除共享'],['replace','批量替换效果']]);
  const key=dropdown(Object.entries(sharedFields)),dest=dropdown(choices.map((t,i)=>[String(i),t.name]));
  const filter=dropdown([['','全部来源效果'],...[...new Set(rows.map(t=>t.f.name))].map(n=>[n,n])]);
  const keep=input(true,'checkbox'),options=el('div'),list=el('div','publicList'),summary=el('p');
  let visible=[],control;
  const selected=()=>visible.filter(t=>t.check.checked);
  function count(){
    const items=selected();
    summary.textContent='已选 '+items.length+' 个效果，涉及 '+new Set(items.map(t=>t.layer)).size+' 个图层。'+
      ({link:'应用后，编辑任一成员的该参数会同步到组内其他成员。原有分组将被替换。',unlink:'保留当前值，停止同步该参数。',replace:'保留启停状态和叠加顺序，解除被替换实例的参数共享。'})[mode.value];
  }
  function render(){
    const k=key.value,replace=mode.value==='replace';
    visible=rows.filter(t=>(scope.value==='all'||selection.includes(t.layer))&&(!filter.value||filter.value===t.f.name)&&
      (replace||supportsField(t.f,k)&&(mode.value==='link'||t.f.shared?.[k])));
    options.replaceChildren();list.replaceChildren();
    if(replace)options.append(field('target','替换为',dest),field('timing','保留时长、延迟与循环',keep));
    else options.append(field('parameter','参数',key));
    if(mode.value==='link'&&visible.length){
      control=input((visible.find(t=>!t.locked)??visible[0]).f[k],k==='color'?'color':k==='loop'?'checkbox':'number');
      control.step='any';control.required=control.type==='number';
      options.append(field('value','共享值',control));
    }
    const groups=new Map();
    for(const t of visible){
      const check=t.check=input(!t.locked,'checkbox');check.disabled=t.locked;check.onchange=count;
      const token=t.f.shared?.[k];
      if(token&&!groups.has(token))groups.set(token,groups.size+1);
      const line=el('div');
      line.append(check,el('span','',t.name+' / '+(t.index+1)+' · '+t.f.name+(t.locked?'（锁定）':'')),
        el('small','',replace?'':String(t.f[k])+(token?' · 组 '+groups.get(token):'')));
      list.append(line);
    }
    if(!visible.length)list.append(el('p','','没有符合条件的实例，请调整范围、来源或参数'));
    count();
  }
  for(const node of [scope,mode,filter,key])node.onchange=render;
  box.main.append(field('mode','操作',mode),field('scope','范围',scope),field('source','来源效果',filter),options,
    button('全选 / 清空',()=>{const all=visible.some(t=>!t.locked&&!t.check.checked);for(const t of visible)t.check.checked=all&&!t.locked;count();}),list,summary);
  box.footer.append(button('取消',()=>box.dialog.close()),button('应用更改',box.safe(()=>{
    if(read().generation!==generation)throw Error('工程已变化，请关闭并重新打开批量编辑');
    if(mode.value==='link'&&control&&!control.reportValidity())return;
    const value=control?.type==='number'?control.valueAsNumber:control?.type==='checkbox'?control.checked:control?.value;
    const next=batchEffects(current,scene.id,selected(),{mode:mode.value,key:key.value,value,replacement:choices[dest.selectedIndex]?.effect,keepTiming:keep.checked});
    change(next);box.dialog.close();refresh();
  }),'primary'));
  render();box.show();
}
