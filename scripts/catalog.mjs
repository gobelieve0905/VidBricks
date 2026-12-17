import fs from 'node:fs';
import path from 'node:path';
import {bundle,root} from '../runtime/build.mjs';
const {script}=await bundle('src/art.tsx');
const {default:registry}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'));
const text=JSON.stringify([...registry.values()].map(({name,version,props,content,cue})=>({
  name,version,props,content,...(cue?{audio:true}:{})
})),null,2)+'\n';
const file=path.join(root,'src/builtins.json');
if (process.argv.includes('--check')) {
  if (text!==fs.readFileSync(file,'utf8')) throw Error('工具与绘制组件声明不一致，请运行 node scripts/catalog.mjs');
} else fs.writeFileSync(file,text);
