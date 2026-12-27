import {ui} from '../../../src/language.mjs';
import {icon} from './icons.mjs';

// The first or last IME key can arrive outside compositionstart/end.
export function imeKey(event) {
  return event.isComposing||event.keyCode===229;
}

export function submitKey(event) {
  return event.key==='Enter'&&!event.defaultPrevented&&!event.repeat&&!imeKey(event);
}

export function el(tag,cls='',text) {
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!==undefined)node.textContent=text;
  return node;
}
export function button(label,fn,cls='') {
  const b=el('button',cls,label);
  b.type='button';b.onclick=fn;
  return b;
}
export function field(key,label,control) {
  const node=el('label','formField',label);
  control.dataset.field=key;
  control.setAttribute('aria-label',label);
  node.append(control);
  return node;
}
export function input(value='',type='text',min,max,step) {
  const n=el('input');n.type=type;
  if(type==='checkbox')n.checked=!!value;else n.value=value;
  if(min!==undefined)n.min=min;
  if(max!==undefined)n.max=max;
  if(step!==undefined)n.step=step;
  return n;
}
export function dropdown(items,value) {
  const n=el('select');
  for(const item of items) {
    const [v,label]=Array.isArray(item)?item:[item,item];
    n.add(new Option(label,v));
  }
  if(value!==undefined)n.value=value;
  return n;
}
let answerSequence=0;
export function answerField({choices,descriptions,multiple,allowOther,placeholder,prefill,fields}){
  if(fields)return formFields(fields);
  if(!choices?.length){
    const text=el('textarea');
    text.placeholder=placeholder||ui('输入回复','Enter your reply');
    text.value=prefill??'';
    return text;
  }
  const group=el('fieldset','questionChoices');
  group.append(el('legend','',multiple?ui('可多选','Select one or more'):ui('选择一项','Choose one')));
  const name='question-'+(++answerSequence);
  function option(value,label,description){
    const row=el('label'),control=input('',multiple?'checkbox':'radio');
    control.value=value;control.name=name;
    const copy=el('span','',label);
    if(description)copy.append(el('small','',description));
    row.append(control,copy);group.append(row);
    return control;
  }
  const controls=choices.map((v,i)=>option(v,v,descriptions?.[i]));
  const custom=el('textarea');
  if(allowOther){
    const other=option('',ui('其他，自行填写','Other'));
    controls.push(other);
    custom.placeholder=custom.ariaLabel=ui('填写自己的答案','Write your own answer');
    custom.hidden=true;
    group.append(custom);
    group.addEventListener('change',()=>{
      custom.hidden=!other.checked;
      if(other.checked&&document.activeElement===other){
        custom.focus({preventScroll:true});
        group.closest('.agentExchange')?.querySelector('.agentReplyActions')?.scrollIntoView({block:'nearest'});
      }
    });
  }
  Object.defineProperty(group,'value',{get(){
    const values=controls.filter(n=>n.checked).map(n=>n.value||custom.value.trim());
    if(values.some(v=>!v))return multiple?[]:'';
    return multiple?values:values[0]??'';
  }});
  return group;
}

function formFields(fields){
  const group=el('div','questionForm'),readers=[];
  group.append(el('small','',ui('回复前请核对内容。请勿填写密码、密钥或支付凭据。','Review before sending. Do not enter passwords, keys or payment credentials.')));
  for(const f of fields){
    const title=f.title+(f.required?' *':'');
    const row=el('div','questionField');
    row.append(el('strong','',title));
    if(f.description)row.append(el('small','',f.description));
    if(f.type==='array'){
      const checks=f.choices.map((value,i)=>{
        const label=el('label'),check=input(Array.isArray(f.initial)&&f.initial.includes(value),'checkbox');
        label.append(check,el('span','',f.labels[i]));row.append(label);
        return check;
      });
      readers.push(out=>{
        const values=f.choices.filter((v,i)=>checks[i].checked);
        if(!values.length&&!f.required)return true;
        if(!values.length||values.length<f.minItems||values.length>f.maxItems)return false;
        out[f.key]=values;return true;
      });
    }else{
      let control;
      const choices=f.type==='boolean'?[true,false]:f.choices;
      if(choices){
        const labels=f.labels??[ui('是','Yes'),ui('否','No')];
        control=dropdown([['',ui('请选择','Select')],...labels.map((label,i)=>[String(i),label])]);
        if(choices.includes(f.initial))control.value=String(choices.indexOf(f.initial));
      }else{
        const numeric=f.type!=='string';
        control=input(f.initial??'',numeric?'number':f.format==='email'?'email':f.format==='uri'?'url':'text',
          f.min,f.max,numeric?(f.type==='integer'?1:'any'):undefined);
      }
      control.ariaLabel=title;control.required=f.required;
      row.append(control);
      readers.push(out=>{
        if(!control.validity.valid)return false;
        if(!control.value)return !f.required;
        const v=choices?choices[Number(control.value)]:control.type==='number'?control.valueAsNumber:control.value;
        if(typeof v==='string'&&(v.length<f.minLength||v.length>f.maxLength))return false;
        out[f.key]=v;return true;
      });
    }
    group.append(row);
  }
  Object.defineProperty(group,'value',{get(){
    const out=Object.create(null);
    return readers.every(read=>read(out))?JSON.stringify(out):'';
  }});
  return group;
}
export function modal(id,label,glyph='layers') {
  const dialog=el('dialog','studioDialog');dialog.id=id;
  const head=el('header');
  head.innerHTML=icon(glyph,19);
  const close=button('',()=>dialog.close(),'close');
  close.setAttribute('aria-label',ui('关闭','Close'));close.innerHTML=icon('close');
  head.append(el('strong','',label),close);
  const main=el('section','dialogBody'),footer=el('footer');
  const message=el('output','warning');
  message.setAttribute('aria-live','polite');
  footer.append(message);
  dialog.append(head,main,footer);
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const warn=err=>message.textContent=err?.message??err??'';
  const safe=fn=>async(...args)=>{try{await fn(...args);}catch(err){warn(err);}};
  return {dialog,head,main,footer,message,warn,safe,show:()=>dialog.showModal()};
}
