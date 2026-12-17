import {production,axes,editionKey,selection} from './editions.mjs';
import {selectScene} from './scene.mjs';

export const pattern='{seq}_{variant}_{size}_{locale}';
export function combinations(selected) {
  let choices=[{}];
  for(const axis of axes) {
    const picked=[...new Set(selected?.[axis]??[])];
    if(choices.length*picked.length>5000)throw Error('单批最多 5000 个组合，请缩小选择范围');
    choices=choices.flatMap(choice=>picked.map(id=>id?{...choice,[axis]:id}:choice));
  }
  return choices;
}

export function filename(text,suffix='') {
  let name=text.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').trim().replace(/[. ]+$/,'');
  if(!name)name='video';
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='_'+name;
  const encoder=new TextEncoder();
  let bytes=0,value='';
  for(const char of name) {
    bytes+=encoder.encode(char).length;
    if(bytes>162-suffix.length||value.length+char.length>120-suffix.length)break;
    value+=char;
  }
  return (value.replace(/[. ]+$/,'')||'video')+suffix;
}
export function planRows(doc,id,choices,template=pattern) {
  if(!Array.isArray(choices)||choices.length>5000||typeof template!=='string'||!template.trim()||template.length>200)
    throw Error('组合数量或文件命名模板无效');
  const data=production(doc,id);
  const source=selectScene(doc.manifest,id);
  const names=new Set(),next=new Map(),keys=new Set();
  return choices.map((choice,i)=>{
    if(!choice||typeof choice!=='object'||Array.isArray(choice)||Object.keys(choice).some(k=>!axes.includes(k)||typeof choice[k]!=='string'))
      throw Error('无效的版本组合');
    const key=editionKey(choice);
    if(keys.has(key))throw Error('组合重复');
    keys.add(key);
    const items=Object.fromEntries(selection(data,choice).map(({axis,item})=>[axis,item]));
    const {width,height}=items.size??source;
    const params={id,seq:String(i+1).padStart(3,'0'),variant:items.variant?.name??'Master',size:items.size?.name??width+'x'+height,
      locale:items.locale?.name??'Source',width,height};
    let raw=template.replace(/\{(\w+)\}/g,(_,k)=>{
      if(!Object.hasOwn(params,k))throw Error('未知文件名字段 '+k);
      return params[k];
    }).replace(/\.mp4$/i,'');
    const base=filename(raw);
    let value=base,n=next.get(base.toLowerCase())??2;
    while(names.has(value.toLowerCase()))value=filename(base,'-'+n++);
    next.set(base.toLowerCase(),n);
    names.add(value.toLowerCase());
    return {key,choice,params,file:value+'.mp4'};
  });
}
