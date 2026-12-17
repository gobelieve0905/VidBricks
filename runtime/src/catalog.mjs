import {register} from './contract.mjs';

// Schema and implementation are separate. Only browser bundles import project
// drawings. The host validates the same declarations without executing them.
export function extendCatalog(builtins,manifest,drawings) {
  const custom=manifest.components??[];
  if (!Array.isArray(custom)) throw Error('组件声明必须是数组');
  if (!custom.length) return builtins;
  if (!manifest.art) throw Error('缺少画面组件入口 art');
  return register([...builtins.values(),...custom.map(({name,version,props,content,legacy})=>({
    name,version,props,content,legacy:legacy===true,
    render:drawings===undefined?()=>null:Object.hasOwn(drawings,name)?drawings[name]:undefined
  }))]);
}
