import {engineImport} from '../src/legacy-identity.mjs';
import path from 'node:path';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {audit} from './rights.mjs';

export const root = import.meta.dirname;
const allowed = new Set(['react','react-dom','scheduler']);
const normalizeInput = input => String(input).replaceAll('\\','/');

export function digestInputManifest(inputs,sources) {
  const rows=Object.keys(inputs).map(input=>{
    const name=normalizeInput(input);
    let data;
    if(name.startsWith('drawing:')) data=sources?.get(name.slice('drawing:'.length))??sources?.get(input.slice('drawing:'.length));
    else {
      const file=path.resolve(root,name);
      if(fs.statSync(file,{throwIfNoEntry:false})?.isFile())data=fs.readFileSync(file);
    }
    return {input:name,bytes:inputs[input].bytes,sha256:data===undefined?null:createHash('sha256').update(data).digest('hex'),
      imports:(inputs[input].imports??[]).map(item=>normalizeInput(item.path??item)).sort()};
  }).sort((a,b)=>a.input.localeCompare(b.input));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

export async function bundle(entry,{plugins=[],alias={},onInputs,inputSources,sources}={}) {
  const {notices} = audit('runtime');
  const result = await build({absWorkingDir:root,entryPoints:[entry],bundle:true,format:'esm',
    write:false,logLevel:'silent',metafile:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
    alias,plugins:[...plugins,{name:'independent',setup(b){
      b.onResolve({filter:engineImport},args=>{
        throw Error('不支持的运行时依赖 '+args.path);
      });
    }}]});
  onInputs?.(result.metafile.inputs);
  const used = new Set();
  const inputKeys = Object.keys(result.metafile.inputs);
  const inputs = inputKeys.map(normalizeInput).sort();
  for (const input of inputKeys) {
    const parts = input.replaceAll('\\','/').split('/');
    if (!parts.includes('node_modules')) continue;
    const name=parts[parts.lastIndexOf('node_modules')+1];
    if (!parts.slice(0,parts.indexOf('node_modules')).every(part=>part==='..') || !allowed.has(name))
      throw Error('预览引用未经核对的依赖 '+input);
    used.add(name);
  }
  const licenses = [...used].sort().map(name=>{
    const text = notices.get('node_modules/'+name);
    if (!text) throw Error('缺少预览声明 '+name);
    return '/*! '+text+'*/';
  });
  return {script:result.outputFiles[0].text+'\n'+licenses.join('\n'),inputs,
    inputDigest:digestInputManifest(result.metafile.inputs,inputSources??sources)};
}
