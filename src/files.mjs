import {isProjectData,projectBytes} from './project-size.mjs';
import {legacyPlan,legacyRefine} from './legacy-identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID, createHash} from 'node:crypto';

export const hash = data => createHash('sha256').update(data).digest('hex');
export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export function projectText(data,end='\n'){
  let text=JSON.stringify(data,null,2)+end;
  if(Buffer.byteLength(text)>4_000_000)text=JSON.stringify(data)+end;
  if(Buffer.byteLength(text)>projectBytes)throw Error('单个工程数据文件超过 '+projectBytes/1e6+' MB');
  return text;
}
export function saveJson(file, data, indent=2, maxBytes=Infinity) {
  const text=isProjectData(path.basename(file))?projectText(data,''):JSON.stringify(data,null,indent);
  if(maxBytes!==Infinity&&Buffer.byteLength(text)>maxBytes){
    const error=new RangeError('超过本地记录上限（'+maxBytes/1e6+' MB），原记录已保留');
    error.code='VIDBRICKS_RECORD_LIMIT';
    throw error;
  }
  fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, text, {flag: 'wx', mode: 0o600});
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, {force: true}); }
}

const sourceTypes = /\.(?:[cm]?[jt]sx?|json|css|scss|svg|md|txt|html)$/i;
const blocked = /^(?:\.|node_modules$|dist$|build$|out$|output$|vendor$|coverage$|secrets?$|credentials?$|auth(?:\.json)?$|.*lock\.(?:json|yaml)$)/i;
function partsFor(name) {
  if (name === '.') return [];
  if (typeof name !== 'string' || name.includes('\\') || name.includes(':') || name.includes('\0')) throw Error('需要使用项目相对路径');
  const parts = name.split('/');
  if (parts.some(part => !part || blocked.test(part))) throw Error('路径不在可编辑源码范围内');
  return parts;
}

export function projectPath(root, name, directory = false) {
  const parts = partsFor(name);
  if (!directory && (!parts.length || !sourceTypes.test(name))) throw Error('只支持源码和文本素材');
  let file = root;
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part);
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    if (stat?.isSymbolicLink()) throw Error('此路径经过符号链接');
    if (index < parts.length - 1 && !stat?.isDirectory()) throw Error('父目录不存在');
    if (stat && (directory ? !stat.isDirectory() : index === parts.length - 1 && !stat.isFile())) throw Error('路径类型不匹配');
  }
  return file;
}

export function listSource(root, directory = '.') {
  return fs.readdirSync(projectPath(root, directory, true), {withFileTypes: true})
    .filter(entry => !blocked.test(entry.name) && (entry.isDirectory() || (entry.isFile() && sourceTypes.test(entry.name))))
    .sort((a,b)=>a.name.localeCompare(b.name)).map(entry => entry.name + (entry.isDirectory() ? '/' : '')).join('\n');
}

export function sourceText(root, name) {
  const file = projectPath(root, name);
  const stat = fs.statSync(file, {throwIfNoEntry: false});
  if (!stat) return null;
  if (stat.size > (isProjectData(name)?projectBytes:[legacyPlan,legacyRefine].includes(name)?4_000_000:256_000)) throw Error('文件超过大小限制');
  const content = fs.readFileSync(file, 'utf8');
  if (content.includes('\0')) throw Error('只支持文本文件');
  return content;
}

export function applyChanges(root, changes, reverse = false, guard = () => {}) {
  const edits = changes.map(change => ({name: change.name, old: reverse ? change.after : change.before, next: reverse ? change.before : change.after}));
  guard(edits);
  const current = edits.map(edit => sourceText(root, edit.name));
  const conflicts = edits.filter((edit, index) => edit.old !== current[index]);
  if (conflicts.length) throw Error(`文件已变化，请从最新画面重新生成：${conflicts.map(edit => edit.name).join('、')}`);
  const staged = [];
  try {
    for (const edit of edits) {
      const file = projectPath(root, edit.name);
      const temp = `${file}.${randomUUID()}.tmp`;
      if (edit.next !== null) fs.writeFileSync(temp, edit.next, {flag: 'wx', mode: fs.statSync(file, {throwIfNoEntry: false})?.mode ?? 0o644});
      staged.push({...edit, temp, file});
    }
    const committed = [];
    try {
      for (const edit of staged) {
        if (sourceText(root, edit.name) !== edit.old) throw Error(`文件刚被修改：${edit.name}`);
        if (edit.next === null) fs.unlinkSync(edit.file);
        else fs.renameSync(edit.temp, edit.file);
        committed.push(edit);
      }
    } catch (error) {
      for (const edit of committed.reverse()) {
        if (sourceText(root, edit.name) !== edit.next) continue;
        if (edit.old === null) fs.unlinkSync(edit.file);
        else {
          fs.writeFileSync(edit.temp, edit.old, {flag: 'wx', mode: fs.statSync(edit.file, {throwIfNoEntry: false})?.mode ?? 0o644});
          fs.renameSync(edit.temp, edit.file);
        }
      }
      throw error;
    }
  } finally { for (const edit of staged) fs.rmSync(edit.temp, {force: true}); }
}
