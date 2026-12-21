import {isDeepStrictEqual as same} from 'node:util';
import {hash} from '../src/files.mjs';
import {schema} from './src/schema.mjs';
import {proposal} from './src/guard.mjs';
import {rebuild} from './src/rebuild.mjs';
import {validateProject} from './src/contract.mjs';
import {attachDrawings} from './generated-art.mjs';

// The editor's projection is editable input, never a replacement manifest.
// Only changed fields become operations. Omitting a row never deletes it.
export function selectionOperations(before,answer){
  const ops=[...answer.operations??[]],rows=new Map(before.map(row=>[row.id,row]));
  for(const row of answer.objects??[]){
    const base=rows.get(row.id);
    if(!base)throw Error('目标不在选区或重复 '+row.id+'。新增内容请用 layers 和 anchor');
    rows.delete(row.id);
    const update={};
    const add=(op,value)=>ops.push({id:row.id,op,value});
    for(const [key,value] of Object.entries(row)){
      if(same(base[key],value))continue;
      if(['name','opacity','shift','in','out','timeMode','props','keys','keyEdits','hidden','animation','order','sync','effect','typography'].includes(key))update[key]=value;
      else if(['scale','text','color','asset','move','position'].includes(key))add(key,value);
      else if(key==='offset')add('position',value);
      else if(key==='x'||key==='y'){
        if(!('x' in row&&key==='y'))add('position',[row.x??base.offset[0],row.y??base.offset[1]]);
      }else if(key==='content'){
        for(const [field,v] of Object.entries(value)){
          if(!['text','color','asset'].includes(field))throw Error('不支持的内容字段 '+field);
          if(!same(base.content?.[field],v))add(field,v);
        }
      }else throw Error(row.id+' · '+key+' 为只读描述，请用 operations 修改对应通道，或用 layers 建立独立绘制');
    }
    if(Object.keys(update).length)add('layer',update);
  }
  return ops;
}

// Same compiler for a connected client, window and project. It may add a private drawing
// beside a selected instance, never replace a shared implementation.
export function selectionCandidate({directory,doc,id,at,options,answer,files={},priorSources,registry=schema(doc.manifest),preserve=false,reconstruct=false}){
  const {operations=[],layers=[],components=[]}=answer;
  if(!Array.isArray(layers)||!Array.isArray(components)||!Array.isArray(operations))throw Error('operations、layers 和 components 应为数组');
  const drawn=layers.filter(l=>l.kind==='drawing');
  const names=new Set(components.map(c=>c.name));
  if(drawn.length||names.size||Object.keys(files).length){
    if(!drawn.length||names.size!==components.length||drawn.some(l=>!names.has(l.component))||
      components.some(c=>registry.has(c.name)||!drawn.some(l=>l.component===c.name)))
      throw Error('请为选区的每个新绘制组件声明独立名称并在 layers 引用，不能覆盖原有共享定义');
  }
  if(!layers.length&&!reconstruct)return proposal(registry,doc,id,at,options,operations);
  // Use the existing anchoring, timing and protection checks even for TSX.
  const shapes=layers.map(l=>l.kind==='drawing'?{...l,kind:'rectangle',color:'#000000'}:l);
  const prefix='art-'+hash(JSON.stringify([id,options,doc.manifest.compositions.find(c=>c.id===id).objects.map(o=>o.id),layers.map(l=>l.anchor)])).slice(0,16);
  const result=rebuild(registry,doc,id,at,options,{...answer,layers:shapes},{preserve,instanceId:i=>prefix+'-'+i});
  if(result.next&&layers.length){
    // Follow-up requests may edit the new instances, never their siblings.
    const scope=options?.kind==='shot'?{kind:'range',targets:options.targets,from:result.scope.from,to:result.scope.to}:options;
    const key=scope?.kind==='selection'?'ids':'targets';
    if(scope?.[key]){
      const added=result.next.manifest.compositions.find(c=>c.id===id).objects.slice(-layers.length);
      result.nextScope={...scope,[key]:[...new Set([...scope[key],...added.map(n=>n.id)])]};
    }
  }
  if(!result.next||!drawn.length)return result;
  const {next,sources}=attachDrawings(directory,result.next,{components},files,id,priorSources);
  const scene=next.manifest.compositions.find(c=>c.id===id);
  const offset=scene.objects.length-layers.length;
  for(const [i,l] of layers.entries()){
    if(l.kind!=='drawing')continue;
    const node=scene.objects[offset+i];
    node.component=l.component;
    node.props=l.props??{};
    if(l.keys)node.keys=l.keys;
    result.changes[result.changes.length-layers.length+i].after=[node.component,node.from,node.to];
  }
  validateProject(schema(next.manifest),next.manifest,next.values);
  return {...result,next,sources,components,drawings:files};
}
