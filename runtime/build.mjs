import path from 'node:path';
import {build} from 'esbuild';
import {audit} from './rights.mjs';

export const root = import.meta.dirname;
const allowed = new Set(['react','react-dom','scheduler']);

export async function bundle(entry,{plugins=[],alias={}}={}) {
  const {notices} = audit('runtime');
  const result = await build({absWorkingDir:root,entryPoints:[entry],bundle:true,format:'esm',
    write:false,logLevel:'silent',metafile:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
    alias,plugins:[...plugins,{name:'independent',setup(b){
      b.onResolve({filter:/^(remotion($|\/)|@remotion\/)/},args=>{
        throw Error('不支持的运行时依赖 '+args.path);
      });
    }}]});
  const used = new Set();
  const inputs = Object.keys(result.metafile.inputs);
  for (const input of inputs) {
    const parts = input.replaceAll('\\','/').split('/');
    if (!parts.includes('node_modules')) continue;
    if (parts.lastIndexOf('node_modules')!==0 || !allowed.has(parts[1]))
      throw Error('预览引用未经核对的依赖 '+input);
    used.add(parts[1]);
  }
  const licenses = [...used].sort().map(name=>{
    const text = notices.get('node_modules/'+name);
    if (!text) throw Error('缺少预览声明 '+name);
    return '/*! '+text+'*/';
  });
  return {script:result.outputFiles[0].text+'\n'+licenses.join('\n'),inputs};
}
