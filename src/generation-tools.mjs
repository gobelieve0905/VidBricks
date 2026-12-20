import {hash} from './files.mjs';
import {searchResources} from './resources.mjs';
import {scopedPage} from './creation-query.mjs';
import {drawingPath} from '../runtime/generated-art.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {Type} from 'typebox';
import {workspacePath,createWorkspace} from './project-workspace.mjs';
import {confirmCreative} from '../runtime/src/game-creative.mjs';
import {readFileSync} from 'node:fs';
import {guides,videoGuide,adGuides,adDirection} from './video-guide.mjs';
import {checkDesktopProject} from './migration.mjs';

export default function register(pi){registerTools(pi,false);}
export function registerTools(pi,studio,library) {
  const workspace = createWorkspace(process.cwd());
  const result = value => {
    const text=typeof value==='string'?value:JSON.stringify(value);
    const content=Buffer.from(text).subarray(0,51200).toString().split('\n',2000).join('\n');
    const output={content,truncated:content!==text};
    return {content:[{type:'text',text:output.content+(output.truncated?'\nOutput truncated at 50 KiB / 2000 lines. Read a smaller source file.':'')}],details:{}};
  };
  const pending=studio&&process.env.VIDBRICKS_AD_GUIDES==='review';
  let enabled=!pending&&process.env.VIDBRICKS_AD_GUIDES!=='0';
  const allowGuide=name=>enabled||!Object.hasOwn(adGuides,name);
  pi.registerTool({name:'video_guide',label:'Read one video contract',description:'Optional reference for advanced edits. The production skill is already in the prompt.',
    parameters:Type.Object({document:Type.Union([...Object.keys(guides).filter(name=>name!=='skill'&&(pending||allowGuide(name))),...(pending?['creative-intent']:[])].map(name=>Type.Literal(name))),
      ...(pending?{product:Type.Optional(Type.String()),goal:Type.Optional(Type.String()),image:Type.Optional(Type.Integer({minimum:1,maximum:12})),mechanic:Type.Optional(Type.String({maxLength:96}))}:{})}),
    execute:async(_,{document,...proof})=>{
      if(pending&&document==='creative-intent'){
        const {brief,files}=JSON.parse(readFileSync('.studio.json','utf8'));
        if(!confirmCreative(brief,proof,files))return result('证据不足，沿用普通创作。');
        enabled=true;
        return {...result(adDirection(brief,{active:true})),details:{creativeProof:proof}};
      }
      if(!allowGuide(document))throw Error('当前任务未启用广告创作');
      return result(videoGuide(document));
    }});
  const reuse=process.env.VIDBRICKS_LIBRARY==='1';
  let searched=false,lastSheet;
  pi.registerTool({name:'video_resources',label:'Search project resources',description:reuse?'Search project IDs, or use queries [{kind:"motion"|"audio",query}] once for compact project and public suggestions.':'Find reusable component and effect IDs in this project without reading source or raw media.',
    parameters:Type.Object({...(reuse?{queries:Type.Optional(Type.Array(Type.Unknown(),{minItems:1,maxItems:6}))}:{}),query:Type.Optional(Type.String()),kind:Type.Optional(Type.Union([Type.Literal('effect'),Type.Literal('component')])),
      offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:80}))}),
    execute:async(_,args,signal)=>{
      const manifest=JSON.parse(workspace.read('vidbricks-project.json')??'{}');
      if(!args.queries)return result(searchResources(manifest,args));
      if(!reuse||searched)return result('无需重复检索，直接原创或声明 resourcePlan');
      searched=true;
      const {localRows,searchCandidates}=await import('../runtime/resource-selection.mjs');
      const files=studio?(await import('../runtime/trial.mjs')).readLocal('.studio.json',{}).files:
        (await import('../runtime/media-library.mjs')).listMedia(process.cwd(),manifest);
      return result(await searchCandidates(args.queries,localRows(manifest,files),library,signal));
    }});
  pi.registerTool({name:'video_assets',label:'Inspect media',description:'Read local media paths and available metadata including PNG alpha bounds. No raw media bytes are sent.',
    parameters:Type.Object({offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),
    execute:async(_,args)=>result(inspectAssets(process.cwd(),args))});
  pi.registerTool({name:'video_list',label:'List video project',description:'List the project directory. Paths are project-relative.',parameters:Type.Object({directory:Type.Optional(Type.String())}),
    execute:async(_,args)=>result(workspace.list(args.directory??'.'))});
  pi.registerTool({name:'video_read',label:'Read video source',
    description:'Read a project text source. For long files request pages starting at page 1.',
    parameters:Type.Object({path:Type.String(),page:Type.Optional(Type.Integer({minimum:1}))}),
    execute:async(_,{path,page=1})=>{
      const text=workspace.read(path);
      if(text===null)return result('File does not exist.');
      if(studio){
        const part=scopedPage(process.cwd(),text,page);
        if(part!==undefined)return {content:[{type:'text',text:part}],details:{}};
      }
      if(page===1&&Buffer.byteLength(text)<=51200&&text.split('\n',2001).length<=2000)return result(text);
      const size=12000,offset=(page-1)*size;
      const slice=text.slice(offset,offset+size);
      return {content:[{type:'text',text:'Page '+page+' / '+Math.ceil(text.length/size)+'\n'+slice}],details:{}};
    }});
  pi.registerTool({name:'video_write',label:'Write video source',description:studio?'Write scene.json or TSX, TS, JS, JSX modules under drawings/ in this isolated project.':'Create or update one file in this new video project. Creates parent directories. Write the complete UTF-8 content. No commands are executed.',parameters:Type.Object({path:Type.String(),content:Type.String()}),
    execute:async(_,args)=>{if(studio){
      if(args.path!=='scene.json'&&!drawingPath(args.path))throw Error('仅允许写入 scene.json 或 drawings/ 中的组件模块');
      if(Buffer.byteLength(args.content)>(args.path==='scene.json'?2_000_000:256_000))throw Error('文件过大，请拆分源码');
      if(workspace.read(args.path)===args.content)return result({written:[]});
    }
    workspacePath(process.cwd(),args.path);workspace.stage(args.path,args.content);return result({written:workspace.apply()});}});
  pi.registerTool({name:'video_check',label:'Check video contracts',description:studio?'Validate scene.json, simulate edits and inspect rendered frames. Optional shot (1-based) previews a single shot and adjacent cuts in an unfinished sequence. Always call without shot for final validation.':'Check desktop import compatibility, editable objects, drawings and timing against saved refinement values. Runs vidbricks-checks.json when present. Reports source animation timing warnings. Does not render.',
    parameters:studio?Type.Object({shot:Type.Optional(Type.Integer({minimum:1}))}):Type.Object({}),
    execute:async(_id,_args,signal)=>{
      if(studio){
        const {checkWorkspace}=await import('../runtime/agent-review.mjs');
        const checked=await checkWorkspace(process.cwd(),signal,_args?.shot);
        // Deduplicate only consecutive byte-identical evidence in this Pi
        // session. The host still retains the full proof and re-renders.
        const image=checked.content.find(b=>b.type==='image');
        if(image){
          const digest=hash(image.data+JSON.stringify(checked.details.frames));
          if(lastSheet===digest){
            checked.content=checked.content.filter(b=>b!==image);
            checked.content.push({type:'text',text:'复验抽帧与上次完全相同。'});
          }
          lastSheet=digest;
        }
        return checked;
      }
      const report=checkDesktopProject(process.cwd(),{acceptance:true});
      const {checkDrawings}=await import('./check-drawings.mjs');
      await checkDrawings(process.cwd());
      return result(report);
    }});
}
