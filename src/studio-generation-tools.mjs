import path from 'node:path';
import {hash} from './files.mjs';
import {readLocal} from '../runtime/trial.mjs';
import {computeTool} from './scene-compute.mjs';
import {patchTool} from './scene-patch.mjs';
import {fileURLToPath} from 'node:url';
import {guides,videoGuide,authoringCapabilities} from './video-guide.mjs';
import {appendTool} from './scene-append.mjs';
import {limitReads,queryContext,scopedPage} from './creation-query.mjs';
import {Type} from 'typebox';
import {registerTools} from './generation-tools.mjs';
import {listWorkspace,readWorkspace} from './project-workspace.mjs';

// Pi's coding vocabulary, bound to the same project-relative capability
// as the video tools. Never grant a tool the editor's full filesystem.
export default function register(client){
  const root=process.cwd();
  const pi={registerTool:tool=>client.registerTool(limitReads(root,tool))};
  pi.registerTool({name:'video_context',label:'局部补读',description:'Read current layer or repeat instance. Optional fields and frame range [from,to). Large outputs use page.',
    parameters:Type.Object({id:Type.String(),fields:Type.Optional(Type.Array(Type.String(),{minItems:1})),
      from:Type.Optional(Type.Integer()),to:Type.Optional(Type.Integer())}),
    execute:async(_,args)=>({content:[{type:'text',text:JSON.stringify(queryContext(root,args))}],details:{}})});
  pi.registerTool({name:'video_task',label:'Read task and progress',
    description:'Load the current task, capabilities, constraints, repair issue, editable IDs and draft revision after compaction. Use section instruction for exact original instructions, history for the current allowed branch of prior prompts and summaries, assets for the full media index or image for a numbered reference.',
    parameters:Type.Object({section:Type.Optional(Type.Union(['task','assets','layers','instruction','history'].map(k=>Type.Literal(k)))),image:Type.Optional(Type.Integer({minimum:1})),page:Type.Optional(Type.Integer({minimum:1}))}),
    execute:async(_,{section,image})=>{
      if(image!==undefined){
        if(!Number.isSafeInteger(image)||image<1)throw Error('无效图片编号');
        const block=readLocal(path.join(root,'.ref-'+image+'.json'));
        if(block?.type!=='image')throw Error('当前范围没有这张参考图');
        return {content:[block],details:{image}};
      }
      const bytes=readWorkspace(root,'scene.json'),revision=hash(bytes??'');
      const config=readLocal(path.join(root,'.studio.json'),{});
      const task=readLocal(path.join(root,'.task.json'),{});
      let rows=[];
      try{rows=JSON.parse(bytes??'{}').objects??[];}catch{/* Source still available through video_read. */}
      const data=section==='history'?readLocal(path.join(root,'.history.json'),[]):section==='instruction'?readLocal(path.join(root,'.instruction.json'),task):section==='assets'?config.files??[]:section==='layers'?
        rows.map(({id,from,to,kind,parentId,repeat})=>({id,from,to,kind,parentId,repeat})):
        {...task,revision,objectCount:rows.length,local:!!config.local,capabilities:authoringCapabilities(config.local?'local':'studio')};
      return {content:[{type:'text',text:JSON.stringify(data)}],details:{revision}};
    }});
  const tools=new Map();
  registerTools({registerTool:tool=>{tools.set(tool.name,tool);pi.registerTool(tool);}},true);
  const writer=tools.get('video_write'),patch=patchTool(root,writer),append=appendTool(root,writer);
  pi.registerTool(patch);
  pi.registerTool(append);
  pi.registerTool(computeTool(root,writer,append,patch));
  // Pi's skill index advertises absolute paths. Resolve only the bundled
  // documents by exact identity. All other paths stay workspace-relative.
  const documents=new Map(Object.entries(guides).filter(([,p])=>p.startsWith('skills/'))
    .map(([key,p])=>[fileURLToPath(new URL('../'+p,import.meta.url)),key]));
  const read=tools.get('video_read');
  pi.registerTool({...read,name:'read',execute(id,args){
    const key=documents.get(args.path);
    if(key)return {content:[{type:'text',text:scopedPage(root,videoGuide(key),args.page)}],details:{}};
    return read.execute(id,args);
  }});
  pi.registerTool({...tools.get('video_write'),name:'write'});
  const list=tools.get('video_list');
  pi.registerTool({...list,name:'ls',execute(id,args){
    return list.execute(id,args.directory===root?{directory:'.'}:args);
  }});
  pi.registerTool({name:'edit',label:'Edit project source',description:'Replace one exact, unique source fragment in a writable project file.',
    parameters:Type.Object({path:Type.String(),oldText:Type.String(),newText:Type.String()}),
    execute:async(id,{path,oldText,newText})=>{
      const before=readWorkspace(process.cwd(),path);
      if(!oldText||before==null||before.indexOf(oldText)<0||before.indexOf(oldText)!==before.lastIndexOf(oldText))
        throw Error('请先读取文件再提供唯一匹配的原文');
      return tools.get('video_write').execute(id,{path,content:before.replace(oldText,()=>newText)});
    }});
  for(const name of ['find','grep'])pi.registerTool({name,label:name,description:name==='find'?
    'List project file paths containing a literal substring.':'Find literal text in project sources. Paged results.',
    parameters:Type.Object({pattern:Type.String(),path:Type.Optional(Type.String())}),
    execute:async(_,{pattern,path='.'})=>{
      const lines=[];
      function walk(dir){
        for(const part of listWorkspace(process.cwd(),dir).split('\n')){
          if(!part)continue;
          const file=(dir==='.'?'':dir+'/')+part;
          if(part.endsWith('/')){walk(file.slice(0,-1));continue;}
          if(name==='find'){
            if(file.includes(pattern))lines.push(file);
          }else if(/\.(?:[cm]?[jt]sx?|json|md)$/.test(file)){
            const text=readWorkspace(process.cwd(),file);
            for(const [i,line] of text.split('\n').entries()){
              if(line.includes(pattern))lines.push(file+':'+(i+1)+' '+line);
            }
          }
        }
      }
      walk(path);
      return {content:[{type:'text',text:lines.join('\n')||'No matches'}],details:{}};
    }});
}
