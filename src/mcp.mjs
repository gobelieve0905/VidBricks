import {evidenceLedger} from './agent-feedback.mjs';
import {nativeTools,nativeTool} from './native-tools.mjs';
import {observationTools,observe} from './agent-observe.mjs';
import {externalEdits} from './external-edits.mjs';
import {searchResources} from './resources.mjs';
import fs from 'node:fs';
import {studioRequest} from './app-plugin.mjs';
import {layerRequest} from './layer-api.mjs';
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

const packageRoot = fileURLToPath(new URL('../',import.meta.url));
const metadata = JSON.parse(fs.readFileSync(path.join(packageRoot,'package.json'),'utf8'));
const result = data => ({content:[{type:'text',text:typeof data==='string'?data:JSON.stringify(data)}]});
const readable = {readOnlyHint:true,destructiveHint:false,openWorldHint:false};
const writable = {readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false};

const layerOptions={summary:z.boolean().optional(),query:z.string().max(200).optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(100).optional()};

export function makeMcpServer(root, workspace = createWorkspace(root)) {
  const server = new McpServer({name:'vidbricks',version:metadata.version},{instructions:
    'Create and refine editable VidBricks video projects in the user-selected directory. Read video_guide before authoring. There is no video duration or genre restriction. Stage source changes, show the proposal to the user, then apply with video_apply after their confirmation. Do not place passwords, tokens, personal data or executable shell commands in files. No shell, network fetch, model account credentials, dependency installation or unrestricted render process is exposed by these tools.'});
  const ledger=evidenceLedger();
  const edits=externalEdits(root,workspace);
  for(const [name,[description,inputSchema]] of Object.entries(nativeTools)){
    const read=['video_context','video_task'].includes(name);
    server.registerTool(name,{description:description+(read?'':' Writes are staged only. Review with video_proposal.'),inputSchema,annotations:read?readable:writable},
      async(args,ctx)=>{
        const {content}=await nativeTool(root,workspace,(file,text)=>edits.stage(()=>workspace.stage(file,text),true),name,args,ctx.signal,'project',ledger);
        return {content};
      });
  }
  for(const [name,{schema,description}] of Object.entries(observationTools))
    server.registerTool(name,{description,inputSchema:schema.shape,annotations:readable},async(args,ctx)=>{
      const {content}=await ledger.capture(name,()=>observe(root,name,args,ctx.signal,{allowAudio:true,workspace}));
      return {content};
    });
  const scope={composition:z.string().optional(),frame:z.number().int().optional()};
  server.registerTool('video_layers',{description:'Read staged layers and revision. Use summary:true to locate IDs, omit for full details.',inputSchema:{...scope,...layerOptions},annotations:readable},async args=>result(layerRequest(root,args,workspace)));
  server.registerTool('video_edit_layers',{description:'Stage a layer change for review. Use revision from video_layers. Use video_proposal before video_apply.',inputSchema:{...scope,scope:z.object({kind:z.enum(['all','selection','range','shot']),ids:z.array(z.string()).optional(),targets:z.array(z.string()).optional(),from:z.number().optional(),to:z.number().optional()}).optional(),revision:z.string(),ids:z.array(z.string()).optional(),target:z.string().optional(),action:z.enum(['up','down','front','back','above','below','inside','out','group','delete']).optional(),operations:z.array(z.object({id:z.string(),op:z.string(),value:z.unknown()})).optional()},annotations:{...writable,destructiveHint:false}},async args=>result(edits.stage(()=>layerRequest(root,args,workspace))));
  server.registerTool('video_guide',{description:'Read the production skill once. Fetch a specific contract only when needed.',inputSchema:{document:z.enum(Object.keys(guides)).default('skill')},annotations:readable},
    async({document})=>result(videoGuide(document)));
  server.registerTool('video_list',{description:'List files in the bound project directory.',inputSchema:{directory:z.string().default('.')},annotations:readable},async({directory})=>result(workspace.list(directory)));
  server.registerTool('video_read',{description:'Read staged text. For excerpts use offset (UTF-16) or limit. Returns text, next and revision. ifRevision skips unchanged text.',
    inputSchema:{path:z.string(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().optional(),ifRevision:z.string().optional()},annotations:readable},
    async({path:name,...options})=>result(Object.keys(options).length?workspace.excerpt(name,options):workspace.read(name)??'File does not exist.'));
  for(const name of ['video_stage','video_write'])server.registerTool(name,{description:'Stage UTF-8 content or replace one unique literal excerpt using the current video_read revision. Does not alter the live project.',
    inputSchema:{path:z.string(),content:z.string().optional(),replace:z.object({revision:z.string(),before:z.string().min(1),after:z.string()}).optional()},
    annotations:{...writable,destructiveHint:false}},async({path:name,content,replace})=>{
      if((content===undefined)===(replace===undefined))throw Error('请提供 content 或 replace 中的一项');
      return result(edits.stage(()=>replace?workspace.replace(name,replace):workspace.stage(name,content),true));
    });
  server.registerTool('video_proposal',{description:'Review staged changes. changesOnly:true omits identical prefix/suffix of each text file.',inputSchema:{changesOnly:z.boolean().optional()},annotations:readable},async({changesOnly})=>result(workspace.proposal({changesOnly})));
  server.registerTool('video_apply',{description:'Apply staged project source changes after user confirmation. Does not install dependencies, start VidBricks, or render.',inputSchema:{},annotations:writable},async()=>result({applied:edits.apply(),next:'Open the project in VidBricks, or run npm ci --ignore-scripts and npm run studio.'}));
  server.registerTool('video_undo',{description:'Undo the most recent MCP apply if those files have not changed since.',inputSchema:{},annotations:writable},async()=>result({restored:workspace.undo()}));
  server.registerTool('video_resources',{description:'Search component and effect IDs without sending implementation code.',
    inputSchema:{query:z.string().optional(),kind:z.enum(['component','effect']).optional(),offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(80).optional()},annotations:readable},
    async args=>result(searchResources(JSON.parse(workspace.read('vidbricks-project.json')??'{}'),args)));
  server.registerTool('video_assets',{description:'Inspect saved media paths and available metadata without transmitting file contents.',
    inputSchema:{offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional()},annotations:readable},
    async args=>result(inspectAssets(root,args)));
  for(const name of ['video_check','video_verify'])server.registerTool(name,{
    description:name==='video_verify'?'Full validation of the staged project with rendered frames.':
      'Check staged structure. render:true also verifies actual controls and returns images. Use video_pick for fast inspection.',
    inputSchema:{...(name==='video_check'?{render:z.boolean().optional()}:{}),composition:z.string().optional()},
    annotations:readable},async(args,ctx)=>{
    const {verifyNative}=await import('../runtime/agent-review.mjs');
    const {withCandidate}=await import('../runtime/observations.mjs');
    if(name==='video_check'&&!args.render)return withCandidate(root,workspace,dir=>result(checkDesktopProject(dir,{acceptance:true})));
    const {content,isError}=await ledger.capture(name,()=>withCandidate(root,workspace,dir=>verifyNative(dir,args.composition,ctx.signal,ledger)));
    return {content,isError};
  });
  return server;
}

export async function serveAppMcp(){
  const {liveTools,liveRead}=await import('./live-production.mjs');
  const server=new McpServer({name:'studio-app',version:metadata.version},{instructions:'Select an open window with studio_projects. For production read video_guide and video_task, inspect any draft or reference frames with video_frames, then use video_proposal before video_apply. For precision editing use studio_guide, studio_layers and studio_preview. Confirm with the user before applying. Save in VidBricks.'});
  server.registerTool('studio_guide',{description:'Read exact editing operations, keyframe rules, shared component semantics, hierarchy behavior, and the preview/apply workflow.',inputSchema:{},annotations:readable},async()=>result(fs.readFileSync(path.join(packageRoot,'STUDIO-EDITING-V1.md'),'utf8')));
  server.registerTool('video_guide',{description:'Read the production skill or a shared guide.',inputSchema:{document:z.enum(Object.keys(guides)).default('skill')},annotations:readable},async({document})=>result(videoGuide(document)));
  for(const [name,[description,shape]] of Object.entries(liveTools)){
    const inputSchema={...shape,composition:z.string().optional(),project:z.string(),windowId:z.string().optional()};
    server.registerTool(name,{description,inputSchema,annotations:liveRead(name)?readable:writable},async(args,ctx)=>{
      const {content,isError}=await studioRequest(name,args,ctx.signal);
      return {content,isError};
    });
  }
  for(const [name,{description,schema}] of Object.entries(observationTools))
    server.registerTool(name,{description,inputSchema:{...schema.shape,project:z.string(),windowId:z.string().optional()},annotations:readable},async(args,ctx)=>{
      const {content}=await studioRequest(name,args,ctx.signal);
      return {content};
    });
  const scope={project:z.string(),windowId:z.string().optional(),composition:z.string().optional(),frame:z.number().int().optional()};
  const change={...scope,changesOnly:z.boolean().optional(),revision:z.string(),action:z.enum(['up','down','front','back','inside','out','above','below','group','delete']).optional(),ids:z.array(z.string()).optional(),target:z.string().optional(),inheritTime:z.boolean().optional(),operations:z.array(z.object({op:z.string(),id:z.string(),value:z.unknown()})).optional()};
  for(const [method,inputSchema,description] of [['projects',{},'List open projects and editing windows'],['layers',{...scope,...layerOptions,selectedOnly:z.boolean().optional()},'Read live draft and selection. Use summary:true to locate IDs, omit for full details. Filter by name/id, selectedOnly or page via offset and limit.'],['preview',change,'Preview without writing. changesOnly:true returns changed rows, falling back to full tree'],['apply',change,'Apply confirmed changes as one undoable edit; save in VidBricks']]){
    server.registerTool('studio_'+method,{description,inputSchema,annotations:method==='apply'?writable:readable},async args=>{
      const data=await studioRequest(method,args);
      // A running older daemon may share this protocol but ignore paging.
      if(method==='layers'&&data.total===undefined&&(args.query||args.selectedOnly||args.offset!==undefined||args.limit!==undefined)){
        const query=args.query?.toLowerCase()??'',offset=args.offset??0;
        const rows=data.rows.filter(row=>(!args.selectedOnly||data.selection.includes(row.id))&&[row.name,row.id,row.component].some(v=>v?.toLowerCase().includes(query)));
        return result({...data,total:rows.length,offset,rows:rows.slice(offset,offset+(args.limit??50))});
      }
      return result(data);
    });
  }
  await server.connect(new StdioServerTransport());
  return server;
}
export async function serveMcp({root,stdio=false,port=43924,tokenFile}) {
  root=fs.realpathSync(root);
  const workspace=createWorkspace(root);
  if (stdio) {
    const server=makeMcpServer(root,workspace);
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
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.on('close',()=>{void transport.close();void server.close();});
    try {
      await server.connect(transport);
      await transport.handleRequest(req,res);
    } catch {
      if(!res.headersSent)res.writeHead(500).end('MCP request failed');else res.end();
    }
  });
  await new Promise((resolve,reject)=>{httpServer.once('error',reject);httpServer.listen(port,'127.0.0.1',resolve);});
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
