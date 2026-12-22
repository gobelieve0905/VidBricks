import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assetFile} from './content-project.mjs';
import {rendererContract,encoderContract,assertUsableRendererIdentity} from '../scripts/render/renderer-contract.mjs';
import {shellIdentity} from '../scripts/render/prepare.mjs';
import {encoderIdentity} from '../scripts/render/encoder.mjs';

export const codeVideoPipelineContract = 'vidbricks.code-video-pipeline.v1';
export const codeVideoRuntime = Object.freeze({version: 1,entry: 'src/index.tsx',stage: 'src/Stage.tsx'});
export const codeVideoAudio = Object.freeze({
  sampleRate: 48000,
  channels: 2,
  mixer: 'runtime/audio.mjs#mixChunks',
  decode: 'readPcm-or-browserAudio-v1',
});

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const packageFiles = Object.freeze({
  root: 'package.json',
  runtime: 'runtime/package.json',
  renderer: 'scripts/render/package.json',
});
const requiredParity = Object.freeze(['react','react-dom','esbuild','typescript','pngjs','puppeteer-core']);
const hashJson = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw Error('无法读取运行时依赖清单 '+file, {cause: error}); }
}

function declaredDependencies(pkg) {
  return Object.fromEntries(Object.entries({...pkg.dependencies, ...pkg.devDependencies}).sort(([a],[b])=>a.localeCompare(b)));
}

export function dependencyManifest(root = repositoryRoot, projectRoot = root) {
  const packages = {};
  for (const [scope,file] of Object.entries(packageFiles)) {
    const pkg = readJson(path.join(root,file));
    packages[scope] = {name: pkg.name, version: pkg.version ?? null, dependencies: declaredDependencies(pkg)};
  }
  const rootDeps = packages.root.dependencies;
  const drift = [];
  for (const [scope] of Object.entries(packageFiles)) {
    if (scope === 'root') continue;
    for (const name of requiredParity) {
      const value = packages[scope].dependencies[name];
      if (value !== undefined && value !== rootDeps[name]) drift.push(scope+' / '+name);
    }
  }
  if (drift.length) throw Error('代码视频依赖版本未统一 '+drift.join('、'));
  const lockFile = path.join(root, 'package-lock.json');
  const lockHash = fs.statSync(lockFile, {throwIfNoEntry: false})?.isFile()
    ? createHash('sha256').update(fs.readFileSync(lockFile)).digest('hex') : null;
  // The installed VidBricks packages describe the host runtime. The project
  // lock is a second input and must be included so a project cannot silently
  // render with a different dependency graph after being moved to another
  // machine.
  const projectLocks = ['package-lock.json','dependency-lock.json','pnpm-lock.yaml','yarn.lock','bun.lockb'];
  const projectLock = projectLocks.map(file=>({file,path:path.join(projectRoot,file) }))
    .find(({path:file})=>fs.statSync(file,{throwIfNoEntry:false})?.isFile());
  const workspaceLock = projectLock ? {
    file: projectLock.file,
    sha256: createHash('sha256').update(fs.readFileSync(projectLock.path)).digest('hex'),
  } : null;
  return {packages,lockHash,workspaceLock,fingerprint:hashJson({packages,lockHash,workspaceLock})};
}

function assetFontPath(directory, manifest, file) {
  const relative = (manifest.publicDir ?? 'public') + '/' + file;
  return assetFile(directory, relative);
}

function fontEntry(directory, manifest, file) {
  if (typeof file !== 'string' || !/^[^/].*\.(?:woff2?|ttf|otf)$/i.test(file) || file.includes('..'))
    throw Error('字体路径无效 '+file);
  const location = assetFontPath(directory, manifest, file);
  const data = fs.readFileSync(location);
  return {path:file,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
}

function collect(value,output) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach(item=>collect(item,output));
  for (const [key,item] of Object.entries(value)) {
    if (key === 'font' && typeof item === 'string' && /\.(?:woff2?|ttf|otf)$/i.test(item)) output.add(item);
    collect(item,output);
  }
}

export function collectCodeVideoFonts(...values) {
  const files = new Set();
  values.forEach(value=>collect(value,files));
  return [...files].sort();
}

export function fontManifest({directory,manifest,fontPaths=[]} = {}) {
  if (!directory || !manifest) return {policy:'project-assets-only',files:[],fingerprint:hashJson([])};
  const files = [...new Set(fontPaths)].sort();
  const entries = files.map(file=>fontEntry(directory,manifest,file));
  return {policy:'project-assets-only',files:entries,fingerprint:hashJson(entries)};
}

export function createCodeVideoPipeline({directory,manifest,scene,fontPaths,mode='preview',platform=process.platform} = {}) {
  const runtime = {version:manifest?.runtimeVersion ?? codeVideoRuntime.version,
    entry:manifest?.entry ?? codeVideoRuntime.entry,stage:codeVideoRuntime.stage};
  if (runtime.version !== codeVideoRuntime.version || runtime.entry !== codeVideoRuntime.entry)
    throw Error('不支持的代码视频运行时 '+runtime.version+' / '+runtime.entry);
  const dependencies = dependencyManifest(repositoryRoot, directory ?? repositoryRoot);
  const fonts = fontManifest({directory,manifest,fontPaths:fontPaths ?? collectCodeVideoFonts(scene)});
  const encoder = encoderContract(platform);
  const profile = {
    contract: codeVideoPipelineContract,
    mode,
    runtime,
    dependencies,
    renderer: {...rendererContract,encoder,platform},
    encoder,
    fonts,
    audio: {...codeVideoAudio,backend:process.env.VIDBRICKS_AUDIO === 'ffmpeg' ? 'ffmpeg' : 'browser',
      decodeSource:process.env.VIDBRICKS_AUDIO === 'ffmpeg' ? 'ffmpeg' : 'readPcm-or-browserAudio'},
  };
  return {...profile,fingerprint:pipelineFingerprint(profile)};
}

export function combineCodeVideoInputDigests(...digests) {
  const values=digests.flat().filter(value=>typeof value==='string'&&/^[a-f\d]{64}$/i.test(value));
  if(!values.length)return;
  return hashJson(values.map((digest,index)=>({index,digest})));
}

export function attachCodeVideoRuntimeInputs(profile,{digest,inputs=[]}={}) {
  if(typeof digest!=='string'||!/^[a-f\d]{64}$/i.test(digest))throw Error('代码视频输入摘要无效');
  if(!Array.isArray(inputs)||inputs.some(value=>typeof value!=='string'))throw Error('代码视频输入清单无效');
  return {...profile,runtimeInputs:{algorithm:'sha256',digest,inputs:[...inputs]}};
}

export function pipelineFingerprint(profile) {
  const identity=structuredClone(profile);
  delete identity.fingerprint;
  delete identity.runtimeInputs;
  // Actual executable bytes are pinned on the render job and checked at
  // startup. They are host observations, so they do not change the portable
  // capability contract shared by synchronous workspace and MCP entries.
  if(identity.renderer)delete identity.renderer.identity;
  // Operation mode is metadata. Preview, review and export must share the
  // same capability fingerprint even though their lifecycle mode differs.
  delete identity.mode;
  return hashJson(identity);
}

export function defaultCodeVideoPipeline({mode='preview',platform=process.platform} = {}) {
  return createCodeVideoPipeline({mode,platform});
}

// Resolve bytes only at a render boundary. Listing tools or opening a project
// stays cheap, while prepare/export can pin the exact executable identities.
export function resolveCodeVideoPipeline(profile,{encoder=true}={}) {
  if (!profile || profile.contract !== codeVideoPipelineContract) throw Error('代码视频运行时契约无效');
  const shell=shellIdentity();
  const identity={shell:assertUsableRendererIdentity(shell,'浏览器渲染器')};
  if(encoder) {
    const value=encoderIdentity();
    identity.encoder=assertUsableRendererIdentity(value,'视频编码器');
  }
  const resolved={...profile,renderer:{...profile.renderer,identity}};
  return {...resolved,fingerprint:pipelineFingerprint(resolved)};
}

export function assertCodeVideoRuntimeInputsParity(...profiles) {
  if(profiles.length<2)throw Error('代码视频运行时输入不足');
  const inputs=profiles.map(profile=>profile?.runtimeInputs?.digest);
  if(inputs.some(value=>typeof value!=='string'||!/^[a-f\d]{64}$/i.test(value))||new Set(inputs).size!==1)
    throw Error('代码视频运行时源码输入不一致');
  return true;
}

export function assertCodeVideoPipelineParity(...profiles) {
  if (profiles.length < 2 || profiles.some(profile=>!profile || profile.contract !== codeVideoPipelineContract))
    throw Error('代码视频运行时契约无效');
  const expected = pipelineFingerprint(profiles[0]);
  if (profiles.some(profile=>pipelineFingerprint(profile) !== expected)) throw Error('代码视频入口运行时不一致');
  return true;
}
