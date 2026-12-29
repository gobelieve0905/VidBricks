import {validateProject} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {requireDesign,assertDelivery,noteDelivery,checkOutput} from './design-review.mjs';
import {projectBytes} from './project-size.mjs';
import {authoring,taskMedia,activeTasks,referencePaths,checkList,clearAuthoring,abandonProposals,replacementValues,profileOnly} from './authoring-session.mjs';
import {effectiveBrief} from '../runtime/src/turn-directives.mjs';
import {chunkField,receivePart,compositionSummary,proposalPage,auditFields,shotFields,runAudit,validateCandidate} from './production-transport.mjs';

import {evidenceLedger} from './agent-feedback.mjs';
import {nativeTool} from './native-tools.mjs';
import {observationTools,observe} from './agent-observe.mjs';
import {externalEdits} from './external-edits.mjs';
import {resourceQuery,resourceFields} from './resource-query.mjs';
import fs from 'node:fs';
import {studioRequest} from './app-plugin.mjs';
import {taskDescription,taskFields,studioTask} from './studio-task.mjs';
import {layerRequest} from './layer-api.mjs';
import {workspaceEdit} from './author-workspace.mjs';
import {layerLocation,layerOptions,layerChange,layerHelp,layerFile} from './layer-tools.mjs';
import {afterWrite} from './author-watch.mjs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createWorkspace} from './project-workspace.mjs';
import {checkDesktopProject} from './migration.mjs';
import {inspectAssets} from './asset-analysis.mjs';
import {guides, videoGuide} from './video-guide.mjs';
import {liveTools} from './live-production.mjs';
import {createProjectWorkspaceView,projectViewDefinitions} from './agent-workspace-view.mjs';
import {createToolRegistry,registerTool,toolAnnotations} from './agent-tool-registry.mjs';
import {studioTools} from './studio-tools.mjs';
import {readProjectManifest} from './content-project.mjs';
import {createCodeVideoPipeline,collectCodeVideoFonts} from './code-video-pipeline.mjs';
import {captureApplyCheckpoint} from './apply-checkpoint.mjs';
import {stateDir} from './state.mjs';
import {FileMcpServerTransport,createMcpFileBridge} from './mcp-file.mjs';

const packageRoot = fileURLToPath(new URL('../',import.meta.url));
const metadata = JSON.parse(fs.readFileSync(path.join(packageRoot,'package.json'),'utf8'));
const result = data => ({content:[{type:'text',text:typeof data==='string'?data:JSON.stringify(data)}]});
const readable = {readOnlyHint:true,destructiveHint:false,openWorldHint:false};
const writable = {readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
const questionSchema=z.object({question:z.string().min(1).max(2000),options:z.array(z.string().min(1).max(200)).min(2).max(12).optional()}).strict();

async function askMcpQuestion(server,{question,options}){
  try{
    const answerSchema=options?{type:'object',properties:{answer:{type:'string',enum:options}},required:['answer'],additionalProperties:false}:
      {type:'object',properties:{answer:{type:'string',minLength:1,title:'回答'}},required:['answer'],additionalProperties:false};
    const response=await server.server.elicitInput({mode:'form',message:question,requestedSchema:answerSchema});
    return result({status:response.action,answer:response.content?.answer??null});
  }catch(error){
    return result({status:'chat',question,options,reason:'当前客户端不支持表单问答，请直接在对话中提问并等待用户回答'});
  }
}

function toolSchema(inputSchema){
  return inputSchema?._zod?inputSchema:z.object(inputSchema).strict();
}

// Every MCP tool is first registered in the transport-independent descriptor
// registry. The server registration is only an adapter around that descriptor.
function registerMcpTool(server,registry,name,{description,inputSchema,annotations=readable},handler){
  const canonical=registry.canonical?.get(name);
  const schema=canonical?.schema??toolSchema(inputSchema);
  const spec=registerTool(registry,{name,description:canonical?.description??description,schema,
    readOnly:canonical?.readOnly??(annotations.readOnlyHint!==false),
    permissions:canonical?.permissions??(annotations.readOnlyHint===false?['write']:['read']),surfaces:['project-mcp'],
    autoApprove:canonical?.autoApprove??(annotations.readOnlyHint===false)});
  server.registerTool(name,{description:spec.description,inputSchema:spec.schema,annotations:toolAnnotations(spec)},async(...args)=>{
    try{return await handler(...args);}
    catch(error){
      if(!error.issue?.allowed||!error.issue.field)throw error;
      return {...result({...error.issue,error:error.message}),isError:true};
    }
  });
  return spec;
}

// HTTP transports are ephemeral. The workspace, evidence and review transaction
// share exactly the same lifetime as the authenticated project binding.
const bindings=new WeakMap();
function binding(root,workspace){
  if(!bindings.has(workspace))bindings.set(workspace,{ledger:evidenceLedger(),edits:externalEdits(root,workspace),parts:new Map(),pages:{}});
  return bindings.get(workspace);
}
export function makeMcpServer(root, workspace = createWorkspace(root), {elicitation=false} = {}) {
  const projectManifest=readProjectManifest(root);
  const firstScene=projectManifest?.runtimeVersion===1?projectManifest.compositions?.[0]:undefined;
  const codeVideoPipeline=firstScene?createCodeVideoPipeline({directory:root,manifest:projectManifest,scene:firstScene,
    fontPaths:collectCodeVideoFonts(...(projectManifest.compositions??[])),mode:'preview'}):null;
  const server = new McpServer({name:'vidbricks',version:metadata.version},{instructions:
    'Create and refine editable VidBricks video projects in the user-selected directory. Project-local MCP writes are pre-authorized after the user has supplied the task brief, so do not ask for a separate permission prompt for each tool. If a required creative or technical setting is missing, ask a concise question in the conversation and wait for the answer. Use native tools or the project tools freely. If design approval is requested, present images using video_workspace and wait for explicit confirmation. Choose the implementation freely. Verify approved outcomes on the actual draft before video_apply. Every apply creates a recoverable version before writing and returns the changed paths and version ID. video_guide, video_begin and video_verify (including background:true with ticket polling) are available on demand. Choose observations and workflow freely. Respect the user’s requested scope. Do not place passwords, tokens, personal data or executable shell commands in files. No shell, network fetch, model account credentials, dependency installation or unrestricted render process is exposed by these tools.'});
  const registry=createToolRegistry();
  Object.defineProperty(registry,'canonical',{value:studioTools({bound:true,pipeline:codeVideoPipeline}),enumerable:false});
  Object.defineProperty(registry,'codeVideoPipeline',{value:codeVideoPipeline,enumerable:false});
  Object.defineProperty(server,'toolRegistry',{value:registry,enumerable:false});
  Object.defineProperty(server,'codeVideoPipeline',{value:codeVideoPipeline,enumerable:false});
  registerMcpTool(server,registry,'studio_task',{description:taskDescription,inputSchema:z.object(taskFields).strict(),annotations:writable},async(args,ctx)=>{
    const {content,isError}=await studioTask(args,ctx.signal,root);
    return {content,isError};
  });
  if(elicitation)registerMcpTool(server,registry,'video_question',{description:'Ask one missing creative or technical question. This is a user-setting question, not a permission prompt.',inputSchema:questionSchema,annotations:readable},async args=>askMcpQuestion(server,args));
  const ctxState=binding(root,workspace);
  const {ledger,edits,parts}=ctxState;
  const projectView=createProjectWorkspaceView({root,agentCwd:root});
  for(const [name,definition] of Object.entries(projectViewDefinitions)){
    registerMcpTool(server,registry,name,{description:definition.description,inputSchema:definition.schema,annotations:toolAnnotations({readOnly:definition.readOnly})},
      async args=>result(projectView.execute(name,args)));
  }
  const sounds=()=>new Map([...ledger.plans.values()].flatMap(plan=>[...plan.sounds??[]]));
  workspace.proposalRevision=()=>workspace.proposal().length?edits.revision():undefined;
  workspace.profileChanged=()=>{
    ctxState.job?.stop.abort();
    delete ctxState.job;
  };
  function stage(file,text,plan){
    const ref='vidbricks-refine.json',current=JSON.parse(workspace.read(ref)??'{}');
    const values=plan?.scene&&!ledger.plan(plan.scene.id)?
      replacementValues(JSON.parse(workspace.read('vidbricks-project.json')),current,plan):current;
    const manifest=JSON.parse(text);
    validateProject(schema(manifest),manifest,values);
    const receipt=edits.stage(()=>workspace.batch(()=>{
      if(JSON.stringify(values)!==JSON.stringify(current))workspace.stage(ref,JSON.stringify(values,null,2)+'\n');
      for(const [name,source] of plan?.sources??[])workspace.stage(name,source);
      if(plan?.original?.checks)workspace.stage('vidbricks-checks.json',checkList(workspace.read('vidbricks-checks.json'),plan.scene.id,plan.original.checks));
      return workspace.stage(file,text);
    }),true,{manifest,values});
    return {...receipt,revision:edits.revision()};
  }
  const native=(name,args,signal)=>nativeTool(root,workspace,stage,name,args,signal,'project',ledger);
  const verify=async(composition,signal,shot,review,progress,references)=>{
    const {verifyNative}=await import('../runtime/agent-review.mjs');
    const {withCandidate}=await import('../runtime/observations.mjs');
    const revision=edits.revision();
    const id=composition??JSON.parse(workspace.read('vidbricks-project.json')??'{}').compositions?.[0]?.id;
    const task=authoring(ledger,id),design=task.design,profile=task.casualAd;
    const refs=referencePaths(ledger.plan(id),task);
    const report=await withCandidate(root,workspace,dir=>verifyNative(dir,composition,signal,ledger,shot,review,progress,references,root),sounds(),refs);
    if(revision!==edits.revision()||design!==task.design||profile!==task.casualAd||task!==authoring(ledger,id))throw Error('检查期间提案已变化，请重新检查');
    if(!shot)noteDelivery(task,revision,report);
    return report;
  };
  const manualLiveTools=new Set(['video_read','video_write','video_assets','video_resources','video_proposal','video_discard','video_apply','video_check','video_verify']);
  for(const [name,[description,inputSchema]] of Object.entries(liveTools)){
    if(manualLiveTools.has(name))continue;
    const read=['video_context','video_task','video_image'].includes(name);
    registerMcpTool(server,registry,name,{description,inputSchema:z.object({...inputSchema,composition:z.string().optional()}).strict(),annotations:read?readable:writable},
      async(args,ctx)=>{
        if(name==='video_begin'&&(workspace.proposal().length||parts.size)){
          const id=args.composition??JSON.parse(workspace.read('vidbricks-project.json')).compositions[0].id;
          if(!profileOnly(authoring(ledger,id),args))throw Error('请先应用或丢弃待审提案');
        }
        const {content,isError}=await native(name,args,ctx.signal);
        return {content,isError};
      });
  }
  for(const [name,{schema,description}] of Object.entries(observationTools))
    registerMcpTool(server,registry,name,{description:description+' Use original:true to compare with the saved project.',inputSchema:schema.extend({composition:z.string().optional(),candidate:z.string().min(1).optional(),original:z.boolean().optional()}).strict(),annotations:readable},async({original,...args},ctx)=>{
      const before=original||name==='video_pick'&&args.source==='original';
      if(name==='video_pick'&&args.source==='original')args.source='draft';
      const {content}=await ledger.capture(name,()=>observe(root,name,args,ctx.signal,
        before?{allowAudio:true,previewOnly:true}:{allowAudio:true,workspace,sounds:sounds()}),args);
      return {content};
    });
  registerMcpTool(server,registry,'video_layers',{description:'Read staged layers and revision. Use summary:true to locate IDs or original:true to compare with saved layers.',inputSchema:{...layerLocation,...layerOptions,original:z.boolean().optional()},annotations:readable},
    async({original,...args})=>result(layerRequest(root,args,original?undefined:workspace)));
  registerMcpTool(server,registry,'video_edit_layers',{description:'Stage a layer change using the current video_layers revision. '+layerHelp+' video_frames and video_proposal can inspect the candidate.',
    inputSchema:z.object({...layerLocation,...layerChange,...layerFile}).strict(),annotations:{...writable,destructiveHint:false}},
    async(args,ctx)=>{
      const id=args.composition??JSON.parse(workspace.read('vidbricks-project.json')).compositions[0].id;
      requireDesign(authoring(ledger,id));
      const receipt=edits.layers(await workspaceEdit(authoring(ledger,id),args,ctx.signal)),{composition}=receipt;
      const reply=await afterWrite(authoring(ledger,composition),{...result(receipt),details:{written:receipt.affected}},
        query=>ledger.capture('video_frames',()=>observe(root,'video_frames',{...query,composition},ctx.signal,
          {allowAudio:true,workspace,sounds:sounds()}),query),ctx.signal);
      return {content:reply.content};
    });
  registerMcpTool(server,registry,'video_guide',{description:'VidBricks creation skill and optional technical references.',inputSchema:{document:z.enum(Object.keys(guides)).optional()},annotations:readable},
    async({document})=>result(videoGuide(document??'skill')));
  registerMcpTool(server,registry,'video_list',{description:'List files in the bound project directory.',inputSchema:{directory:z.string().default('.')},annotations:readable},async({directory})=>result(workspace.list(directory)));
  registerMcpTool(server,registry,'video_read',{description:'Read staged text. For excerpts use offset (UTF-16) or limit. Returns text, next and revision. ifRevision skips unchanged text.',
    inputSchema:{path:z.string(),composition:z.string().optional(),page:z.number().int().positive().optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().optional(),ifRevision:z.string().optional()},annotations:readable},
    async({path:name,composition,page,...options},ctx)=>name==='scene.json'||name.startsWith('drawings/')?native('video_read',{path:name,composition,page},ctx.signal):result(Object.keys(options).length?workspace.excerpt(name,options):workspace.read(name)??'File does not exist.'));
  for(const name of ['video_stage','video_write'])registerMcpTool(server,registry,name,{description:'Stage UTF-8 content or replace one unique literal excerpt using the current video_read revision. Does not alter the live project.',
    inputSchema:{path:z.string(),composition:z.string().optional(),chunk:chunkField,content:z.string().optional(),replace:z.object({revision:z.string(),before:z.string().min(1),after:z.string()}).optional()},
    annotations:{...writable,destructiveHint:false}},async({path:name,content,replace,chunk,composition},ctx)=>{
      for(const task of activeTasks(ledger))requireDesign(task);
      if((content===undefined)===(replace===undefined))throw Error('请提供 content 或 replace 中的一项');
      if(!replace){
        const data=receivePart(parts,{path:name,content,chunk,composition});
        if(data.receipt)return result(data.receipt);
        content=data.content;
        if(name==='scene.json'||name.startsWith('drawings/'))return native('video_write',{path:name,composition,content},ctx.signal);
      }
      return result(edits.stage(()=>replace?workspace.replace(name,replace):workspace.stage(name,content),true));
    });
  registerMcpTool(server,registry,'video_proposal',{description:'Read compact changes. Use changesOnly:false for full files. Pass the exact proposalRevision to apply without paging through unchanged data.',inputSchema:{page:z.number().int().positive().optional(),changesOnly:z.boolean().optional()},annotations:readable},async({changesOnly,page})=>{
    const revision=edits.revision();
    if(!page&&changesOnly===undefined&&ledger.plans.size){
      const before=readProjectManifest(root),after=JSON.parse(workspace.read('vidbricks-project.json'));
      const scenes=after.compositions.filter(s=>ledger.plans.has(s.id)).map(s=>({
        composition:s.id,...compositionSummary(before.compositions.find(old=>old.id===s.id),s)
      }));
      const summary={revision,proposalRevision:revision,changed:scenes.flatMap(s=>s.changed.map(n=>({...n,composition:s.composition}))),
        removed:scenes.flatMap(s=>s.removed.map(id=>({composition:s.composition,id}))),
        compositions:scenes.map(({changed,removed,...meta})=>meta),
        files:workspace.proposal().map(f=>f.name),risks:[...ledger.plans.values()].map(p=>p.deferred).filter(Boolean),full:{page:1}};
      const receipt={};
      const text=proposalPage(root,JSON.stringify(summary),undefined,receipt);
      if(receipt.reviewed)edits.review();
      return result(text);
    }
    const proposal=workspace.proposal({changesOnly:changesOnly??!page}).map(c=>({...c,proposalRevision:revision}));
    const text=proposalPage(root,JSON.stringify(proposal),page,ctxState.pages);
    if(ctxState.pages.reviewed)edits.review();
    return result(page&&!text.startsWith('Page ')?'Page 1 / 1\n'+text:text);
  });
  registerMcpTool(server,registry,'video_discard',{description:'Discard the proposal. Use keepWork:true to retain the brief, work files and observations for another experiment.',inputSchema:{revision:z.string().optional(),keepWork:z.boolean().optional()},annotations:writable},async({revision,keepWork})=>{
    if(revision&&revision!==edits.revision())throw Error('提案已变化');
    ctxState.job?.stop.abort();parts.clear();ctxState.pages={};delete ctxState.job;
    const discarded=edits.discard();
    if(keepWork)abandonProposals(ledger);
    else{ledger.reset();clearAuthoring(ledger);}
    return result({discarded});
  });
  registerMcpTool(server,registry,'video_apply',{description:'Apply the current project-local proposal after verifying any requested outcomes. The tool saves a recoverable version first, then returns changed paths and the version ID.',inputSchema:{revision:z.string().optional()},annotations:writable},async({revision},ctx)=>{
    const pending=workspace.proposal();
    if(!pending.length)throw Error('没有待应用的提案');
    // The Agent reads the completed scene proposal. No second user prompt
    // is needed for that inspection or for standalone file edits.
    for(const task of activeTasks(ledger))requireDesign(task);
    if(!ledger.plans.size||revision===edits.revision())edits.review();
    edits.assertReviewed(revision);
    const stamp=edits.revision();
    if(parts.size)throw Error('仍有未完成的文件分段');
    if(workspace.read('vidbricks-project.json')&&workspace.proposal().some(c=>c.name.startsWith('src/')||['vidbricks-project.json','vidbricks-refine.json','vidbricks-checks.json'].includes(c.name))){
      const manifest=JSON.parse(workspace.read('vidbricks-project.json'));
      for(const {id} of manifest.compositions){
        assertDelivery(authoring(ledger,id),ledger.plan(id),stamp);
        if(authoring(ledger,id).pendingDrawing)throw Error('请先提交完整场景');
      }
      const {withCandidate}=await import('../runtime/observations.mjs');
      await withCandidate(root,workspace,async dir=>{
        await validateCandidate(dir,ctx.signal);
        for(const {id} of manifest.compositions)await checkOutput(dir,id,authoring(ledger,id).delivery?.output,
          {task:authoring(ledger,id),ledger,signal:ctx.signal});
      },sounds());
    }
    edits.assertReviewed(stamp);
    for(const plan of ledger.plans.values())if(plan.sounds?.size){
      const {publishSounds}=await import('../runtime/agent-sound.mjs');
      const manifest=JSON.parse(workspace.read('vidbricks-project.json'));
      const rows=await publishSounds(root,manifest,plan.sounds,plan.scene,plan.assets);
      if(rows.some((row,i)=>row.path!==[...plan.sounds.keys()][i]))throw Error('音频文件名冲突，请重新确认素材');
    }
    const changes=workspace.proposal();
    const checkpoint=await captureApplyCheckpoint(root,{paths:changes.map(change=>change.name),signal:ctx.signal});
    const applied=edits.apply(stamp);
    ctxState.job?.stop.abort();delete ctxState.job;
    ledger.reset();clearAuthoring(ledger);
    return result({applied,revision:stamp,checkpoint,changes:changes.map(({name,before,after})=>({
      path:name,created:before===null,deleted:after===null,beforeBytes:before===null?0:Buffer.byteLength(before),afterBytes:after===null?0:Buffer.byteLength(after)
    }))});
  });
  registerMcpTool(server,registry,'video_undo',{description:'Undo the most recent MCP apply if those files have not changed since.',inputSchema:{},annotations:writable},async()=>result({restored:workspace.undo()}));
  registerMcpTool(server,registry,'video_resources',{description:'Search components and effects, or batch motion/audio queries. Optional scene.json resourcePlan accepts each query with target and chosen candidate. Check resourceTrials for actual use.',
    inputSchema:{...resourceFields,composition:z.string().optional()},annotations:readable},
    async(args,ctx)=>{
      const manifest=JSON.parse(workspace.read('vidbricks-project.json')??'{}');
      const id=args.composition??manifest.compositions?.[0]?.id;
      const task=authoring(ledger,id);
      return result(await resourceQuery(root,manifest,args,{signal:ctx.signal,brief:effectiveBrief(task),library:task.library,files:()=>taskMedia(root,manifest,task)}));
    });
  registerMcpTool(server,registry,'video_assets',{description:'Inspect saved media paths and available metadata without transmitting file contents.',
    inputSchema:{query:z.string().optional(),kind:z.string().optional(),offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional()},annotations:readable},
    async args=>result(inspectAssets(root,args)));
  for(const name of ['video_check','video_verify'])registerMcpTool(server,registry,name,{
    description:name==='video_verify'?'Verify the current revision. section:summary for compact results. references accepts external inspection receipts. Samples are not full acceptance.':
      'Check staged structure. render:true also verifies actual controls and returns images. Use video_pick for fast inspection.',
    inputSchema:z.object({...(name==='video_check'?shotFields:{}),...auditFields,composition:z.string().optional()}).strict(),
    annotations:readable},async(args,ctx)=>{
    const {withCandidate}=await import('../runtime/observations.mjs');
    if(name==='video_check'&&args.render===false&&!args.shot&&!args.ticket&&!args.review&&!args.references&&!args.section)
      return withCandidate(root,workspace,dir=>result(checkDesktopProject(dir,{acceptance:true})),sounds());
    if(name==='video_check'&&!args.render&&!args.shot&&!args.ticket&&!args.background&&!args.review&&!args.references&&!args.section&&!workspace.proposal().length&&!ledger.plans.size)
      return result(checkDesktopProject(root,{acceptance:true}));
    const {content,isError}=await ledger.capture(name,()=>runAudit(ctxState,edits.revision(),args,ctx.signal,
      (stop,progress)=>verify(args.composition,stop,args.shot,args.review,progress,args.references)));
    return {content,isError};
  });
  return server;
}

export async function serveAppMcp(){
  const {windowTools,callWindow}=await import('./studio-tools.mjs');
  const mcpWindowRequest=(method,args,signal)=>studioRequest(method,method.startsWith('project_')?args:{...args,mcpTrusted:true},signal);
  const server=new McpServer({name:'studio-app',version:metadata.version},{instructions:'studio_selection reads the current selection without a component name. When several windows are open use studio_projects to identify the target. The current draft, media and creation tools are shared. Ask concise task questions in the conversation when a required setting is missing. Project-local changes are pre-authorized by the user brief, so do not ask for a separate MCP permission prompt. Use native tools or the project tools freely. If design approval is requested, present images using video_workspace and wait for explicit confirmation. Verify approved outcomes on the current draft before applying. Return the changed layers or files and version ID. video_guide and studio_guide are available on demand.'});
  Object.defineProperty(server,'toolRegistry',{value:windowTools,enumerable:false});
  for(const [name,spec] of windowTools){
    server.registerTool(name,{description:spec.description,inputSchema:spec.schema,annotations:toolAnnotations(spec)},async(args,ctx)=>{
      const {content,isError}=await callWindow(mcpWindowRequest,name,args,ctx.signal);
      return {content,isError};
    });
  }
  await server.connect(new StdioServerTransport());
  return server;
}
// A desktop invitation owns one live transaction. Never fall back to the
// disk project if its host expires, even when a native client resumes.
export function makeTaskMcpServer(root,ticket){
  taskFields.ticket.parse(ticket);
  const server=new McpServer({name:'vidbricks',version:metadata.version},{instructions:
    'These tools operate on the inviting editor’s current draft, including unsaved changes. Choose your native tools and workflow freely. Inspect media with video_pick, video_frames or video_audio. Return the draft to the editor for review and application. Do not recreate an earlier proposal to apply it.'});
  const registry=studioTools({bound:true});
  for(const [name,spec] of registry){
    server.registerTool(name,{description:spec.description,inputSchema:spec.schema,annotations:toolAnnotations(spec)},
      async(args,ctx)=>{
        const {content,isError}=await studioTask({ticket,tool:name,args},ctx.signal,root);
        return {content,isError};
      });
  }
  server.registerTool('studio_task',{description:taskDescription,inputSchema:z.object(taskFields).strict()},async(input,ctx)=>{
    if(input.ticket!==ticket)throw Error('请使用当前编辑器任务的 ticket');
    const {content,isError}=await studioTask(input,ctx.signal,root);
    return {content,isError};
  });
  return server;
}

async function serveMcpFile({root,workspace}){
  const id=crypto.randomUUID(),token=crypto.randomBytes(32).toString('hex');
  const directory=path.join(stateDir,'mcp-file-'+id),connectionFile=path.join(stateDir,'mcp-'+id+'.json');
  const server=makeMcpServer(root,workspace);
  const transport=new FileMcpServerTransport();
  await server.connect(transport);
  let bridge;
  try{bridge=await createMcpFileBridge({directory,token,handle:(message,reply)=>transport.receive(message,reply)});}
  catch(error){await transport.close();await server.close();throw error;}
  try{
    fs.writeFileSync(connectionFile,JSON.stringify({transport:'file-bearer',directory,token,root},null,2)+'\n',{mode:0o600,flag:'wx'});
  }catch(error){await bridge.close();await transport.close();await server.close();throw Error('无法创建私有 MCP 文件连接信息。'+(error.code??error.message));}
  console.error(`MCP 已切换到文件通道，连接信息保存在 ${connectionFile}。请勿公开该文件。`);
  let closed=false;
  const onSignal=()=>{void close();};
  const close=async()=>{if(closed)return;closed=true;process.off('SIGINT',onSignal);process.off('SIGTERM',onSignal);await bridge.close();await transport.close();await server.close();fs.rmSync(connectionFile,{force:true});};
  process.once('SIGINT',onSignal);process.once('SIGTERM',onSignal);
  return {transport:'file-bearer',directory,token,connectionFile,close};
}

export async function serveMcp({root,stdio=false,file=false,port=43924,tokenFile}) {
  root=fs.realpathSync(root);
  if(stdio&&process.env.VIDBRICKS_TASK_TICKET!==undefined){
    const ticket=process.env.VIDBRICKS_TASK_TICKET;
    const server=makeTaskMcpServer(root,ticket);
    // Test the actual stdio server's access, not the sandbox of a terminal
    // launched by the model. Never bind a dead invitation to the disk editor.
    const list=await studioTask({ticket,tool:'list'},undefined,root);
    if(list.content.some(row=>/^profile  /m.test(row.text??'')))
      await studioTask({ticket,tool:'profile',args:{probe:'stdio'}},AbortSignal.timeout(10000),root);
    await server.connect(new StdioServerTransport());
    return server;
  }
  const workspace=createWorkspace(root);
  if(file)return serveMcpFile({root,workspace});
  if (stdio) {
    const server=makeMcpServer(root,workspace,{elicitation:true});
    await server.connect(new StdioServerTransport());
    return server;
  }
  if (!Number.isInteger(port)||port<0||port>65535) throw Error('MCP 端口无效');
  let token;
  if(tokenFile) {
    token=fs.readFileSync(tokenFile,'utf8').trim();
    if(!/^[a-f\d]{64}$/.test(token))throw Error('MCP token 文件需要 64 位十六进制随机字符串');
  } else token=crypto.randomBytes(32).toString('hex');
  const route=`/mcp/${token}`;
  const httpServer=http.createServer(async(req,res)=>{
    // The unguessable connector path is a bearer capability. Never log requests or connector URLs.
    const requestPath=req.url?.split('?')[0]??'';
    const supplied=Buffer.from(requestPath), expected=Buffer.from(route);
    if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected)) {res.writeHead(404).end();return;}
    if(req.headers.origin&&!['https://chatgpt.com','https://chat.openai.com'].includes(req.headers.origin)) {res.writeHead(403).end();return;}
    if(!['POST','GET','DELETE'].includes(req.method)) {res.writeHead(405).end();return;}
    const server=makeMcpServer(root,workspace);
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true,maxRequestBodySize:projectBytes*3+65536});
    res.on('close',()=>{void transport.close();void server.close();});
    try {
      await server.connect(transport);
      await transport.handleRequest(req,res);
    } catch {
      if(!res.headersSent)res.writeHead(500).end('MCP request failed');else res.end();
    }
  });
  try{await new Promise((resolve,reject)=>{httpServer.once('error',reject);httpServer.listen(port,'127.0.0.1',resolve);});}
  catch(error){if(['EPERM','EACCES','EADDRNOTAVAIL'].includes(error?.code))return serveMcpFile({root,workspace});throw error;}
  const address=httpServer.address();
  const connectionFile=path.join(root,`.vidbricks-mcp-${address.port}.json`);
  try {
    fs.writeFileSync(connectionFile,JSON.stringify({url:`http://127.0.0.1:${address.port}${route}`,root,port:address.port},null,2)+'\n',{mode:0o600,flag:'wx'});
  } catch (error) {
    await new Promise(resolve=>httpServer.close(resolve));
    throw Error(`无法创建私有 MCP 连接文件。若有旧文件，请确认旧服务已停止后移除。${error.code??error.message}`);
  }
  console.error(`MCP 已绑定到所选工程，连接信息保存在 ${connectionFile}。请勿公开该文件或连接地址。`);
  console.error('ChatGPT 需要可达的 HTTPS 地址或 Secure MCP Tunnel。接入说明见发行包 CHATGPT.md。');
  const close=()=>{httpServer.close();httpServer.closeAllConnections();};
  process.once('SIGINT',close);
  process.once('SIGTERM',close);
  httpServer.once('close',()=>{
    process.off('SIGINT',close);process.off('SIGTERM',close);
    fs.rmSync(connectionFile,{force:true});
  });
  return httpServer;
}
