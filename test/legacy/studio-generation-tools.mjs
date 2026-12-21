// Legacy regression fixture only. Excluded from the application and npm package.
import {z} from 'zod';
import {authorTools} from '../../src/author-tools.mjs';
import {watch,watching,afterWrite} from '../../src/author-watch.mjs';
import {workspaceTool,initializeWorkspace,workspaceCaptures} from '../../src/author-workspace.mjs';
import {readDrawings} from '../../runtime/generated-art.mjs';
import {evidenceLedger,writeTool} from '../../src/agent-feedback.mjs';
import {piTransport} from './agent-wire.mjs';
import path from 'node:path';
import {hash} from '../../src/files.mjs';
import {readLocal} from '../../runtime/trial.mjs';
import {computeTool} from '../../src/scene-compute.mjs';
import {patchTool} from '../../src/scene-patch.mjs';
import {fileURLToPath} from 'node:url';
import {guides,videoGuide,authoringCapabilities} from '../../src/video-guide.mjs';
import {appendTool} from '../../src/scene-append.mjs';
import {limitReads,queryContext,scopedPage} from '../../src/creation-query.mjs';
import {Type} from 'typebox';
import {registerTools} from './generation-tools.mjs';
import {listWorkspace,readWorkspace} from '../../src/project-workspace.mjs';

// Pi's coding vocabulary, bound to the same project-relative capability
// as the video tools. Never grant a tool the editor's full filesystem.
export default function register(raw){
  const ledger=evidenceLedger(),root=process.cwd();
  const config=readLocal(path.join(root,'.studio.json'),{});
  const persistent=!!config.author&&!config.adEdit&&(!config.local||!!config.selection);
  initializeWorkspace({owner:ledger,root,persistent});
  const media={pins:()=>workspaceCaptures(ledger,true)};
  const client=piTransport(raw,media);
  const pi={registerTool:tool=>{
    const limited=limitReads(root,tool);
    if(!writeTool(tool.name))return client.registerTool(limited);
    return client.registerTool({...limited,async execute(id,args,signal,...rest){
      const result=await limited.execute(id,args,signal,...rest);
      return afterWrite(ledger,result,query=>tools.get('video_frames').execute(id,query,signal),signal);
    }});
  }};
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
  pi.registerTool({name:'video_image',label:'Reference thumbnail',description:'Reopen an image by authorized reference path (source), or a numbered initial attachment (image). For new frames use video_pick.',
    parameters:Type.Object({image:Type.Optional(Type.Integer({minimum:1})),source:Type.Optional(Type.String())}),
    execute:async(id,{image,source},signal)=>{
      if(source!=null&&image!=null)throw Error('请仅指定 source 或 image');
      if(!source&&image&&readLocal(path.join(root,'.ref-'+image+'.json')))return imageResult(image);
      const asset=source??config.files?.filter(f=>f.reference)[image-1]?.path;
      if(!asset||!config.files?.some(f=>f.path===asset))throw Error('引用不可用，请用 video_assets 查授权路径');
      return tools.get('video_frames').execute(id,{asset,frames:[0],maxEdge:720},signal);
    }});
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
      const data=section==='evidence'?{...ledger.summary(),providerInput:media.last,watch:watching(ledger),previous:readLocal(path.join(root,'.research.json'),undefined)}:section==='history'?readLocal(path.join(root,'.history.json'),[]):section==='instruction'?readLocal(path.join(root,'.instruction.json'),task):section==='assets'?config.inventory??config.files??[]:section==='layers'?
        rows.map(({id,from,to,kind,parentId,repeat})=>({id,from,to,kind,parentId,repeat})):
        {...task,revision,objectCount:rows.length,local:!!config.local,capabilities:authoringCapabilities(config.local?'local':'studio')};
      return {content:[{type:'text',text:JSON.stringify(data)}],details:{revision,section:section??'task',returned:'text'}};
    }});
  const tools=new Map();
  const close=registerTools({registerTool:tool=>{tools.set(tool.name,tool);pi.registerTool(tool);}},true,undefined,ledger);
  raw.on?.('session_shutdown',close);
  pi.registerTool({name:'video_verify',label:'Final validation',
    description:'Check the complete draft and see actual frames and the revision. Optional review with this revision, pass, issues and evidence for gameplay, art, motion and creative. Recheck after any edit.',
    parameters:tools.get('video_check').parameters,
    execute:(id,args,signal,update)=>tools.get('video_check').execute(id,{...args,refresh:true},signal,update)});
  const writer=tools.get('video_write'),patch=patchTool(root,writer),append=appendTool(root,writer);
  for(const [name,[description,shape]] of Object.entries(authorTools)){
    const schema=z.object(shape).strict();
    const parameters=z.toJSONSchema(schema,{target:'draft-7'});
    delete parameters.$schema;
    pi.registerTool({name,label:name,description,parameters,execute:async(id,raw,signal)=>{
      const args=schema.parse(raw);
      const config=readLocal(path.join(root,'.studio.json'),{});
      const watched=name==='video_workspace'&&watch(ledger,args);
      if(watched)return watched;
      const getCurrent=()=>{
        const scene=readWorkspace(root,'scene.json');
        return {drawings:readDrawings(root),scene,sceneRevision:hash(scene??'')};
      };
      return workspaceTool({owner:ledger,root,id:config.id,persistent,getCurrent,
        manifest:JSON.parse(readWorkspace(root,'vidbricks-project.json')??'{}'),settings:config.settings??{},
        task:readLocal(path.join(root,'.instruction.json'),{}),assets:config.files??[],
        stage:(target,content,expected)=>{
          if(expected&&hash(readWorkspace(root,'scene.json')??'')!==expected)throw Error('工作稿已变化，请重新读取');
          return writer.execute(id,{path:target,content},signal);
        },
        capture:(source,frame,{candidate,original,...options})=>{
          if(candidate||original&&!config.selection)throw Error('请用当前制作副本或选区原稿');
          return tools.get('video_frames').execute(id,{...options,frames:[frame],...(original?{asset:'original'}:source==='draft'?{}:{asset:source})},signal);
        }
      },name,args,signal);
    }});
  }
  pi.registerTool(patch);
  pi.registerTool(append);
  pi.registerTool(computeTool(root,writer,append,patch));
  // Pi's skill index advertises absolute paths. Resolve only the bundled
  // documents by exact identity. All other paths stay workspace-relative.
  const documents=new Map(Object.entries(guides).filter(([,p])=>p.startsWith('skills/'))
    .map(([key,p])=>[fileURLToPath(new URL('../../'+p,import.meta.url)),key]));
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
