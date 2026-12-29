#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
async function createProject(...args) {return (await import('./src/scaffold.mjs')).createProject(...args);}
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {daemonEndpoint} from './src/state.mjs';
import {readJson,saveJson} from './src/files.mjs';

const locate = name => fileURLToPath(new URL(name, import.meta.url));
function take(args, name) {
  const i = args.findIndex(arg => arg === name || arg.startsWith(`${name}=`));
  if (i < 0) return undefined;
  const value = args[i] === name ? args.splice(i, 2)[1] : args.splice(i, 1)[0].slice(name.length + 1);
  if (!value || value.startsWith('--')) throw Error(`${name} 缺少参数`);
  return value;
}
function open(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, {stdio: 'ignore', windowsHide: true});
  child.on('error', () => {});
  child.unref();
}
async function studio(input) {
  const root=fs.realpathSync(process.cwd());
  const file=input.includes('--file');
  const desktopFile=input.includes('--desktop-file');
  const args=input.filter(arg=>!['--no-open','--quiet','-q','--file','--desktop-file'].includes(arg));
  const executable=take(args,'--pi');
  const agent=take(args,'--agent');
  const pi=/[\\/]/.test(executable)?path.resolve(root,executable):executable;
  const port=Number(take(args,'--port')??0);
  const composition=take(args,'--composition');
  if (!Number.isSafeInteger(port)||port!==0&&(port<1024||port>65535)) throw Error('VidBricks 端口无效');
  if (args.length>1 || args.length && !/^src\/index\.[jt]sx?$/.test(args[0])) throw Error('请使用 studio [--port 端口] [--composition 合成]');
  if (!fs.existsSync(path.join(root,'vidbricks-project.json'))) throw Error('缺少 VidBricks 工程清单，请选择工程目录');
  if (readJson(path.join(root,'vidbricks-project.json')).runtimeVersion!==1) throw Error('旧工程请先执行 vidbricks scan，再迁移副本');
  const {startEditor}=await import('./runtime/editor.mjs');
  const {acquireDaemonLease,daemon,stage}=await import('./src/daemon-client.mjs');
  if (process.stdin.isTTY && !process.send && !input.includes('--no-open')) {
    const {promptLegacy}=await import('./src/legacy-daemon.mjs');
    if (!await promptLegacy()) return;
  }
  const service=await daemon();
  const endpoint=service.transport==='file-bearer'?undefined:daemonEndpoint(service);
  const lease=await acquireDaemonLease(service);
  let editor,internalToken,studioToken;
  const agentTokens=new Set();
  const internalTransport=true;
  try {
    if(internalTransport){
      const binding=await stage(service,'register',{root,args:[...agent?['--agent',agent]:[],...pi?['--pi',pi]:[]],
        port:0,internal:true,executable:pi,agent,lease:lease.token});
      internalToken=new URL(binding.url).hash.slice(1).match(/(?:^|&)vidbricks=([a-f0-9]{64})(?:&|$)/)?.[1];
      if(!internalToken)throw Error('VidBricks 内部编辑器令牌无效');
      agentTokens.add(internalToken);
    }
    editor=await startEditor({directory:root,port,executable:pi,agent,endpoint,language:process.env.VIDBRICKS_LANGUAGE,
      agentToken:internalToken,
      agentAuthorize:token=>agentTokens.has(token),
      agentRequest:internalTransport?async(route,body)=>stage(service,'agent-sync',{studioToken:internalToken,body}):undefined,
      transport:desktopFile?'desktop':file?'file-bearer':'auto'});
  } catch(error) {
    if(internalToken) await stage(service,'unregister',{token:internalToken}).catch(()=>{});
    await lease.release();
    throw error;
  }
  try {
    if(editor.transport==='file-bearer'||editor.transport==='desktop'){
      if(internalToken) await stage(service,'ready',{token:internalToken,browserUrl:editor.browserUrl});
      console.log('VidBricks file-bearer: '+JSON.stringify({transport:editor.transport,directory:editor.directory,token:editor.token,agentToken:editor.agentToken,browserUrl:editor.browserUrl}));
      if(desktopFile){
        const {createInterface}=await import('node:readline');
        const inputLines=createInterface({input:process.stdin});
        const pending=new Map();
        inputLines.on('line',line=>{
          let request;
          try{request=JSON.parse(line);}catch{return;}
          if(request?.type==='cancel'){
            pending.get(request.id)?.abort();
            return;
          }
          const controller=new AbortController();
          if(request?.id)pending.set(request.id,controller);
          void (async()=>{
            const reply={id:request?.id};
            try{
              if(!request?.id||typeof request.url!=='string')throw Error('桌面文件请求无效');
              const response=await editor.request({method:request.method??'GET',url:request.url,headers:request.headers??{},body:request.body?Buffer.from(request.body,'base64'):undefined,signal:controller.signal});
              reply.ok=response.ok;
              reply.status=response.status;
              reply.headers=Object.fromEntries(Object.entries(response.headers??{}).map(([key,value])=>[key,String(value)]));
              reply.body=response.body.toString('base64');
            }catch(error){reply.ok=false;reply.error=String(error?.message??error);reply.status=500;}
            finally{if(request?.id)pending.delete(request.id);}
            console.log('VidBricks file-response: '+JSON.stringify(reply));
          })().catch(()=>{});
        });
        await new Promise(resolve=>inputLines.once('close',()=>{for(const controller of pending.values())controller.abort();resolve();}));
        while(pending.size)await new Promise(resolve=>setTimeout(resolve,25));
        return;
      }
      await new Promise(resolve=>{
        process.once('SIGINT',resolve);process.once('SIGTERM',resolve);
        if(process.send){process.once('disconnect',resolve);if(!process.connected)resolve();}
      });
      return;
    }
    const binding=await stage(service,'register',{root,args:[...agent?['--agent',agent]:[],...pi?['--pi',pi]:[]],
      port:Number(new URL(editor.url).port),executable:pi,agent,lease:lease.token});
    const url=new URL(binding.url);
    studioToken=new URLSearchParams(url.hash.slice(1)).get('vidbricks');
    agentTokens.add(studioToken);
    url.hash='vidbricks='+(desktopFile?internalToken:studioToken);
    if (composition) url.searchParams.set('composition',composition);
    await stage(service,'ready',{token:internalToken});
    await stage(service,'ready',{token:studioToken});
    console.log('VidBricks: '+url.href);
    if (!input.includes('--no-open')) open(url.href);
    await new Promise(resolve=>{
      process.once('SIGINT',resolve);process.once('SIGTERM',resolve);
      if (process.send) {process.once('disconnect',resolve);if (!process.connected) resolve();}
    });
  } finally {
    await editor.close();
    if (studioToken) await stage(service,'unregister',{token:studioToken}).catch(()=>{});
    if (internalToken) await stage(service,'unregister',{token:internalToken}).catch(()=>{});
    await lease.release();
    if (process.connected) process.disconnect();
  }
}

async function run(command, args, cwd, env = process.env, {stdio='inherit'}={}) {
  const child = spawn(command, args, {cwd, env, stdio});
  const interrupt = () => child.kill();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const [code] = await once(child, 'close');
    if (code !== 0) throw Error(`命令未完成：${path.basename(command)}（${code ?? '已中断'}）`);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

function npm(args, cwd, env = process.env) {
  // Even an offline local pack can trigger npm's separate version check.
  // Limit the settings to this subprocess, never the user's npm config. The
  // temporary cache keeps a sandboxed run away from a possibly root-owned or
  // non-writable ~/.npm directory.
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-npm-cache-'));
  env={...env,npm_config_update_notifier:'false',npm_config_cache:cache};
  const cleanup=promise=>promise.finally(()=>fs.rmSync(cache,{recursive:true,force:true}));
  const stdio=args[0]==='pack'?['ignore','ignore','inherit']:'inherit';
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return cleanup(run(process.execPath, [process.env.npm_execpath, ...args], cwd, env, {stdio}));
  }
  // Callers supply only constant arguments. Paths are passed through cwd or env.
  if (process.platform === 'win32') return cleanup(run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], cwd, env, {stdio}));
  return cleanup(run('npm', args, cwd, env, {stdio}));
}

function diagnostics(result,rendering=false) {
  for (const {file,line,message,code} of result.warnings??[]) if(!rendering||code!=='PENDING_RENDER') console.warn([file,line,message].filter(Boolean).join(' · '));
  for(const {composition,id,op,frame} of result.verified??[])console.log('验收通过 · '+composition+' / '+id+' · '+op+' · 帧 '+frame);
  if (result.simulated!==undefined) console.log(`时间轴模拟编辑 ${result.simulated} 项`);
}
async function checkControls(root,result,layer){
  const {compositions,components}=readJson(path.join(root,'vidbricks-project.json'));
  if(layer&&!compositions.some(s=>s.objects.some(o=>o.id===layer)))
    throw Error('未找到待验证图层 '+layer);
  for(const {id,objects} of compositions){
    if(layer&&!objects.some(o=>o.id===layer))continue;
    if(!layer&&!result.pending?.some(t=>t.composition===id)&&!objects.some(o=>components?.some(c=>c.name===o.component)))continue;
    const {auditControls}=await import('./runtime/control-audit.mjs');
    const {prepare}=await import('./runtime/host.mjs');
    const snapshot=await prepare({directory:root,id});
    const {drawingSources}=await import('./runtime/agent-review.mjs');
    const controls=await auditControls(snapshot,{pending:result.pending,target:layer,drawings:drawingSources(root,snapshot)})
      .catch(error=>{if(error.issue)error.message+=' · '+JSON.stringify(error.issue);throw error;});
    for(const r of controls)console.log([id,r.id,r.key,r.status==='verified'?'实际输出变化 · 帧 '+r.frame:r.status==='isolated'?'仅单层变化，合成画面未发现变化':'无替换选项，未验证'].join(' / '));
  }
}
async function inspectFrames(root,layer,required=[],generated=false) {
  if(generated)await checkControls(root,(await import('./src/migration.mjs')).checkDesktopProject(root,{edits:true}));
  const {checkTitles}=await import('./src/title-check.mjs');
  const text=await checkTitles(root,{layer,generated});
  for(const issue of required)if(issue.action==='文字排版'&&!text.checked.includes(issue.layer))
    throw Error('修正后缺少原文字图层 '+issue.layer);
  if(text.checked.length)console.log(`检查文字框 ${text.checked.length} 个，新生成标题适配 ${text.fitted.length} 个`);
  const {verifyFrames}=await import('./src/animation-render.mjs');
  const result=await verifyFrames(root,{layer,required:required.filter(f=>f.action!=='文字排版')});
  result.failures.push(...text.failures);
  console.log(`实际抽帧 ${result.frames} 张，异常 ${result.failures.length} 张`);
  for(const issue of result.failures)console.error(JSON.stringify(issue));
  return result.failures;
}

async function initProject(args) {
  const release = take(args, '--package');
  if (args.length !== 1) throw Error('用法：vidbricks init <新目录> [--package <发行包.tgz>]');
  const root = path.resolve(args[0]);
  await createProject(root,{release,npm});
  console.log(`${root} · 接下来运行 npm ci --ignore-scripts、npm run check、npm run studio`);
}

const decomposeUsage = 'vidbricks decompose <源视频> <新目录> [--mode exact|reconstruct|hybrid] [--layer-level L0|L1|L2|L3] [--source-mode auto|code-aware|hybrid|pixel-only] [--code-source <源码文件或目录>] [--analysis <识别结果.json> | --local-analyze] [--rebuild] [--verify] [--package <发行包.tgz>] [--probe <ffprobe>]';
async function decomposeProject(args) {
  const mode=take(args,'--mode')??'hybrid';
  const layerLevel=take(args,'--layer-level')??'L3';
  const sourceMode=take(args,'--source-mode')??'auto';
  const codeSource=take(args,'--code-source');
  const analysisFile=take(args,'--analysis');
  const localAnalysis=args.includes('--local-analyze');
  if(localAnalysis)args.splice(args.indexOf('--local-analyze'),1);
  if(analysisFile&&localAnalysis)throw Error('--analysis 与 --local-analyze 只能二选一');
  const rebuild=args.includes('--rebuild');
  if(rebuild)args.splice(args.indexOf('--rebuild'),1);
  const verify=args.includes('--verify');
  if(verify)args.splice(args.indexOf('--verify'),1);
  const release=take(args,'--package');
  const probe=take(args,'--probe')??'ffprobe';
  if(args.length!==2)throw Error('用法：'+decomposeUsage);
  const source=path.resolve(args[0]);
  const root=path.resolve(args[1]);
  const analysis=analysisFile?JSON.parse(fs.readFileSync(path.resolve(analysisFile),'utf8')):undefined;
  const {prepareDecomposition}=await import('./src/decomposition.mjs');
  const result=await prepareDecomposition({root,source,release,npm,mode,layerLevel,sourceMode,codeSource,probe,analysis,localAnalysis,
    analysisBase:analysisFile?path.dirname(path.resolve(analysisFile)):undefined,rebuild,verify});
  console.log(JSON.stringify({root:result.root,manifest:result.manifest??result.decomposition,delivery:result.delivery,checks:result.checks},null,2));
}

const generateUsage = 'vidbricks generate <新目录> [--agent <id>] [--session <id>] [--model <id>] [--thinking <档位>] [--free-creation|--vidbricks-project] (--prompt "视频需求" | --brief <文件>) [--asset <文件>]… [--group-by type|object|auto] [--layer-level L0|L1|L2|L3] [--layer-override "范围=等级"]…';
async function generateProject(args) {
  const {generateWithAgent}=await import('./src/agent-cli.mjs');
  const {agentCatalog}=await import('./src/agent-catalog.mjs');
  const agent=take(args,'--agent'),nativeSession=take(args,'--session'),thinking=take(args,'--thinking');
  const {checkDesktopProject} = await import('./src/migration.mjs');
  const {userBrief} = await import('./src/video-guide.mjs');
  const prompt = take(args, '--prompt');
  const brief = take(args, '--brief');
  const groupBy=take(args,'--group-by');
  const assets=[];
  for(let file;(file=take(args,'--asset'))!==undefined;){
    if(!fs.lstatSync(file).isFile())throw Error('需要普通素材文件');
    assets.push(path.resolve(file));
  }
  const level = take(args, '--layer-level');
  const overrides = [];
  for (let value; (value = take(args, '--layer-override')) !== undefined;) overrides.push(value);
  const model = take(args, '--model');
  const release = take(args, '--package');
  const executable = take(args, '--pi');
  const projectMode=args.includes('--vidbricks-project');
  const freeCreation=!projectMode;
  for(const flag of ['--free-creation','--vidbricks-project']){
    const index=args.indexOf(flag);
    if(index>=0)args.splice(index,1);
  }
  if (args.length !== 1 || Boolean(prompt) === Boolean(brief)) throw Error('用法：' + generateUsage);
  const instruction = prompt ?? fs.readFileSync(brief, 'utf8');
  if(!instruction.trim())throw Error('请填写视频需求');
  // Validate optional preferences for both routes, but only add them to the
  // prompt when the user explicitly requested the VidBricks project workflow.
  const projectBrief=userBrief(instruction,{level,overrides,groupBy});
  const message=freeCreation?instruction:projectBrief;
  const selected=agentCatalog({cwd:process.cwd(),agent,executable}).resolve();
  if(selected.id==='external'&&!process.stdin.isTTY)throw Error('外部交接需要交互终端');
  const root = path.resolve(args[0]);
  if (fs.existsSync(root)) throw Error('请选择尚不存在的项目目录');
  const cwd = path.dirname(root);
  if (!fs.statSync(cwd).isDirectory()) throw Error('请先创建项目的上级目录');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  function validateGenerated(){
    diagnostics(checkDesktopProject(root,{edits:true}));
    const scenes=readJson(path.join(root,'vidbricks-project.json')).compositions;
    if(scenes.some(s=>s.animationVersion!==1))throw Error('新工程需要 animationVersion:1 以启用可编辑动画');
  }
  // Free creation uses a plain workspace. There is intentionally no
  // vidbricks-project.json, runtime scaffold or npm dependency tree.
  if(freeCreation)fs.mkdirSync(root,{recursive:true,mode:0o700});
  else await createProject(root,{release,npm});
  const items=[];
  try {
    if(assets.length){
      if(freeCreation){
        const inputDir=path.join(root,'inputs');
        fs.mkdirSync(inputDir,{recursive:true,mode:0o700});
        for(const [index,file] of assets.entries()){
          const parsed=path.parse(path.basename(file));
          const base=parsed.base||`asset-${index+1}`;
          let name=base,suffix=2;
          while(fs.existsSync(path.join(inputDir,name)))name=`${parsed.name}-${suffix++}${parsed.ext}`;
          fs.copyFileSync(file,path.join(inputDir,name),fs.constants.COPYFILE_EXCL);
          items.push(path.posix.join('inputs',name));
        }
      }else{
        const {importMedia}=await import('./runtime/media-library.mjs');
        const manifest=readJson(path.join(root,'vidbricks-project.json'));
        for(const file of assets){
          const stream=fs.createReadStream(file);
          try{
            const item=await importMedia(root,manifest,path.basename(file),stream);
            items.push(item.path);
          }finally{stream.destroy()}
        }
      }
    }
    const result=await generateWithAgent({cwd:root,executable,agent:selected.id,agentIdentity:selected.identity,model,freeCreation,
      thinking,nativeSession,prompt:message,signal:controller.signal,
      report:event=>{if(event.tool)console.log('制作进度 · '+event.tool);}},items);
    if(result.session)console.log('原生会话 '+result.session);
    if(!freeCreation)validateGenerated();
  } catch (error) {
    throw Error(`生成未完成，已写入文件保留在 ${root}，可以继续编辑。${error.message}`);
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
  if(!freeCreation){
    try { await npm(['ci','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1'],root); }
    catch { throw Error(`工程源码已保留在 ${root}，依赖安装未完成，可在该目录重试 npm ci --ignore-scripts。`); }
    console.log(`可精修工程已生成到 ${root}。进入工程运行 npm run studio 或 npm run render。依赖安装未执行 lifecycle scripts。`);
  }else console.log(`自由创作工作区已生成到 ${root}。源码、图片和视频素材按原样保留，可直接继续编辑或交给拆解流程。`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if(command==='--version'||command==='-v'){
    const {version,vidbricksTestTag:testTag}=readJson(locate('./package.json'));
    const {displayVersion}=await import('./runtime/build-identity.mjs');
    console.log('VidBricks '+displayVersion({version,testTag}));
  }else if(command==='runtime-info'){
    const {runtimeDiagnostic}=await import('./src/runtime-diagnostic.mjs');
    if(args.length>1)throw Error('用法：vidbricks runtime-info [工程目录]');
    console.log(JSON.stringify(runtimeDiagnostic(fs.realpathSync(args[0]??process.cwd()),{inspectArchive:true}),null,2));
  }else if(command==='hotfix'){
    const {hotfixCommand}=await import('./runtime/hotfix.mjs');
    console.log(JSON.stringify(await hotfixCommand(args[0],args[1]),null,2));
  }else if(command==='prepare'){
    const {prepareRenderer}=await import('./scripts/render/prepare.mjs');
    const archive=take(args,'--archive'),encoderArchive=take(args,'--encoder-archive');
    if(args.length)throw Error('用法：vidbricks prepare [--archive <chrome-headless-shell.zip>] [--encoder-archive <Windows-FFmpeg.zip>]');
    const info=await prepareRenderer({archive,encoderArchive,progress:value=>{if(value%10===0)console.error(value+'%');}});
    console.log(JSON.stringify(info,null,2));
  }else if(command==='app'){
    const {studio,studioRequest}=await import('./src/app-plugin.mjs');
    const [method='projects',input]=args;
    if(args.length>2)throw Error('请传入一个 JSON 对象或 - 从标准输入读取');
    if(['tools','help'].includes(method)){
      const tools=await studio.tools();
      if(input&&!Object.hasOwn(tools,input))throw Error('没有此窗口工具');
      console.log(JSON.stringify(input?tools[input]:tools,null,2));
    }else{
      const payload=input?JSON.parse(input==='-'?fs.readFileSync(0,'utf8'):input):{};
      const data=['projects','selection','layers','preview','apply'].includes(method)?
        await studioRequest(method,payload):await studio.tool(method,payload);
      console.log(JSON.stringify(data));
      if(data.isError)process.exitCode=1;
    }
  }else if(command==='mcp'&&args.includes('--app')){
    const {serveAppMcp} = await import('./src/mcp.mjs');
    if(args.some(a=>!['--app','--stdio'].includes(a)))throw Error('应用模式不接受工程目录');
    await serveAppMcp();
  }else if(command==='layers'){
    const {layerCommand} = await import('./src/layer-api.mjs');
    const request=args[0]&&args[0]!=='list'?JSON.parse(args[0]==='-'?fs.readFileSync(0,'utf8'):args[0]):{};
    console.log(JSON.stringify(await layerCommand(process.cwd(),{...request,apply:args.includes('--apply')})));
  }else if(['pick','frames','audio'].includes(command)){
    const {observe}=await import('./src/agent-observe.mjs');
    const request=JSON.parse(args[0]==='-'?fs.readFileSync(0,'utf8'):args[0]??'{}');
    console.log(JSON.stringify(await observe(process.cwd(),'video_'+command,request,AbortSignal.timeout(120000),{allowAudio:true})));
  }else if(command==='preview'||command==='render'){
    const {prepare}=await import('./runtime/host.mjs');
    const {deliver}=await import('./runtime/delivery.mjs');
    const {exportRate}=await import('./runtime/src/export-rate.mjs');
    const id=take(args,'--composition'),at=take(args,'--frame'),rate=take(args,'--fps');
    if(command==='preview'&&rate!==undefined)throw Error('只有 render 接受 --fps');
    const fps=rate===undefined?undefined:exportRate(Number(rate));
    if (args.length>1 || (command==='render'&&at!==undefined)) throw Error('请指定一个输出文件，只有 preview 接受 --frame');
    const dest=path.resolve(args[0]??(command==='preview'?'preview.png':'video.mp4'));
    const controller=new AbortController();
    process.once('SIGINT',()=>controller.abort());
    process.once('SIGTERM',()=>controller.abort());
    const snapshot=await prepare({directory:process.cwd(),mode:'export',id});
    await deliver(snapshot,dest,{fps,frame:command==='preview'?Number(at??0):undefined,signal:controller.signal,
      onProgress:(stage,n,total)=>{if(stage!=='frames'||n%30===0||n===total)console.log(stage,n+'/'+total);}});
    console.log(dest);
  }else if (command === 'studio') await studio(args);
  else if (command === 'init') await initProject(args);
  else if (command === 'decompose') await decomposeProject(args);
  else if (command === 'generate') await generateProject(args);
  else if(['agents','setup'].includes(command)){
    const {agentCommand}=await import('./src/agent-cli.mjs');
    console.log(JSON.stringify(await agentCommand(args,take),null,2));
  }
  else if (command === 'mcp') {
    const {serveMcp} = await import('./src/mcp.mjs');
    const stdio = args.includes('--stdio');
    if (stdio) args.splice(args.indexOf('--stdio'),1);
    const file = args.includes('--file');
    if (file) args.splice(args.indexOf('--file'),1);
    const port = take(args,'--port');
    const tokenFile = take(args,'--token-file');
    if(args.length>1)throw Error('用法：vidbricks mcp [工程目录] [--stdio|--file|--port 43924] [--token-file <文件>]');
    await serveMcp({root:path.resolve(args[0]??'.'),stdio,file,port:port===undefined?43924:Number(port),tokenFile});
  }
  else if (command==='scan'||command==='migrate') {
    const {scanProject,migrateProject}=await import('./src/migration.mjs');
    const release=take(args,'--package');
    if (args.length!==(command==='scan'?0:1)) throw Error('使用 vidbricks scan 或 vidbricks migrate <独立新目录>');
    const result=command==='scan'?scanProject(process.cwd()):await migrateProject(process.cwd(),path.resolve(args[0]),{npm,release});
    console.log(JSON.stringify(result,null,2));
    if (result.status==='blocked') process.exitCode=1;
  }
  else if(command==='migrate-animation'){
    const {migrateAnimation}=await import('./src/animation-migrate.mjs');
    const release=take(args,'--package');
    const stretch=[];
    for(let id;(id=take(args,'--stretch'))!==undefined;)stretch.push(id);
    if(args.length!==1)throw Error('用法：migrate-animation <副本目录> [--stretch 图层ID]… [--package 发行包.tgz]');
    const result=await migrateAnimation(process.cwd(),path.resolve(args[0]),{npm,release,stretch});
    diagnostics(result);
    console.log('动画迁移副本 '+result.target);
  }
  else if(command==='assets'){
    const {inspectAssets}=await import('./src/asset-analysis.mjs');
    const offset=Number(take(args,'--offset')??0),limit=Number(take(args,'--limit')??30);
    if(args.length)throw Error('用法：vidbricks assets [--offset 0] [--limit 30]');
    console.log(JSON.stringify(inspectAssets(process.cwd(),{offset,limit}),null,2));
  }
  else if (command === 'check') {
    const {checkPositionProject} = await import('./src/position-check.mjs');
    const frames=args.includes('--frames'),edits=frames||args.includes('--edits');
    const layers=edits||args.includes('--layers');
    const result=layers?(await import('./src/migration.mjs')).checkDesktopProject(process.cwd(),{edits})
      :checkPositionProject(process.cwd());
    diagnostics(result,edits&&!args.includes('--layer'));
    if(layers) {
      const {checkDrawings}=await import('./src/check-drawings.mjs');
      await checkDrawings(process.cwd());
    }
    const layer=take(args,'--layer');
    if(edits)await checkControls(process.cwd(),result,layer);
    if(frames&&(await inspectFrames(process.cwd(),layer)).length)process.exitCode=1;
    console.log(`位置接口 v${result.version}：${result.count} 个位置对象，${result.events} 个时间事件${result.content === undefined ? '' : `，${result.content} 个内容对象`}，${result.entry}`);
  } else if (command === 'stop') {
    const {probe,stage}=await import('./src/daemon-client.mjs');
    const service = await probe(true);
    if (service) await stage(service, 'stop');
    console.log('VidBricks 本地后台已停止');
  } else console.log('VidBricks · AI 组件化视频设计工具\n\nvidbricks hotfix status | diagnose | check | update | install <file> | rollback\nvidbricks studio [--composition 合成] [--port 端口] [--agent <id>] [--file]\nvidbricks pick \'{"source":"draft","frames":[0,30]}\' | frames \'{"frames":[0,30]}\' | audio \'{"from":0,"to":30}\'\nvidbricks preview 静帧.png [--frame 0]\nvidbricks render 视频.mp4 [--composition 合成] [--fps 帧率]\nvidbricks agents [list | use <id> | clear | check <id> | sessions <id> | link <id> --protocol acp|claude|codex|pi --path <绝对路径> | unlink <id>]\n' + generateUsage + '\n' + decomposeUsage + '\nvidbricks init <新目录> [--package <发行包.tgz>]\nvidbricks mcp [工程目录] [--stdio|--file|--port 43924]\nvidbricks app tools | app help <工具名> | app <工具名> - | app projects | app selection | app layers - | app preview - | app apply - （窗口草稿，- 从标准输入读取 JSON）\nvidbricks layers list | layers - [--apply] （磁盘工程，默认预览，可传 scope、frames、maxEdge）\nvidbricks assets [--offset 0] [--limit 30]\nvidbricks check [--layers] [--edits] [--frames] [--layer ID]\nvidbricks scan\nvidbricks migrate <新目录>\nvidbricks migrate-animation <副本目录> [--stretch 图层ID]… [--package 发行包.tgz]\nvidbricks stop');
} catch (error) {
  if (error.startup && process.connected) process.send({startupError:error.message},()=>{});
  else console.error(error.message);
  process.exitCode = 1;
}
