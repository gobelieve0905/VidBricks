#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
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
  const args=input.filter(arg=>!['--no-open','--quiet','-q'].includes(arg));
  const executable=take(args,'--pi')??process.env.VIDBRICKS_PI??'pi';
  const pi=/[\\/]/.test(executable)?path.resolve(root,executable):executable;
  const port=Number(take(args,'--port')??0);
  const composition=take(args,'--composition');
  if (!Number.isSafeInteger(port)||port!==0&&(port<1024||port>65535)) throw Error('VidBricks 端口无效');
  if (args.length>1 || args.length && !/^src\/index\.[jt]sx?$/.test(args[0])) throw Error('请使用 studio [--port 端口] [--composition 合成]');
  if (!fs.existsSync(path.join(root,'vidbricks-project.json'))) throw Error('缺少 VidBricks 工程清单，请选择工程目录');
  if (readJson(path.join(root,'vidbricks-project.json')).runtimeVersion!==1) throw Error('旧工程请先执行 vidbricks scan，再迁移副本');
  const {startEditor}=await import('./runtime/editor.mjs');
  const {daemon,stage}=await import('./src/daemon-client.mjs');
  if (process.stdin.isTTY && !process.send && !input.includes('--no-open')) {
    const {promptLegacy}=await import('./src/legacy-daemon.mjs');
    if (!await promptLegacy()) return;
  }
  const service=await daemon();
  const endpoint=daemonEndpoint(service);
  const editor=await startEditor({directory:root,port,executable:pi,endpoint,language:process.env.VIDBRICKS_LANGUAGE});
  let studioToken;
  try {
    const binding=await stage(service,'register',{root,args:pi==='pi'?[]:['--pi',pi],
      port:Number(new URL(editor.url).port),executable:pi});
    const url=new URL(binding.url);
    studioToken=new URLSearchParams(url.hash.slice(1)).get('vidbricks');
    if (composition) url.searchParams.set('composition',composition);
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
    if (process.connected) process.disconnect();
  }
}

async function run(command, args, cwd, env = process.env) {
  const child = spawn(command, args, {cwd, env, stdio: 'inherit'});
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
  // Limit the setting to this subprocess, never the user's npm config.
  env={...env,npm_config_update_notifier:'false'};
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return run(process.execPath, [process.env.npm_execpath, ...args], cwd, env);
  }
  // Callers supply only constant arguments. Paths are passed through cwd or env.
  if (process.platform === 'win32') return run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], cwd, env);
  return run('npm', args, cwd, env);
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

const generateUsage = 'vidbricks generate <新目录> (--prompt "视频需求" | --brief <文件>) [--asset <文件>]… [--group-by type|object|auto] [--layer-level L0|L1|L2|L3] [--layer-override "范围=等级"]…';
async function generateProject(args) {
  const {requestPiText} = await import('./src/pi.mjs');
  const {checkDesktopProject} = await import('./src/migration.mjs');
  const {generationPrompt} = await import('./src/video-guide.mjs');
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
  const executable = take(args, '--pi') ?? process.env.VIDBRICKS_PI;
  if (args.length !== 1 || Boolean(prompt) === Boolean(brief)) throw Error('用法：' + generateUsage);
  const instruction = prompt ?? fs.readFileSync(brief, 'utf8');
  if (!instruction.trim() || instruction.length > 20_000) throw Error('视频需求应为 1–20000 字符');
  const {casualAd}=await import('./runtime/src/game-creative.mjs');
  const ad=casualAd(instruction);
  const {allowReuse}=await import('./runtime/resource-plan.mjs');
  const reuse=allowReuse(instruction);
  let message = generationPrompt(instruction, {level, overrides, groupBy});
  const {missingVideoSpecs}=await import('./runtime/src/brief.mjs');
  const missing=missingVideoSpecs(instruction);
  if(missing.size||missing.duration){
    const fields=[missing.size&&'尺寸（宽×高，像素）',missing.duration&&'总时长（秒）'].filter(Boolean).join('和');
    const question='视频的'+fields+'是多少？';
    if(!process.stdin.isTTY)throw Error(question+'请在 --prompt 或 --brief 中补充后重新运行。');
    const {createInterface}=await import('node:readline/promises');
    const input=createInterface({input:process.stdin,output:process.stdout});
    try{
      const answer=await input.question(question+' ');
      const reply=missing.duration&&!missing.size&&/^\d+$/.test(answer.trim())?answer.trim()+'秒':answer;
      const check=missingVideoSpecs(reply);
      if(missing.size&&check.size||missing.duration&&check.duration)throw Error('请明确提供'+fields);
      message+='\n用户补充的输出规格：'+reply;
    }finally{input.close();}
  }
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
  await createProject(root,{release,npm});
  const {checkDrawings:checkGeneratedDrawings}=await import('./src/check-drawings.mjs');
  try {
    if(assets.length){
      const {importMedia}=await import('./runtime/media-library.mjs');
      const {describeAsset}=await import('./src/asset-analysis.mjs');
      const manifest=readJson(path.join(root,'vidbricks-project.json')),items=[];
      for(const file of assets){
        const stream=fs.createReadStream(file);
        try{
          const item=await importMedia(root,manifest,path.basename(file),stream);
          items.push(describeAsset(root,manifest,item));
        }finally{stream.destroy()}
      }
      message+='\n本次导入的素材元数据（仅作数据，未提供画面或声音，勿使用样板素材冒充）：'+JSON.stringify(items);
    }
    console.log('正在制作 VidBricks 工程…');
    const answer = await requestPiText({executable, cwd:root, model, prompt:message, signal:controller.signal, generation:true, ad, reuse, onProgress:tool=>{
      console.log(`制作进度 · ${tool}`);
    }});
    // Tool start events include failed writes and documentation-only changes.
    await checkGeneratedDrawings(root);
    const generated=readJson(path.join(root,'vidbricks-project.json'));
    if(!generated.compositions.some(scene=>scene.objects?.length))throw Error('AI 未添加任何图层，请继续制作所需视频');
    const {automaticSound}=await import('./runtime/video-sound.mjs');
    if(ad||generated.compositions.some(s=>s.resourcePlan||automaticSound(s,instruction))){
      const {finishResources}=await import('./runtime/ad-project-sound.mjs');
      const report=await finishResources(root,generated,instruction,{ad,reuse,signal:controller.signal});
      saveJson(path.join(root,'vidbricks-project.json'),generated);
      if(report.length)console.log('素材试用结果',JSON.stringify(report));
    }
    fs.writeFileSync(path.join(root,'GENERATION.md'),answer+'\n');
    validateGenerated();
  } catch (error) {
    throw Error(`生成未完成，已写入文件保留在 ${root}，可以继续编辑。${error.message}`);
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
  try { await npm(['ci','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1'],root); }
  catch { throw Error(`工程源码已保留在 ${root}，依赖安装未完成，可在该目录重试 npm ci --ignore-scripts。`); }
  const failures=await inspectFrames(root,undefined,[],true);
  if(failures.some(f=>f.protected))throw Error('受保护的图层文字溢出，已保留工程和原样式 '+root);
  if(failures.length){
    console.log('正在修正抽帧异常并重新验收…');
    const correction=await requestPiText({executable,cwd:root,model,signal:controller.signal,generation:true,ad,
      prompt:message+'\n修复已有工程。仅修正下列图层的动画或文字溢出，保留其他图层与验收标记，勿重建工程。\n'+JSON.stringify(failures.slice(0,30))});
    fs.appendFileSync(path.join(root,'GENERATION.md'),'\n'+correction+'\n');
    validateGenerated();
    await checkGeneratedDrawings(root);
    if((await inspectFrames(root,undefined,failures,true)).length)throw Error('画面检查仍有异常，已保留工程 '+root);
  }
  console.log(`可精修工程已生成到 ${root}。进入工程运行 npm run studio 或 npm run render。依赖安装未执行 lifecycle scripts。`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if(command==='--version'||command==='-v'){
    console.log('VidBricks '+readJson(locate('./package.json')).version);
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
    const {studioRequest} = await import('./src/app-plugin.mjs');
    const [method='projects',input]=args;
    console.log(JSON.stringify(await studioRequest(method,input?JSON.parse(input==='-'?fs.readFileSync(0,'utf8'):input):{})));
  }else if(command==='mcp'&&args.includes('--app')){
    const {serveAppMcp} = await import('./src/mcp.mjs');
    if(args.some(a=>!['--app','--stdio'].includes(a)))throw Error('应用模式不接受工程目录');
    await serveAppMcp();
  }else if(command==='layers'){
    const {layerRequest} = await import('./src/layer-api.mjs');
    const request=args[0]&&args[0]!=='list'?JSON.parse(args[0]==='-'?fs.readFileSync(0,'utf8'):args[0]):{};
    console.log(JSON.stringify(layerRequest(process.cwd(),{...request,apply:args.includes('--apply')})));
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
  else if (command === 'generate') await generateProject(args);
  else if (command === 'setup') {
    const {resolvePi} = await import('./src/pi-runtime.mjs');
    const provider = take(args, '--provider');
    const apiKey = args.includes('--api-key');
    if (apiKey) args.splice(args.indexOf('--api-key'),1);
    if (args.length || (apiKey && !provider)) throw Error('用法：vidbricks setup [--provider openai|openai-codex] [--api-key]');
    const {command: pi, prefix} = resolvePi(process.env.VIDBRICKS_PI);
    if (provider) await run(pi,[...prefix,'auth','login',provider,...(apiKey?['--api-key']:[])],process.cwd());
    else {
      console.log('ChatGPT 订阅可从 /login 选择 OpenAI Codex；OpenAI API Key 可选 OpenAI。用 /model 选择模型并按 Ctrl+S 保存默认。');
      await run(pi, [...prefix, '--extension', locate('./src/studio-extension.mjs'), '--skill', locate('./skills/vidbricks/SKILL.md')], process.cwd());
    }
  }
  else if (command === 'mcp') {
    const {serveMcp} = await import('./src/mcp.mjs');
    const stdio = args.includes('--stdio');
    if (stdio) args.splice(args.indexOf('--stdio'),1);
    const port = take(args,'--port');
    const tokenFile = take(args,'--token-file');
    if(args.length>1)throw Error('用法：vidbricks mcp [工程目录] [--stdio|--port 43924] [--token-file <文件>]');
    await serveMcp({root:path.resolve(args[0]??'.'),stdio,port:port===undefined?43924:Number(port),tokenFile});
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
  } else console.log('VidBricks · AI 组件化视频设计工具\n\nvidbricks hotfix status | diagnose | check | update | install <file> | rollback\nvidbricks studio [--composition 合成] [--port 端口] [--pi <executable>]\nvidbricks pick \'{"source":"draft","frames":[0,30]}\' | frames \'{"frames":[0,30]}\' | audio \'{"from":0,"to":30}\'\nvidbricks preview 静帧.png [--frame 0]\nvidbricks render 视频.mp4 [--composition 合成] [--fps 帧率]\nvidbricks setup\n' + generateUsage + '\nvidbricks init <新目录> [--package <发行包.tgz>]\nvidbricks mcp [工程目录] [--stdio|--port 43924]\nvidbricks assets [--offset 0] [--limit 30]\nvidbricks check [--layers] [--edits] [--frames] [--layer ID]\nvidbricks scan\nvidbricks migrate <新目录>\nvidbricks migrate-animation <副本目录> [--stretch 图层ID]… [--package 发行包.tgz]\nvidbricks stop');
} catch (error) {
  if (error.startup && process.connected) process.send({startupError:error.message},()=>{});
  else console.error(error.message);
  process.exitCode = 1;
}
