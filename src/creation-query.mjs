import fs from 'node:fs';
import path from 'node:path';
import {hash,saveJson} from './files.mjs';
import {readWorkspace} from './project-workspace.mjs';

export const queryLimits=Object.freeze({single:16384,total:65536,calls:24,repeats:2,frames:120,prompt:98304});
const budgetFile=root=>path.join(root,'.query-budget.json');
const indexFile=root=>path.join(root,'.query-index.json');
const signature=root=>hash(JSON.stringify([fs.realpathSync(root),readWorkspace(root,'vidbricks-project.json'),
  readWorkspace(root,'vidbricks-refine.json'),readWorkspace(root,'previous.json')]));
function read(file){
  if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isFile())throw Error('补读索引已失效，请重新准备当前任务');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
export function indexQueries(root,objects,duration,budget){
  saveJson(indexFile(root),{signature:signature(root),objects,duration});
  saveJson(budgetFile(root),budget);
}
export const queryBudget=root=>read(budgetFile(root));
// Scoped reads are charged for the JSON envelope, including escaping.
// Leave space for page numbers and never split a Unicode code point.
export function scopedPage(root,text,page){
  if(!fs.existsSync(indexFile(root)))return;
  if(page===1&&Buffer.byteLength(JSON.stringify([{type:'text',text}]))<=queryLimits.single)return text;
  const width=/[\x00-\x07\x0b\x0e-\x1f]/.test(text)?6:3;
  const size=Math.floor((queryLimits.single-128)/width);
  const offsets=[0];
  for(let i=size;i<text.length;i+=size){
    if(/[\uD800-\uDBFF]/.test(text[i-1]))i--;
    offsets.push(i);
  }
  const fragment=text.slice(offsets[page-1]??text.length,offsets[page]);
  return 'Page '+page+' / '+offsets.length+'\n'+fragment;
}
export function queryContext(root,{id,fields,from,to}){
  const data=read(indexFile(root));
  if(data.signature!==signature(root))throw Error('补读范围已变化，不能复用旧索引');
  const row=data.objects.find(n=>n.id===id);
  if(!row)throw Error('对象不在当前补读范围');
  if(!Array.isArray(fields)||!fields.length||fields.length>8||fields.some(k=>!Object.hasOwn(row,k)))
    throw Error('请指定目标已有的 1–8 个字段');
  const limited=from!==undefined||to!==undefined;
  if(limited&&(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to>data.duration||to-from>queryLimits.frames))
    throw Error('补读帧段应为合成内不超过 120 帧的左闭右开区间');
  return Object.fromEntries(fields.map(k=>[k,limited&&['keys','states'].includes(k)?
    row[k].filter(n=>n.f>=from&&n.f<to):row[k]]));
}

// All read aliases share a synchronous ledger. Reserve a call before awaiting
// a tool and re-read the cumulative bytes when concurrent responses arrive.
export function limitReads(root,tool){
  if(!fs.existsSync(indexFile(root))||!['video_context','video_resources','video_read','video_assets','video_guide','video_list','grep','find','read','ls'].includes(tool.name))return tool;
  return {...tool,async execute(id,args,...rest){
    const name=({read:'video_read',ls:'video_list'})[tool.name]??tool.name;
    const key=hash(JSON.stringify([name,Object.entries(args).sort(([a],[b])=>a.localeCompare(b))]));
    const budget=queryBudget(root);
    if(budget.calls>=queryLimits.calls)throw Error('达到补读次数上限，请缩小范围');
    if((budget.seen[key]??0)>=queryLimits.repeats)throw Error('请勿重复补读相同内容');
    budget.calls++;
    budget.seen[key]=(budget.seen[key]??0)+1;
    saveJson(budgetFile(root),budget);
    const result=await tool.execute(id,args,...rest);
    const bytes=Buffer.byteLength(JSON.stringify(result.content));
    const current=queryBudget(root);
    if(bytes>queryLimits.single||current.bytes+bytes>queryLimits.total)
      throw Error('补读超出上下文预算，请缩小字段、页数或帧段');
    current.bytes+=bytes;
    saveJson(budgetFile(root),current);
    return result;
  }};
}
