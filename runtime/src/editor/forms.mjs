import {ui} from '../../../src/language.mjs';
import {icon} from './icons.mjs';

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
