import fs from 'node:fs';
import path from 'node:path';
import {hash,saveJson} from './files.mjs';
import {readWorkspace} from './project-workspace.mjs';

// Transport page sizes and a hint for lazy loading, never a task quota.
export const queryLimits=Object.freeze({single:16384,prompt:98304});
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
// UTF-8 safe transport pages. Continuations are always available.
export function scopedPage(root,text,page=1){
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
export function queryContext(root,{id,fields,from,to},native){
  const indexed=!native&&fs.existsSync(indexFile(root));
  const data=indexed?read(indexFile(root)):{objects:[],duration:native?.duration};
  if(indexed&&data.signature!==signature(root))throw Error('补读范围已变化，不能复用旧索引');
  const draft=native??JSON.parse(readWorkspace(root,'scene.json')??'null');
  const rows=Array.isArray(draft?.objects)?draft.objects:data.objects;
  const base=data.objects.find(n=>n.id===id);
  const matches=rows.filter(n=>n?.id===id);
  if(matches.length>1)throw Error('重复 ID '+id);
  let row=matches[0];
  if(!row&&typeof id==='string'){
    for(const t of rows){
      if(!t?.id?.includes('{i}')||!Number.isSafeInteger(t.repeat))continue;
      const digits=id.slice(t.id.indexOf('{i}')).match(/^\d+/)?.[0]??'';
      for(let k=1;k<=Math.min(String(t.repeat).length,digits.length);k++){
        const i=Number(digits.slice(0,k));
        if(i<t.repeat&&t.id.replaceAll('{i}',String(i))===id){
          if(row)throw Error('重复 ID '+id);
          const {instances,...parent}=t;
          row={...parent,...instances?.[i],id,template:t.id,index:i};
        }
      }
    }
  }
  if(!row)throw Error('对象不在当前补读范围');
  const states=draft?.simulation?.objects?.find?.(r=>r.id===id)?.states??row.states??base?.states;
  if(states)row={...row,states};
  fields??=Object.keys(row);
  if(!Array.isArray(fields)||!fields.length||fields.some(k=>typeof k!=='string'||!k||Object.hasOwn(Object.prototype,k)))
    throw Error('请指定目标已有字段 '+Object.keys(row).join(','));
  const limited=from!==undefined||to!==undefined;
  if(limited&&(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to>data.duration))
    throw Error('补读帧段应为合成内的左闭右开区间');
  // A track can use either keys or motion. Reading both in one call
  // must not hide the track that is present, including false and 0.
  return Object.fromEntries(fields.map(k=>[k,!Object.hasOwn(row,k)?null:limited&&['keys','states'].includes(k)&&Array.isArray(row[k])?
    row[k].filter(n=>n.f>=from&&n.f<to):row[k]]));
}

// Telemetry observes delivered bytes only. Read the current revision first,
// even when the path or tool arguments match a prior request.
export function limitReads(root,tool,telemetry=true){
  if(!['video_task','video_context','video_resources','video_read','video_assets','video_guide','video_list','grep','find','read','ls'].includes(tool.name))return tool;
  const source=['read','video_read'].includes(tool.name)||tool.paged;
  const schema=tool.parameters;
  const parameters=!schema?undefined:{...schema,properties:{...schema.properties,
    page:{type:'integer',minimum:1},ifRevision:{type:'string'}}};
  return {...tool,parameters,async execute(id,args,...rest){
    const {ifRevision,...input}=args??{};
    if(!source)delete input.page;
    const result=await tool.execute(id,input,...rest);
    const part=result.content?.[0];
    if(part?.type==='text'){
      const revision=source&&result.details?.revision||hash(part.text);
      if(revision===ifRevision)part.text=JSON.stringify({unchanged:true,revision});
      else if(!source)part.text=scopedPage(root,part.text,args?.page);
      result.details={...result.details,contentRevision:revision,revision:result.details?.revision??revision};
    }
    if(telemetry&&fs.existsSync(budgetFile(root))){
      const b=queryBudget(root);
      b.calls++;b.bytes+=Buffer.byteLength(JSON.stringify(result.content));
      saveJson(budgetFile(root),b);
    }
    return result;
  }};
}
