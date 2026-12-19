import {patchTool} from './scene-patch.mjs';
import {fileURLToPath} from 'node:url';
import {guides,videoGuide} from './video-guide.mjs';
import {appendTool} from './scene-append.mjs';
import {limitReads,queryContext} from './creation-query.mjs';
import {Type} from 'typebox';
import {registerTools} from './generation-tools.mjs';
import {listWorkspace,readWorkspace} from './project-workspace.mjs';

// Pi's coding vocabulary, bound to the same project-relative capability
// as the video tools. Never grant a tool the editor's full filesystem.
export default function register(client){
  const root=process.cwd();
  const pi={registerTool:tool=>client.registerTool(limitReads(root,tool))};
  pi.registerTool({name:'video_context',label:'局部补读',description:'Read allowed object fields. Optional frame range [from,to), at most 120 frames.',
    parameters:Type.Object({id:Type.String(),fields:Type.Array(Type.String(),{minItems:1,maxItems:8}),
      from:Type.Optional(Type.Integer()),to:Type.Optional(Type.Integer())}),
    execute:async(_,args)=>({content:[{type:'text',text:JSON.stringify(queryContext(root,args))}],details:{}})});
  const tools=new Map();
  registerTools({registerTool:tool=>{tools.set(tool.name,tool);pi.registerTool(tool);}},true);
  pi.registerTool(patchTool(root,tools.get('video_write')));
  pi.registerTool(appendTool(root,tools.get('video_write')));
  // Pi's skill index advertises absolute paths. Resolve only the bundled
  // documents by exact identity. All other paths stay workspace-relative.
  const documents=new Map(Object.entries(guides).filter(([,p])=>p.startsWith('skills/vidbricks/'))
    .map(([key,p])=>[fileURLToPath(new URL('../'+p,import.meta.url)),key]));
  const read=tools.get('video_read');
  pi.registerTool({...read,name:'read',execute(id,args){
    const key=documents.get(args.path);
    if(key)return {content:[{type:'text',text:videoGuide(key)}],details:{}};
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
    'List project file paths containing a literal substring.':'Find literal text in project sources. Returns up to 100 results.',
    parameters:Type.Object({pattern:Type.String(),path:Type.Optional(Type.String())}),
    execute:async(_,{pattern,path='.'})=>{
      const lines=[];
      let scanned=0;
      function walk(dir){
        for(const part of listWorkspace(process.cwd(),dir).split('\n')){
          if(!part||++scanned>3000||lines.length>=100)return;
          const file=(dir==='.'?'':dir+'/')+part;
          if(part.endsWith('/')){walk(file.slice(0,-1));continue;}
          if(name==='find'){
            if(file.includes(pattern))lines.push(file);
          }else if(/\.(?:[cm]?[jt]sx?|json|md)$/.test(file)){
            const text=readWorkspace(process.cwd(),file);
            for(const [i,line] of text.split('\n').entries()){
              if(line.includes(pattern))lines.push(file+':'+(i+1)+' '+line.slice(0,250));
              if(lines.length===100)break;
            }
          }
        }
      }
      walk(path);
      return {content:[{type:'text',text:lines.join('\n')||'No matches'}],details:{}};
    }});
}
