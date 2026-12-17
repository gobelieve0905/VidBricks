import {register} from './contract.mjs';

// Schema and implementation are separate. Only browser bundles import project
// drawings. The host validates the same declarations without executing them.
export function extendCatalog(builtins,manifest,drawings) {
  const custom=manifest.components??[];
  if (!Array.isArray(custom)) throw Error('组件声明必须是数组');
  if (!custom.length) return builtins;
  if (!manifest.art) throw Error('缺少画面组件入口 art');
  const legacy=new Set(custom.filter(c=>c.legacy===true).map(c=>c.name));
  const base=[...builtins.values()].filter(c=>c.cue||!legacy.has(c.name));
  return register([...base,...custom.map(({name,version,props,content,legacy,renderer})=>({
    name,version,props,content,legacy:legacy===true,renderer,
    render:drawings===undefined?()=>null:Object.hasOwn(drawings,name)?drawings[name]:undefined
  }))]);
}
