import {z} from 'zod';
import {authorTools} from './author-tools.mjs';
import {workspaceTool} from './author-workspace.mjs';
import {readDrawings} from '../runtime/generated-art.mjs';
import {evidenceLedger} from './agent-feedback.mjs';
import {piTransport} from './agent-wire.mjs';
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
export default function register(raw){
  const client=piTransport(raw),ledger=evidenceLedger();
  const root=process.cwd();
  const pi={registerTool:tool=>client.registerTool(limitReads(root,tool))};
  pi.registerTool({name:'video_context',label:'局部补读',description:'Read current layer or repeat instance. Optional fields and frame range [from,to). Large outputs use page.',
    parameters:Type.Object({id:Type.String(),fields:Type.Optional(Type.Array(Type.String(),{minItems:1})),
      from:Type.Optional(Type.Integer()),to:Type.Optional(Type.Integer())}),
    execute:async(_,args)=>({content:[{type:'text',text:JSON.stringify(queryContext(root,args))}],details:{}})});
  function imageResult(image){
    if(!Number.isSafeInteger(image)||image<1)throw Error('无效图片编号');
    const block=readLocal(path.join(root,'.ref-'+image+'.json'));
    if(block?.type!=='image')throw Error('当前范围没有这张参考图');
    return {content:[block],details:{image,section:'image',returned:'thumbnail'}};
  }
  pi.registerTool({name:'video_image',label:'Reference thumbnail',description:'Reopen one numbered initial attachment. For new frames use video_pick.',
    parameters:Type.Object({image:Type.Integer({minimum:1})}),execute:async(_,{image})=>imageResult(image)});
  pi.registerTool({name:'video_task',label:'Read task and progress',
    description:'Load the current task, capabilities, constraints, repair issue, editable IDs and draft revision after compaction. Use section instruction for exact original instructions, history for the current allowed branch of prior prompts and summaries, evidence for actual frame and audio returns, assets for the full media index or use video_image separately for a numbered reference.',
    parameters:Type.Object({section:Type.Optional(Type.Union(['task','assets','layers','instruction','history','evidence'].map(k=>Type.Literal(k)))),page:Type.Optional(Type.Integer({minimum:1}))}),
    execute:async(_,{section,image})=>{
      if(image!==undefined&&section===undefined)return imageResult(image); // legacy call
      const bytes=readWorkspace(root,'scene.json'),revision=hash(bytes??'');
      const config=readLocal(path.join(root,'.studio.json'),{});
      const task=readLocal(path.join(root,'.task.json'),{});
      let rows=[];
      try{rows=JSON.parse(bytes??'{}').objects??[];}catch{/* Source still available through video_read. */}
      const data=section==='evidence'?{...ledger.summary(),previous:readLocal(path.join(root,'.research.json'),undefined)}:section==='history'?readLocal(path.join(root,'.history.json'),[]):section==='instruction'?readLocal(path.join(root,'.instruction.json'),task):section==='assets'?config.inventory??config.files??[]:section==='layers'?
        rows.map(({id,from,to,kind,parentId,repeat})=>({id,from,to,kind,parentId,repeat})):
        {...task,revision,objectCount:rows.length,local:!!config.local,capabilities:authoringCapabilities(config.local?'local':'studio')};
      return {content:[{type:'text',text:JSON.stringify(data)}],details:{revision,section:section??'task',returned:'text'}};
    }});
  const tools=new Map();
  registerTools({registerTool:tool=>{tools.set(tool.name,tool);pi.registerTool(tool);}},true,undefined,ledger);
  pi.registerTool({name:'video_verify',label:'Final validation',
    description:'Check the complete draft and see actual frames and the revision. Optional review with this revision, pass, issues and evidence for gameplay, art, motion and creative. Recheck after any edit.',
    parameters:Type.Object({review:Type.Optional(Type.Unknown())}),
    execute:(id,args,signal,update)=>tools.get('video_check').execute(id,{review:args?.review,refresh:true},signal,update)});
  const writer=tools.get('video_write'),patch=patchTool(root,writer),append=appendTool(root,writer);
  for(const [name,[description,shape]] of Object.entries(authorTools)){
    const schema=z.object(shape).strict();
    const parameters=z.toJSONSchema(schema,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,description,parameters,execute:async(id,raw,signal)=>{
      const args=schema.parse(raw);
      const config=readLocal(path.join(root,'.studio.json'),{});
      const scene=readWorkspace(root,'scene.json');
      return workspaceTool({owner:ledger,root,id:config.id,persistent:!!config.author&&!config.adEdit&&!config.local,
        manifest:JSON.parse(readWorkspace(root,'vidbricks-project.json')??'{}'),settings:config.settings??{},
        task:readLocal(path.join(root,'.instruction.json'),{}),assets:config.files??[],
        drawings:name==='video_run'?readDrawings(root):undefined,scene,sceneRevision:hash(scene??''),
        stage:(target,content,expected)=>{
          if(expected&&hash(readWorkspace(root,'scene.json')??'')!==expected)throw Error('工作稿已变化，请重新读取');
          return writer.execute(id,{path:target,content},signal);
        },
        capture:(source,frame)=>tools.get('video_frames').execute(id,{frames:[frame],...(source==='draft'?{}:{asset:source})},signal)
      },name,args,signal);
    }});
  }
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
    'List project file paths containing a literal substring.':'Find literal text in a project file or directory. Paged results.',
    parameters:Type.Object({pattern:Type.String(),path:Type.Optional(Type.String())}),
    execute:async(_,{pattern,path='.'})=>{
      const lines=[];
      function visit(file){
        if(name==='find'){
          if(file.includes(pattern))lines.push(file);
        }else if(/\.(?:[cm]?[jt]sx?|json|md)$/i.test(file)){
          const text=readWorkspace(root,file);
          if(text==null)throw Error('File does not exist.');
          for(const [i,line] of text.split('\n').entries()){
            if(line.includes(pattern))lines.push(file+':'+(i+1)+' '+line);
          }
        }
      }
      function walk(dir){
        for(const part of listWorkspace(root,dir).split('\n')){
          if(!part)continue;
          const file=(dir==='.'?'':dir+'/')+part;
          if(part.endsWith('/'))walk(file.slice(0,-1));
          else visit(file);
        }
      }
      const parts=path.split('/'),leaf=parts.pop();
      const parent=parts.length?parts.join('/'):'.';
      if(path!=='.'&&leaf&&listWorkspace(root,parent).split('\n').includes(leaf))visit(path);
      else walk(path);
      return {content:[{type:'text',text:lines.join('\n')||'No matches'}],details:{}};
    }});
}
