// Sparse overrides use arrays of keys, so object IDs never become code, dotted
// strings or JSON-pointer paths. Keyframes and other ordered arrays are atomic.
export const same=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
const map=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const valid=path=>Array.isArray(path)&&path.length>0&&path.length<=30&&path.every(key=>
  typeof key==='string'&&key.length>0&&!['__proto__','prototype','constructor'].includes(key));

export function differences(before,after,path=[],out=[]) {
  if(before===after)return out;
  if((map(before)||before===undefined)&&(map(after)||after===undefined)) {
    const keys=new Set([...Object.keys(before??{}),...Object.keys(after??{})]);
    if(keys.size) {
      for(const k of keys)differences(before?.[k],after?.[k],[...path,k],out);
      return out;
    }
  }
  if(!same(before,after))out.push({path,...(before!==undefined?{before}:{}),...(after!==undefined?{value:after}:{remove:true})});
  return out;
}

export function atPath(doc,path) {
  if(!valid(path))throw Error('无效的修改路径');
  return path.reduce((v,key)=>map(v)&&Object.hasOwn(v,key)?v[key]:undefined,doc);
}
export function patch(doc,changes) {
  if(!Array.isArray(changes))throw Error('修改列表无效');
  if(!changes.length)return doc;
  const next=structuredClone(doc);
  for(const change of changes) {
    const {path,remove,value}=change;
    if(!valid(path)||remove!==true&&value===undefined)throw Error('无效的修改记录');
    let obj=next;
    for(const key of path.slice(0,-1)) {
      if(!Object.hasOwn(obj,key)) obj[key]={};
      if(!map(obj[key]))throw Error('修改路径已失效 '+path.join(' / '));
      obj=obj[key];
    }
    if(remove)delete obj[path.at(-1)];
    else obj[path.at(-1)]=structuredClone(value);
  }
  return next;
}
