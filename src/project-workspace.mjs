import {isProjectData,projectBytes} from './project-size.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from './files.mjs';

const hidden = /^(?:\.|node_modules$|vendor$|dist$|build$|coverage$|auth\.json$|credentials?$|secrets?$|.*lock\.(?:json|yaml)$)/i;
const source = /\.(?:[cm]?[jt]sx?|json|css|scss|svg|md|txt|html|xml|srt|vtt|yaml|yml|toml|csv|glsl|vert|frag)$/i;
export function workspacePath(root, name, directory = false) {
  if (directory && name === '.') return root;
  if (typeof name !== 'string' || name.includes('\\') || name.includes(':') || name.includes('\0') || path.isAbsolute(name)) throw Error('Use a project-relative path');
  const parts = name.split('/');
  if (parts.some(part => !part || part === '..' || hidden.test(part)) || (!directory && !source.test(name))) throw Error('Path is outside editable project sources');
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    const stat = fs.lstatSync(current, {throwIfNoEntry:false});
    if (stat?.isSymbolicLink()) throw Error('Symbolic links are not editable');
    if (stat && (i < parts.length-1 || directory) && !stat.isDirectory()) throw Error('Parent path is not a directory');
    if (stat && i === parts.length-1 && !directory && !stat.isFile()) throw Error('Path is not a file');
  }
  return current;
}
export function readWorkspace(root, name) {
  const file = workspacePath(root,name);
  const stat = fs.statSync(file,{throwIfNoEntry:false});
  if (!stat) return null;
  if (stat.size > (isProjectData(name)?projectBytes:8*1024*1024)) throw Error('Text file exceeds the workspace size limit');
  const text = fs.readFileSync(file,'utf8');
  if (text.includes('\0')) throw Error('This tool reads text sources only');
  return text;
}
export function listWorkspace(root, directory='.') {
  // Responses clients may serialize the optional root selector as "".
  // Keep dot-dot, absolute paths, empty inner segments and hidden paths invalid.
  if(directory===''||directory==='./')directory='.';
  else if(typeof directory==='string'){
    if(directory.startsWith('./'))directory=directory.slice(2);
    if(directory.length>1&&directory.endsWith('/'))directory=directory.slice(0,-1);
  }
  const folder=workspacePath(root,directory,true);
  // The writable drawing namespace exists before the first module is created.
  if(directory==='drawings'&&!fs.existsSync(folder))return '';
  return fs.readdirSync(folder,{withFileTypes:true})
    .filter(entry=>!hidden.test(entry.name)&&!entry.isSymbolicLink())
    .map(entry=>entry.name+(entry.isDirectory()?'/':'')).join('\n');
}
export function createWorkspace(root) {
  const pending = new Map();
  let lastApplied;
  const read = name => pending.has(name) ? pending.get(name).after : readWorkspace(root,name);
  function stage(name,content) {
    workspacePath(root,name);
    if (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content)>(isProjectData(name)?projectBytes:8*1024*1024)) throw Error('Expected UTF-8 text within the workspace size limit');
    const before = pending.has(name) ? pending.get(name).before : readWorkspace(root,name);
    if (before === content) pending.delete(name); else pending.set(name,{name,before,after:content});
    return {path:name, pending:pending.size};
  }
  function excerpt(name,{offset=0,limit=4000,ifRevision}={}){
    const source=read(name);
    if(source===null)throw Error('File does not exist.');
    const revision=hash(source);
    if(ifRevision===revision)return {revision,unchanged:true};
    if(offset>source.length||/[\uDC00-\uDFFF]/.test(source[offset]))throw Error('Invalid text offset');
    let end=Math.min(source.length,offset+limit);
    if(/[\uDC00-\uDFFF]/.test(source[end]))end++;
    return {revision,offset,text:source.slice(offset,end),next:end<source.length?end:null};
  }
  function replace(name,{revision,before,after}){
    const source=read(name);
    if(source===null||hash(source)!==revision)throw Error('文件已变化，请重新读取相关片段');
    const start=source.indexOf(before);
    if(!before||start<0||source.lastIndexOf(before)!==start)throw Error('需要唯一匹配的原文，请补充相邻上下文');
    const updated=source.slice(0,start)+after+source.slice(start+before.length);
    return {...stage(name,updated),revision:hash(updated)};
  }
  function commit(changes) {
    for (const change of changes) if (readWorkspace(root,change.name)!==change.before) throw Error(`File changed since staging: ${change.name}`);
    const written=[];
    try {
      for (const change of changes) {
        const file = workspacePath(root,change.name);
        fs.mkdirSync(path.dirname(file),{recursive:true});
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
          if (change.after===null) fs.unlinkSync(file);
          else {fs.writeFileSync(temporary,change.after,{flag:'wx'});fs.renameSync(temporary,file);}
        } finally {fs.rmSync(temporary,{force:true});}
        written.push(change);
      }
    } catch (error) {
      for (const change of written.reverse()) {
        const file=workspacePath(root,change.name);
        if (change.before===null) fs.rmSync(file,{force:true}); else fs.writeFileSync(file,change.before);
      }
      throw error;
    }
  }
  return {read,stage,excerpt,replace,commit,list:directory=>listWorkspace(root,directory),
    proposal:({changesOnly=false}={})=>[...pending.values()].map(({name,before,after})=>{
      const revision=hash(before??'');
      if(changesOnly&&before!==null){
        let start=0,end=0;
        const n=Math.min(before.length,after.length);
        while(start<n&&before[start]===after[start])start++;
        while(start+end<n&&before.at(-1-end)===after.at(-1-end))end++;
        // Retain context, including the other half of any split surrogate.
        start=Math.max(0,start-60);
        end=Math.max(0,end-60);
        if(/[\uDC00-\uDFFF]/.test(before[start]))start--;
        if(/[\uDC00-\uDFFF]/.test(before[before.length-end]))end--;
        if(start+end>80)return {name,revision,start,end:before.length-end,
          before:before.slice(start,before.length-end),after:after.slice(start,after.length-end)};
      }
      return {name,before,after,revision};
    }),
    discard:()=>{const count=pending.size;pending.clear();return count;},
    batch:run=>{
      const before=new Map(pending);
      try{return run();}catch(error){pending.clear();for(const [name,item] of before)pending.set(name,item);throw error;}
    },
    apply:()=>{const changes=[...pending.values()];if(!changes.length)throw Error('No pending changes');commit(changes);lastApplied=changes;pending.clear();return changes.map(change=>change.name);},
    undo:()=>{if(!lastApplied)throw Error('No applied change to undo');const inverse=lastApplied.map(change=>({name:change.name,before:change.after,after:change.before}));commit(inverse);lastApplied=undefined;return inverse.map(change=>change.name);},
  };
}
