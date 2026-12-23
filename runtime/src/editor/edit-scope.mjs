import {ui} from '../../../src/language.mjs';

export function editScope(row,count,selected){
  if(selected>1)return ui('多选变换按可改对象生效 · 当前层 ','Batch transforms affect editable targets · Current layer ')+row.name;
  if(row.component==='Video')return ui('成片可整体调整，画内对象没有独立图层','Whole clip only. Objects inside have no separate layers.');
  if(row.group)return ui('调整整组，进入后可单选已有子层','Edit the group or enter to select a child');
  if(row.effects?.some(f=>['burst','steam','stars'].includes(f.type)))return ui('粒子按效果聚合，默认保持合层','Particles stay grouped by default');
  if(count>1)return ui('默认仅此实例 · 同组件 '+count+' 层','This instance by default · '+count+' in family');
  return ui('仅当前图层','Current layer only');
}

// Build the list from live controls so it cannot offer a fabricated property.
export function quickEdit(info,row,bound,selected){
  const box=document.createElement('div'),hint=document.createElement('small');
  hint.textContent=editScope(row,bound.shared(row.family).length,selected);
  box.append(hint);
  const picker=document.createElement('select');
  picker.setAttribute('aria-label',ui('定位可编辑属性','Find editable property'));
  picker.dataset.jump='field';
  picker.add(new Option(ui('定位属性…','Find property…'),''));
  const fields=[];
  for(const control of info.querySelectorAll('details input[aria-label],details textarea[aria-label],details select[aria-label]')){
    if(control.disabled||control.type==='hidden'||control.closest('[hidden]'))continue;
    const group=control.closest('details');
    fields.push(control);
    picker.add(new Option(group.querySelector('summary').textContent+' · '+control.getAttribute('aria-label'),fields.length));
  }
  picker.onchange=()=>{
    const target=fields[Number(picker.value)-1];picker.value='';
    if(!target)return;
    for(let n=target.parentElement;n&&n!==info;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;
    const pane=target.closest('details[data-pane]')?.dataset.pane;
    if(pane&&pane!=='both')info.getRootNode().querySelector('button[data-pane="'+pane+'"]')?.click();
    target.focus();target.scrollIntoView({block:'nearest'});
  };
  if(fields.length)box.append(picker);
  info.firstElementChild.after(box);
}
