// Legacy regression fixture only. Excluded from the application and npm package.
import {evidenceLedger} from '../../src/agent-feedback.mjs';
import {piTransport} from './agent-wire.mjs';
import {workspaceCaptures} from '../../src/author-workspace.mjs';
import {projectBytes} from '../../src/project-size.mjs';
import {z} from 'zod';
import {authorAudit} from './author-audit.mjs';
import {receivePart,reviewField,runAudit,auditFields,shotFields} from '../../src/production-transport.mjs';
import {checkList} from '../../src/authoring-session.mjs';
import {registerNative} from './native-register.mjs';
import {nativeTool} from '../../src/native-tools.mjs';
import {registerObservationTools} from './observe-register.mjs';
import {observe} from '../../src/agent-observe.mjs';
import {hash} from '../../src/files.mjs';
import {resourceFields,resourceQuery} from '../../src/resource-query.mjs';
import {limitReads,scopedPage} from '../../src/creation-query.mjs';
import {sceneProgram} from '../../runtime/creation-native.mjs';
import {relatedIssues} from '../../runtime/creation-diagnostics.mjs';
import {drawingPath} from '../../runtime/generated-art.mjs';
import {inspectAssets} from '../../src/asset-analysis.mjs';
import {Type} from 'typebox';
import {workspacePath,createWorkspace} from '../../src/project-workspace.mjs';
import {confirmCreative} from '../../runtime/src/game-creative.mjs';
import {readFileSync} from 'node:fs';
import {guides,videoGuide,adDirection} from '../../src/video-guide.mjs';
import {checkDesktopProject} from '../../src/migration.mjs';

export default function register(pi){
  // CLI generation can switch compositions. Never send another task's pins
  // simply because its files are still available in this Pi process.
  let owner;
  const media={pins:()=>workspaceCaptures(owner,true)};
  const ledger=evidenceLedger();
  ledger.selectAuthor=(task,reset)=>{
    if(task!==owner||reset)media.last=undefined;
    owner=task;
  };
  ledger.providerInput=()=>media.last;
  const close=registerTools(piTransport(pi,media),false,undefined,ledger);
  pi.on?.('session_shutdown',close);
}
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
      const {publishSounds}=await import('../../runtime/agent-sound.mjs');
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
  const controlMemo={},audit={};
  const auditSchema=z.toJSONSchema(z.object({...auditFields,...shotFields,
    ...(studio?{frames:z.array(z.number().int().nonnegative()).min(1).optional()}:{composition:z.string().optional()})}).strict(),{target:'draft-7'});
  delete auditSchema.$schema;
  const verify=(args,signal)=>runAudit(audit,hash(JSON.stringify([workspace.read('vidbricks-project.json'),workspace.read('vidbricks-refine.json')])),args,signal,
    (stop,progress)=>ledger.capture('video_verify',async()=> (await import('../../runtime/agent-review.mjs')).verifyNative(
      process.cwd(),args.composition,stop,ledger,args.shot,reviewField.optional().parse(args.review),progress)));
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
      const config=studio?(await import('../../runtime/trial.mjs')).readLocal('.studio.json',{}):{};
      const found=await resourceQuery(process.cwd(),manifest,args,{files:config.inventory??config.files,library:reuse?library:null,signal,brief:config.brief});
      searches.set(key,found);return result(found);
    }});
  pi.registerTool({name:'video_assets',label:'Inspect media',description:'Search authorized files by query or kind. Read local media paths and available metadata including PNG alpha bounds. No raw media bytes are sent.',
    parameters:Type.Object({query:Type.Optional(Type.String()),kind:Type.Optional(Type.String()),offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),
    execute:async(_,args)=>{
      const config=studio?(await import('../../runtime/trial.mjs')).readLocal('.studio.json',{}):{};
      return result(inspectAssets(process.cwd(),args,config.files));
    }});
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
          const {readLocal}=await import('../../runtime/trial.mjs');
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
  if(!studio)pi.registerTool({name:'video_verify',label:'Verify',description:'Full validation with frames. Optional background:true and ticket polling.',parameters:auditSchema,
    execute:async(_,args,signal)=>verify(args,signal)});
  pi.registerTool({name:'video_check',label:'Check video contracts',description:'Verify the working candidate and inspect real frames. Optional render:false for structure, background:true then ticket + waitMs to poll. A shot previews an unfinished sequence. In a selection use frames for custom samples. Verification is bound to this revision.',
    parameters:auditSchema,
    execute:async(_id,_args,signal,onUpdate)=>{
      if(studio){
        let checked;
        if(_args.shot&&_args.review)throw Error('视觉复核需对完整场景进行');
        try{checked=await authorAudit(process.cwd(),audit,_args,signal,onUpdate,controlMemo,ledger);}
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
          if(lastSheet===digest&&!_args?.refresh&&!_args?.ticket&&checked.content.filter(b=>b.type==='image').length===1){
            checked={...checked,content:checked.content.filter(b=>b!==image)};
            checked.content.push({type:'text',text:'复验抽帧与上次完全相同。'});
          }
          lastSheet=digest;
        }
        return checked;
      }
      if(_args?.render||_args?.shot||_args?.ticket||_args?.review||_args?.background)return verify(_args,signal);
      const report=checkDesktopProject(process.cwd(),{acceptance:true});
      const {checkDrawings}=await import('../../src/check-drawings.mjs');
      await checkDrawings(process.cwd());
      return result(report);
    }});
  return ()=>audit.job?.stop.abort();
}
