import {evidenceLedger} from './agent-feedback.mjs';
import {piTransport} from './agent-wire.mjs';
import {projectBytes} from './project-size.mjs';
import {registerNative} from './native-tools.mjs';
import {registerObservationTools,observe} from './agent-observe.mjs';
import {hash} from './files.mjs';
import {searchResources} from './resources.mjs';
import {limitReads,scopedPage} from './creation-query.mjs';
import {drawingPath} from '../runtime/generated-art.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {Type} from 'typebox';
import {workspacePath,createWorkspace} from './project-workspace.mjs';
import {confirmCreative} from '../runtime/src/game-creative.mjs';
import {readFileSync} from 'node:fs';
import {guides,videoGuide,adDirection} from './video-guide.mjs';
import {checkDesktopProject} from './migration.mjs';

export default function register(pi){registerTools(piTransport(pi),false);}
export function registerTools(client,studio,library,ledger=evidenceLedger()) {
  const pi=studio?client:{registerTool:tool=>client.registerTool(limitReads(process.cwd(),tool,false))};
  const workspace = createWorkspace(process.cwd());
  if(!studio)registerNative(pi,process.cwd(),workspace,(file,text)=>{
    workspace.stage(file,text);
    return {written:workspace.apply()};
  },ledger);
  registerObservationTools(pi,(name,args,signal)=>ledger.capture(name,()=>studio&&process.env.VIDBRICKS_OBSERVE?
    import('./observation-channel.mjs').then(m=>m.requestObservation(name,args,signal)):
    observe(process.cwd(),name,args,signal,{studio})));
  const result=value=>({content:[{type:'text',text:typeof value==='string'?value:JSON.stringify(value)}],details:value?.written?value:{}});
  const pending=studio&&process.env.VIDBRICKS_AD_GUIDES==='review';
  pi.registerTool({name:'video_guide',label:'Read one video contract',description:'Optional reference for advanced edits. Read skill for the common production contract, then fetch only relevant guides.',
    parameters:Type.Object({document:Type.Union([...Object.keys(guides),...(pending?['creative-intent']:[])].map(name=>Type.Literal(name))),
      ...(pending?{product:Type.Optional(Type.String()),goal:Type.Optional(Type.String()),image:Type.Optional(Type.Integer({minimum:1,maximum:Number.MAX_SAFE_INTEGER})),mechanic:Type.Optional(Type.String({maxLength:96}))}:{})}),
    execute:async(_,{document,...proof})=>{
      if(pending&&document==='creative-intent'){
        const {brief,files}=JSON.parse(readFileSync('.studio.json','utf8'));
        if(!confirmCreative(brief,proof,files))return result('证据不足，沿用普通创作。');
        return {...result(adDirection(brief,{active:true})),details:{creativeProof:proof}};
      }
      return result(videoGuide(document));
    }});
  const reuse=process.env.VIDBRICKS_LIBRARY==='1';
  const searches=new Map();
  let lastSheet;
  const controlMemo={};
  pi.registerTool({name:'video_resources',label:'Search project resources',description:reuse?'Search project IDs, or use queries [{kind:"motion"|"audio",query}] for compact project and public suggestions.':'Find reusable component and effect IDs in this project without reading source or raw media.',
    parameters:Type.Object({...(reuse?{queries:Type.Optional(Type.Array(Type.Unknown(),{minItems:1,maxItems:6}))}:{}),query:Type.Optional(Type.String()),kind:Type.Optional(Type.Union([Type.Literal('effect'),Type.Literal('component')])),
      offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:80}))}),
    execute:async(_,args,signal)=>{
      const manifest=JSON.parse(workspace.read('vidbricks-project.json')??'{}');
      if(!args.queries)return result(searchResources(manifest,args));
      if(!reuse)return result('当前任务未启用复用');
      const key=hash(JSON.stringify(args.queries));
      if(searches.has(key))return result(searches.get(key));
      const {localRows,searchCandidates}=await import('../runtime/resource-selection.mjs');
      const files=studio?(await import('../runtime/trial.mjs')).readLocal('.studio.json',{}).files:
        (await import('../runtime/media-library.mjs')).listMedia(process.cwd(),manifest);
      const found=await searchCandidates(args.queries,localRows(manifest,files),library,signal);
      searches.set(key,found);return result(found);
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
      return {content:[{type:'text',text:scopedPage(process.cwd(),text,page)}],details:{revision:hash(text)}};
    }});
  pi.registerTool({name:'video_write',label:'Write video source',description:studio?'Write scene.json or TSX, TS, JS, JSX modules under drawings/ in this isolated project.':'Create or update one file in this new video project. Creates parent directories. Write the complete UTF-8 content. No commands are executed.',parameters:Type.Object({path:Type.String(),content:Type.String()}),
    execute:async(_,args)=>{if(studio){
      if(args.path!=='scene.json'&&!drawingPath(args.path))throw Error('仅允许写入 scene.json 或 drawings/ 中的组件模块');
      if(Buffer.byteLength(args.content)>(args.path==='scene.json'?projectBytes:256_000))throw Error('文件过大，请拆分源码');
      if(workspace.read(args.path)===args.content)return result({written:[]});
    }
    workspacePath(process.cwd(),args.path);workspace.stage(args.path,args.content);
    const written=workspace.apply();
    return result({written,...(studio?{revision:hash(args.content)}:{})});}});
  if(!studio)pi.registerTool({name:'video_verify',label:'Verify',description:'Full validation with frames.',parameters:Type.Object({}),
    execute:async(_,args,signal)=>ledger.capture('video_verify',async()=> (await import('../runtime/agent-review.mjs')).verifyNative(process.cwd(),undefined,signal,ledger))});
  pi.registerTool({name:'video_check',label:'Check video contracts',description:studio?'Validate scene.json, simulate edits and inspect rendered frames. Optional shot (1-based) previews a single shot and adjacent cuts in an unfinished sequence. Use refresh:true to resend a sheet. Always call without shot for final validation.':'Check desktop import compatibility, editable objects, drawings and timing against saved refinement values. Runs vidbricks-checks.json when present. Set render:true to verify output and receive frames, otherwise structure only.',
    parameters:studio?Type.Object({shot:Type.Optional(Type.Integer({minimum:1})),refresh:Type.Optional(Type.Boolean())}):Type.Object({render:Type.Optional(Type.Boolean()),composition:Type.Optional(Type.String())}),
    execute:async(_id,_args,signal,onUpdate)=>{
      if(studio){
        const {checkWorkspace}=await import('../runtime/agent-review.mjs');
        let checked;
        try{checked=await checkWorkspace(process.cwd(),signal,_args?.shot,true,onUpdate,controlMemo);}
        catch(error){
          if(!error.site)throw error;
          const {image,frames,pair=[]}=error.site;
          return {isError:true,content:[{type:'text',text:error.message},{type:'image',mimeType:'image/png',data:image},...pair],details:{frames}};
        }
        // Deduplicate only consecutive byte-identical evidence in this Pi
        // session. The host still retains the full proof and re-renders.
        const image=checked.content.find(b=>b.type==='image');
        if(image){
          const digest=hash(image.data+JSON.stringify(checked.details.frames));
          if(lastSheet===digest&&!_args?.refresh){
            checked.content=checked.content.filter(b=>b!==image);
            checked.content.push({type:'text',text:'复验抽帧与上次完全相同。'});
          }
          lastSheet=digest;
        }
        return checked;
      }
      if(_args?.render){
        const {verifyNative}=await import('../runtime/agent-review.mjs');
        return verifyNative(process.cwd(),_args.composition,signal,ledger);
      }
      const report=checkDesktopProject(process.cwd(),{acceptance:true});
      const {checkDrawings}=await import('./check-drawings.mjs');
      await checkDrawings(process.cwd());
      return result(report);
    }});
}
