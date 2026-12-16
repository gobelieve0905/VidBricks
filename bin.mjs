#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {daemonFile, endpoint, protocol, stateDir} from './src/state.mjs';
import {readJson} from './src/files.mjs';

const locate = name => fileURLToPath(new URL(name, import.meta.url));
const stage = async (token, action, body = {}) => {
  const res = await fetch(`${endpoint}/admin/${action}`, {
    method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
    body: JSON.stringify(body), signal: AbortSignal.timeout(2500),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result;
};
async function probe(allowOlder = false) {
  try {
    const info = readJson(daemonFile);
    const result = await stage(info.token, 'ping');
    if (!allowOlder && result.protocol !== protocol) throw Error('后台版本不同，请先运行 npx remotion-studio-agent stop，再重新打开 Studio');
    return info.token;
  } catch (error) {
    if (error.message.includes('后台版本')) throw error;
    return null;
  }
}
async function daemon() {
  const existing = await probe();
  if (existing) return existing;
  fs.mkdirSync(stateDir, {recursive: true, mode: 0o700});
  const log = fs.openSync(path.join(stateDir, 'daemon.log'), 'a', 0o600);
  try {
    const child = spawn(process.execPath, [locate('./src/daemon.mjs')], {detached: true, stdio: ['ignore', log, log], windowsHide: true});
    child.on('error', () => {});
    child.unref();
  } finally { fs.closeSync(log); }
  for (let i = 0; i < 50; i++) {
    await delay(100);
    const token = await probe();
    if (token) return token;
  }
  throw Error(`本机后台未启动，请检查 ${path.join(stateDir, 'daemon.log')}`);
}
function take(args, name) {
  const i = args.findIndex(arg => arg === name || arg.startsWith(`${name}=`));
  if (i < 0) return undefined;
  const value = args[i] === name ? args.splice(i, 2)[1] : args.splice(i, 1)[0].slice(name.length + 1);
  if (!value || value.startsWith('--')) throw Error(`${name} 缺少参数`);
  return value;
}
async function freePort() {
  const server = net.createServer();
  server.listen(0);
  await once(server, 'listening');
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}
function open(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, {stdio: 'ignore', windowsHide: true});
  child.on('error', () => {});
  child.unref();
}
async function studio(input) {
  const root = fs.realpathSync(process.cwd());
  const args = input.filter(arg => arg !== '--no-open');
  const keepArgs = [...args];
  const executable = take(args, '--pi') ?? process.env.REMOTION_AGENT_PI ?? 'pi';
  const pi = executable.includes('/') || executable.includes('\\') ? path.resolve(root, executable) : executable;
  const requireProject = createRequire(path.join(root, 'package.json'));
  let cliPackage;
  try { cliPackage = requireProject.resolve('@remotion/cli/package.json'); }
  catch { throw Error('当前项目未安装 @remotion/cli，请先安装项目依赖'); }
  const cli = path.resolve(path.dirname(cliPackage), readJson(cliPackage).bin.remotion);
  const explicitConfig = take(args, '--config');
  const config = explicitConfig ? path.resolve(root, explicitConfig) : ['remotion.config.ts', 'remotion.config.js'].map(name => path.join(root, name)).find(file => fs.existsSync(file));
  if (config && !fs.existsSync(config)) throw Error('找不到指定的 Remotion 配置');
  const explicitPort = take(args, '--port');
  const studioPort = explicitPort === undefined ? await freePort() : Number(explicitPort);
  if (!Number.isInteger(studioPort) || studioPort < 1024 || studioPort > 65535) throw Error('Studio 端口无效');
  // Remotion announces the bound port at info level. Keep that event even with a quiet project config.
  for (const flag of ['--quiet', '-q']) {
    for (let i = args.indexOf(flag); i !== -1; i = args.indexOf(flag)) args.splice(i, 1);
  }
  take(args, '--log');
  // Reopening allocates a fresh port, while preserving the original project options.
  take(keepArgs, '--port');
  take(keepArgs, '--pi');
  if (pi !== 'pi') keepArgs.push('--pi', pi);
  const token = await daemon();
  const scratch = fs.mkdtempSync(path.join(root, '.remotion-agent-'));
  let studioToken;
  try {
    const binding = await stage(token, 'register', {root, args: keepArgs, port: studioPort, executable: pi});
    studioToken = new URLSearchParams(new URL(binding.url).hash.slice(1)).get('remotion-agent');
    const entry = path.join(scratch, 'browser.mjs');
    const generated = path.join(scratch, 'config.js');
    const language = process.env.VIDBRICKS_LANGUAGE === 'en' ? 'en' : 'zh';
    fs.writeFileSync(entry, `import { mount } from ${JSON.stringify(locate('./src/browser.mjs'))};\nmount(${JSON.stringify(endpoint)}, ${JSON.stringify(language)}, ${JSON.stringify(path.basename(scratch))});\n`);
    const languageRule = {loader: locate('./src/studio-zh-loader.cjs'), enforce: 'pre'};
    fs.writeFileSync(generated, `${config ? `import ${JSON.stringify(config)};\n` : ''}import {Config} from '@remotion/cli/config';\nconst entry = ${JSON.stringify(entry)};\nconst addAgent = config => {\n  const rule = {...${JSON.stringify(languageRule)}, test: ${/[\\/]@remotion[\\/]studio[\\/]dist[\\/].*\.m?js$/}};\n  if (Array.isArray(config.entry)) return {...config, entry: [entry, ...config.entry], module: {...config.module, rules:[rule, ...(config.module?.rules ?? [])]}};\n  console.warn('VidBricks: unsupported Studio bundler entry. Studio will start without the panel.');\n  return config;\n};\nif (Config.overrideBundlerConfig) Config.overrideBundlerConfig(addAgent);\nelse Config.overrideWebpackConfig(addAgent);\n`);
    // Avoid reusing a stock Studio that has no injected panel.
    const preload = process.platform === 'win32' ? ['--require', locate('./src/windows-claude.cjs')] : [];
    const child = spawn(process.execPath, [...preload, cli, 'studio', ...args, '--force-new', '--no-open', '--log=info', '--config', generated, '--port', String(studioPort)], {cwd: root, stdio: ['inherit', 'pipe', 'inherit'], windowsHide: true});
    const stopped = once(child, 'close');
    let std = '';
    let ready = false;
    let startupFailed = false;
    child.stdout.on('data', chunk => {
      process.stdout.write(chunk);
      if (ready) return;
      std = (std + chunk.toString()).slice(-8000);
      const match = std.replace(/\x1b\[[0-9;]*m/g, '').match(/Local:\s+http:\/\/localhost:(\d+)/);
      if (!match) return;
      ready = true;
      if (Number(match[1]) !== studioPort) {
        startupFailed = true;
        console.error(`Studio 端口 ${studioPort} 已被使用，请使用空闲端口。`);
        child.kill();
        return;
      }
      void stage(token, 'ready', {token: studioToken}).then(() => {
        // Older desktop launchers parse the original prefix from the output pipe.
        const label = process.stdout.isTTY ? "VidBricks" : "Remotion Agent Studio";
        console.log(`${label}: ${binding.url}`);
        if (!input.includes('--no-open')) open(binding.url);
      }).catch(error => { startupFailed = true; console.error(error.message); child.kill(); });
    });
    const interrupt = () => child.kill();
    if (process.send) {
      process.once('disconnect', interrupt);
      if (!process.connected) interrupt();
    }
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    try { const [code] = await stopped; process.exitCode = startupFailed ? 1 : code ?? 0; }
    finally { process.off('disconnect', interrupt); process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); if (process.connected) process.disconnect(); }
  } finally {
    fs.rmSync(scratch, {recursive: true, force: true});
    if (studioToken) await stage(token, 'unregister', {token: studioToken}).catch(() => {});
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
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return run(process.execPath, [process.env.npm_execpath, ...args], cwd, env);
  }
  // Callers supply only constant arguments. Paths are passed through cwd or env.
  if (process.platform === 'win32') return run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], cwd, env);
  return run('npm', args, cwd, env);
}

async function createProject(root, release) {
  const metadata = readJson(locate('./package.json'));
  const filename = `${metadata.name}-${metadata.version}.tgz`;
  const input = release && path.resolve(release);
  if (input && (!input.endsWith('.tgz') || !fs.statSync(input).isFile())) throw Error('请提供当前版本的 npm 发行包 .tgz');
  const comp = 'LayeredScene';
  const json = (name, value) => fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + '\n');
  fs.mkdirSync(root);
  try {
    fs.cpSync(locate('./starter/'), root, {recursive: true});
    const vendor = path.join(root, 'vendor');
    fs.mkdirSync(vendor);
    if (input) fs.copyFileSync(input, path.join(vendor, filename));
    else {
      // Repack the installed distribution to make the generated project relocatable.
      await npm(['pack', '--ignore-scripts', '--quiet'], locate('./'), {...process.env, npm_config_pack_destination: vendor});
    }
    json('package.json', {
      name: 'editable-video', private: true, type: 'module',
      scripts: {
        studio: 'remotion-studio-agent studio src/index.jsx', check: 'remotion-studio-agent check --layers',
        still: `remotion still src/index.jsx ${comp} preview.png --frame=26`,
        render: `remotion render src/index.jsx ${comp} video.mp4`,
      },
      dependencies: {'@remotion/cli':'4.0.549', remotion:'4.0.549', react:'19.3.1', 'react-dom':'19.3.1', [metadata.name]:`file:vendor/${filename}`},
    });
    const lockPath=path.join(root,'dependency-lock.json');
    if(fs.existsSync(lockPath)){
      const lock=readJson(lockPath),spec=`file:vendor/${filename}`;
      lock.packages[''].dependencies[metadata.name]=spec;
      const dep=lock.packages[`node_modules/${metadata.name}`];
      dep.version=metadata.version;dep.resolved=spec;
      dep.integrity='sha512-'+createHash('sha512').update(fs.readFileSync(path.join(vendor,filename))).digest('base64');
      json('package-lock.json',lock);
      fs.unlinkSync(lockPath);
    }
  } catch (error) {
    fs.rmSync(root, {recursive: true, force: true});
    throw error;
  }
}

function diagnostics(result) {
  for (const {file,line,message} of result.warnings??[]) console.warn([file,line,message].filter(Boolean).join(' · '));
  if (result.simulated!==undefined) console.log(`时间轴模拟编辑 ${result.simulated} 项`);
}
async function inspectFrames(root,layer,required) {
  const {verifyFrames}=await import('./src/animation-render.mjs');
  const result=await verifyFrames(root,{layer,required});
  console.log(`实际抽帧 ${result.frames} 张，异常 ${result.failures.length} 张`);
  for(const issue of result.failures)console.error(JSON.stringify(issue));
  return result.failures;
}

async function initProject(args) {
  const release = take(args, '--package');
  if (args.length !== 1) throw Error('用法：remotion-studio-agent init <新目录> [--package <发行包.tgz>]');
  const root = path.resolve(args[0]);
  await createProject(root, release);
  console.log(`${root} · 接下来运行 npm install、npm run check、npm run studio`);
}

const generateUsage = 'remotion-studio-agent generate <新目录> (--prompt "视频需求" | --brief <文件>) [--layer-level L0|L1|L2|L3] [--layer-override "范围=等级"]…';
async function generateProject(args) {
  const {requestPiText} = await import('./src/pi.mjs');
  const {checkPositionProject} = await import('./src/position-check.mjs');
  const {generationPrompt} = await import('./src/video-guide.mjs');
  const prompt = take(args, '--prompt');
  const brief = take(args, '--brief');
  const level = take(args, '--layer-level');
  const overrides = [];
  for (let value; (value = take(args, '--layer-override')) !== undefined;) overrides.push(value);
  const model = take(args, '--model');
  const release = take(args, '--package');
  const executable = take(args, '--pi') ?? process.env.REMOTION_AGENT_PI;
  if (args.length !== 1 || Boolean(prompt) === Boolean(brief)) throw Error('用法：' + generateUsage);
  const instruction = prompt ?? fs.readFileSync(brief, 'utf8');
  if (!instruction.trim() || instruction.length > 20_000) throw Error('视频需求应为 1–20000 字符');
  const message = generationPrompt(instruction, {level, overrides});
  const root = path.resolve(args[0]);
  if (fs.existsSync(root)) throw Error('请选择尚不存在的项目目录');
  const cwd = path.dirname(root);
  if (!fs.statSync(cwd).isDirectory()) throw Error('请先创建项目的上级目录');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  function validateGenerated(){
    diagnostics(checkPositionProject(root,{requireLayers:true,edits:true}));
    const scenes=readJson(path.join(root,'remotion-agent-project.json')).compositions;
    if(scenes.some(s=>s.animationVersion!==1))throw Error('新工程需要 animationVersion:1 以启用可编辑动画');
  }
  await createProject(root, release);
  try {
    console.log('正在制作 Remotion 工程…');
    const answer = await requestPiText({executable, cwd:root, model, prompt:message, signal:controller.signal, generation:true, onProgress:tool=>{
      console.log(`制作进度 · ${tool}`);
    }});
    // Tool start events include failed writes and documentation-only changes.
    const unchanged = ['remotion-agent-project.json','src/art.jsx','src/index.jsx','src/Stage.jsx'].every(name =>
      fs.readFileSync(path.join(root,name)).equals(fs.readFileSync(locate('./starter/'+name))));
    if (unchanged) throw Error('AI 未修改示例画面或工程清单，请继续制作所需视频');
    fs.writeFileSync(path.join(root,'GENERATION.md'),answer+'\n');
    validateGenerated();
  } catch (error) {
    throw Error(`生成未完成，已写入文件保留在 ${root}，可以继续编辑。${error.message}`);
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
  try { await npm(['install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1'],root); }
  catch { throw Error(`工程源码已保留在 ${root}，依赖安装未完成，可在该目录重试 npm install --ignore-scripts。`); }
  const failures=await inspectFrames(root);
  if(failures.length){
    console.log('正在修正抽帧异常并重新验收…');
    const correction=await requestPiText({executable,cwd:root,model,signal:controller.signal,generation:true,
      prompt:message+'\n修复已有工程。仅修正下列图层的动画逻辑，保留原配置与验收标记，勿重建工程。\n'+JSON.stringify(failures.slice(0,30))});
    fs.appendFileSync(path.join(root,'GENERATION.md'),'\n'+correction+'\n');
    validateGenerated();
    if((await inspectFrames(root,undefined,failures)).length)throw Error('动画抽帧仍有异常，已保留工程 '+root);
  }
  console.log(`可精修工程已生成到 ${root}。进入工程运行 npm run studio 或 npm run render。依赖安装未执行 lifecycle scripts。`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if(command==='app'){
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
  }else if(command==='preview'||command==='render'){
    const root=process.cwd(),spec=readJson(path.join(root,'remotion-agent-project.json'));
    const manifest=createRequire(path.join(root,'package.json')).resolve('@remotion/cli/package.json');
    const cli=path.resolve(path.dirname(manifest),readJson(manifest).bin.remotion);
    const scene=take(args,'--composition')??spec.compositions[0].id;
    await run(process.execPath,[cli,command==='preview'?'still':'render',spec.entry,scene,...args,...(spec.publicDir?['--public-dir='+spec.publicDir]:[])],root);
  }else if (command === 'studio') await studio(args);
  else if (command === 'init') await initProject(args);
  else if (command === 'generate') await generateProject(args);
  else if (command === 'setup') {
    const {resolvePi} = await import('./src/pi-runtime.mjs');
    const provider = take(args, '--provider');
    const apiKey = args.includes('--api-key');
    if (apiKey) args.splice(args.indexOf('--api-key'),1);
    if (args.length || (apiKey && !provider)) throw Error('用法：remotion-studio-agent setup [--provider openai|openai-codex] [--api-key]');
    const {command: pi, prefix} = resolvePi(process.env.REMOTION_AGENT_PI);
    if (provider) await run(pi,[...prefix,'auth','login',provider,...(apiKey?['--api-key']:[])],process.cwd());
    else {
      console.log('ChatGPT 订阅可从 /login 选择 OpenAI Codex；OpenAI API Key 可选 OpenAI。用 /model 选择模型并按 Ctrl+S 保存默认。');
      await run(pi, [...prefix, '--extension', locate('./src/studio-extension.mjs'), '--skill', locate('./skills/remotion-studio-refinement/SKILL.md')], process.cwd());
    }
  }
  else if (command === 'mcp') {
    const {serveMcp} = await import('./src/mcp.mjs');
    const stdio = args.includes('--stdio');
    if (stdio) args.splice(args.indexOf('--stdio'),1);
    const port = take(args,'--port');
    const tokenFile = take(args,'--token-file');
    if(args.length>1)throw Error('用法：remotion-studio-agent mcp [工程目录] [--stdio|--port 43924] [--token-file <文件>]');
    await serveMcp({root:path.resolve(args[0]??'.'),stdio,port:port===undefined?43924:Number(port),tokenFile});
  }
  else if(command==='migrate-animation'){
    const {migrateAnimation}=await import('./src/animation-migrate.mjs');
    const stretch=[];
    for(let id;(id=take(args,'--stretch'))!==undefined;)stretch.push(id);
    if(args.length!==1)throw Error('用法：migrate-animation <副本目录> [--stretch 图层ID]…');
    const result=await migrateAnimation(process.cwd(),path.resolve(args[0]),{npm,agentRoot:locate('./'),stretch});
    diagnostics(result);
    console.log('动画迁移副本 '+result.target);
  }
  else if (command === 'check') {
    const {checkPositionProject} = await import('./src/position-check.mjs');
    const frames=args.includes('--frames'),edits=frames||args.includes('--edits');
    const result = checkPositionProject(process.cwd(),{requireLayers:edits||args.includes('--layers'),edits});
    diagnostics(result);
    if(frames&&(await inspectFrames(process.cwd(),take(args,'--layer'))).length)process.exitCode=1;
    console.log(`位置接口 v${result.version}：${result.count} 个位置对象，${result.events} 个时间事件${result.content === undefined ? '' : `，${result.content} 个内容对象`}，${result.entry}`);
  } else if (command === 'stop') {
    const token = await probe(true);
    if (token) await stage(token, 'stop');
    console.log('VidBricks 本地后台已停止');
  } else console.log('VidBricks · 基于 Remotion 的 AI 组件化视频设计工具\n\nremotion-studio-agent studio [entry] [--pi <executable>] [Remotion Studio options]\nremotion-studio-agent setup\n' + generateUsage + '\nremotion-studio-agent init <新目录> [--package <发行包.tgz>]\nremotion-studio-agent mcp [工程目录] [--stdio|--port 43924]\nremotion-studio-agent check [--layers] [--edits] [--frames] [--layer ID]\nremotion-studio-agent migrate-animation <副本目录> [--stretch 图层ID]…\nremotion-studio-agent stop');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
