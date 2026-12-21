import {evidenceLedger} from './agent-feedback.mjs';
import {piTransport} from './agent-wire.mjs';
import {projectBytes} from './project-size.mjs';
import {z} from 'zod';
import {receivePart,reviewField} from './production-transport.mjs';
import {checkList} from './authoring-session.mjs';
import {registerNative,nativeTool} from './native-tools.mjs';
import {registerObservationTools,observe} from './agent-observe.mjs';
import {hash} from './files.mjs';
import {resourceFields,resourceQuery} from './resource-query.mjs';
import {limitReads,scopedPage} from './creation-query.mjs';
import {sceneProgram} from '../runtime/creation-native.mjs';
import {relatedIssues} from '../runtime/creation-diagnostics.mjs';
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
  const parts=new Map();
  const stagePlan=async(file,text,plan)=>{
    workspace.batch(()=>{
      for(const [name,source] of plan?.sources??[])workspace.stage(name,source);
      if(plan?.original?.checks)workspace.stage('vidbricks-checks.json',checkList(workspace.read('vidbricks-checks.json'),plan.scene.id,plan.original.checks));
      workspace.stage(file,text);
    });
    if(plan?.sounds?.size){
      const {publishSounds}=await import('../runtime/agent-sound.mjs');
      const rows=await publishSounds(process.cwd(),JSON.parse(text),plan.sounds,plan.scene,plan.assets);
      if(rows.some((f,i)=>f.path!==[...plan.sounds.keys()][i]))throw Error('音频文件名冲突，请重新确认素材');
    }
    return {written:workspace.proposal().length?workspace.apply():[]};
  };
  if(!studio)registerNative(pi,process.cwd(),workspace,stagePlan,ledger);
  registerObservationTools(pi,(name,args,signal)=>ledger.capture(name,()=>studio&&process.env.VIDBRICKS_OBSERVE?
    import('./observation-channel.mjs').then(m=>m.requestObservation(name,args,signal)):
    observe(process.cwd(),name,args,signal,{studio,allowAudio:true}),args));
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
  const resourceParameters=z.toJSONSchema(z.object(resourceFields).strict(),{target:'draft-7'});
  delete resourceParameters.$schema;
  pi.registerTool({name:'video_resources',label:'Search project resources',
    description:'Find registered component schemas, portable IDs or batch queries [{kind:"component"|"effect"|"motion"|"audio",query}]. '+
      (reuse?'Public suggestions are available for motion and audio.':'Use only resources in this project.'),
    parameters:resourceParameters,
    execute:async(_,args,signal)=>{
      const manifest=JSON.parse(workspace.read('vidbricks-project.json')??'{}');
      if(!args.queries)return result(await resourceQuery(process.cwd(),manifest,args));
      const key=hash(JSON.stringify([args,manifest.resources,manifest.components]));
      if(searches.has(key))return result(searches.get(key));
      const config=studio?(await import('../runtime/trial.mjs')).readLocal('.studio.json',{}):{};
      const found=await resourceQuery(process.cwd(),manifest,args,{files:config.inventory??config.files,library:reuse?library:null,signal,brief:config.brief});
      searches.set(key,found);return result(found);
    }});
  pi.registerTool({name:'video_assets',label:'Inspect media',description:'Read local media paths and available metadata including PNG alpha bounds. No raw media bytes are sent.',
    parameters:Type.Object({offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),
    execute:async(_,args)=>result(inspectAssets(process.cwd(),args))});
  pi.registerTool({name:'video_list',label:'List video project',description:'List the project directory. Omit directory or pass "." for the root. Use video_assets for media and video_workspace for work/ files.',parameters:Type.Object({directory:Type.Optional(Type.String())}),
    execute:async(_,args)=>result(workspace.list(args.directory??'.'))});
  pi.registerTool({name:'video_read',label:'Read video source',
    description:'Read a project text source. For long files request pages starting at page 1.',
    parameters:Type.Object({path:Type.String(),page:Type.Optional(Type.Integer({minimum:1}))}),
    execute:async(_,{path,page=1})=>{
      if(!studio&&(path==='scene.json'||path.startsWith('drawings/')))
        return nativeTool(process.cwd(),workspace,stagePlan,'video_read',{path,page},undefined,'generate',ledger);
      const text=workspace.read(path);
      if(text===null)return result('File does not exist.');
      return {content:[{type:'text',text:scopedPage(process.cwd(),text,page)}],details:{revision:hash(text)}};
    }});
  pi.registerTool({name:'video_write',label:'Write video source',description:studio?'Write scene.json with top-level {objects:[...]} (media layers use path), or modules under drawings/. The host generates the project manifest.':'Create or update one file in this new video project. Creates parent directories. Write the complete UTF-8 content. No commands are executed.',parameters:Type.Object({path:Type.String(),content:Type.String(),chunk:Type.Optional(Type.Object({offset:Type.Integer({minimum:0}),last:Type.Boolean(),revision:Type.Optional(Type.String())}))}),
    execute:async(_,args,signal)=>{
      const part=receivePart(parts,args);
      if(part.receipt)return result(part.receipt);
      args={...args,content:part.content};
      if(!studio&&(args.path==='scene.json'||args.path.startsWith('drawings/')))
        return nativeTool(process.cwd(),workspace,stagePlan,'video_write',args,signal,'generate',ledger);
      const metadata={};
      if(studio){
        if(args.path!=='scene.json'&&!drawingPath(args.path))throw Error('仅允许写入 scene.json 或 drawings/ 中的组件模块');
        if(Buffer.byteLength(args.content)>(args.path==='scene.json'?projectBytes:256_000))throw Error('文件过大，请拆分源码');
        metadata.revision=hash(args.content);
        if(args.path==='scene.json'){
          const {readLocal}=await import('../runtime/trial.mjs');
          const config=readLocal('.studio.json',{});
          try{
            const input=JSON.parse(args.content);
            const program=sceneProgram(input,config.id);
            if(program!==input){
              args.content=JSON.stringify(program);
              Object.assign(metadata,{revision:hash(args.content),extracted:'scene.json',objects:program.objects.length});
            }
            const diagnostics=relatedIssues(program,config.settings);
            if(diagnostics.length)Object.assign(metadata,{diagnostics,final:false});
          }catch(error){
            if(!(error instanceof SyntaxError))throw error;
            Object.assign(metadata,{diagnostics:[{field:'scene.json',fix:'JSON 尚未完整，请补齐后重试'}],final:false});
          }
        }
        if(workspace.read(args.path)===args.content)return result({written:[],...metadata});
      }
      workspacePath(process.cwd(),args.path);
      workspace.stage(args.path,args.content);
      return result({written:workspace.apply(),...metadata});
    }});
  if(!studio)pi.registerTool({name:'video_verify',label:'Verify',description:'Full validation with frames. Optional visual review for this specific output revision.',parameters:Type.Object({composition:Type.Optional(Type.String()),review:Type.Optional(Type.Unknown())}),
    execute:async(_,args,signal)=>ledger.capture('video_verify',async()=> (await import('../runtime/agent-review.mjs')).verifyNative(process.cwd(),args.composition,signal,ledger,undefined,reviewField.optional().parse(args.review)))});
  pi.registerTool({name:'video_check',label:'Check video contracts',description:studio?'Validate scene.json, simulate edits and inspect rendered frames. Optional shot (1-based) previews a single shot and adjacent cuts in an unfinished sequence. Use refresh:true to resend a sheet. Always call without shot for final validation.':'Check desktop import compatibility, editable objects, drawings and timing against saved refinement values. Runs vidbricks-checks.json when present. Set render:true to verify output and receive frames, otherwise structure only.',
    parameters:studio?Type.Object({review:Type.Optional(Type.Unknown()),shot:Type.Optional(Type.Integer({minimum:1})),refresh:Type.Optional(Type.Boolean())}):Type.Object({shot:Type.Optional(Type.Integer({minimum:1})),render:Type.Optional(Type.Boolean()),composition:Type.Optional(Type.String())}),
    execute:async(_id,_args,signal,onUpdate)=>{
      if(studio){
        const {checkWorkspace}=await import('../runtime/agent-review.mjs');
        let checked;
        if(_args.shot&&_args.review)throw Error('视觉复核需对完整场景进行');
        try{checked=await checkWorkspace(process.cwd(),signal,_args?.shot,true,onUpdate,controlMemo,ledger,reviewField.optional().parse(_args.review));}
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
      if(_args?.render||_args?.shot){
        const {verifyNative}=await import('../runtime/agent-review.mjs');
        return verifyNative(process.cwd(),_args.composition,signal,ledger,_args.shot);
      }
      const report=checkDesktopProject(process.cwd(),{acceptance:true});
      const {checkDrawings}=await import('./check-drawings.mjs');
      await checkDrawings(process.cwd());
      return result(report);
    }});
}
