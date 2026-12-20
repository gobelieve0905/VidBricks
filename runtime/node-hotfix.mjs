import fs from 'node:fs';
import {Worker} from 'node:worker_threads';

// This is the complete Node patch surface. The publisher is trusted to run
// code with application privileges. Import checks enforce compatibility,
// they do not provide a sandbox.
const modules={
  'batch.mjs':['BatchQueue','progress'],
  'assistant.mjs':['assistant','ask','history','remember','parseAnswer'],
  'creation.mjs':['creation','chime'],
  'translation.mjs':['translate'],
  'framing.mjs':['framing'],
  'variants.mjs':['variants','previews'],
  'reconstruction.mjs':['reconstruct']
};
export const nodeFiles=new Set(Object.keys(modules).map(name=>'node/'+name));

// Keep this contract independent of the files being packaged. The release
// checkout already contains the edits, so it cannot be its own baseline.
const dependencies={
  'assistant.mjs':['node:stream','./media-library.mjs','./src/reframe.mjs','./src/creation-requirements.mjs',
    './pi-history.mjs','../src/video-guide.mjs','./assistant-history.mjs','./assistant-request.mjs','./edit-context.mjs',
    'node:path','./assistant-context.mjs','../src/pi.mjs','../src/files.mjs','./trial.mjs','./src/guard.mjs',
    './translation.mjs','./variants.mjs','./creation.mjs','./framing.mjs','./reconstruction.mjs'],
  'batch.mjs':['./src/delivery-check.mjs','node:fs','node:path','node:crypto','../src/files.mjs','./delivery.mjs','./host.mjs',
    './src/editions.mjs','./src/matrix.mjs','./trial.mjs','./src/export-rate.mjs','./version-export.mjs'],
  'creation.mjs':['./creation-stages.mjs','node:path','node:crypto','node:stream','../src/video-guide.mjs','../src/files.mjs',
    '../scripts/render/pcm.mjs','./media-library.mjs','./trial.mjs','./src/story.mjs','./src/brief.mjs','./src/sound.mjs','./studio-agent.mjs','./generated-art.mjs'],
  'translation.mjs':['./src/editions.mjs','./src/localization.mjs'],
  'framing.mjs':['./src/reframe.mjs','./src/editions.mjs','./src/scene.mjs','../src/layers.mjs','./src/guard.mjs','./trial.mjs'],
  'variants.mjs':['./src/editions.mjs','./src/scene.mjs','./trial.mjs','./src/rebuild.mjs','./src/contract.mjs','./src/insert.mjs'],
  'reconstruction.mjs':['./trial.mjs','./src/rebuild.mjs','../src/layers.mjs','./src/scene.mjs']
};

// Do not run a patch on the signing machine. Limit initialization to the
// declaration forms used by the shipped handlers (including text guides).
function constant(expr){
  switch(expr?.type){
    case 'StringLiteral':case 'NumericLiteral':case 'BooleanLiteral':case 'NullLiteral':
    case 'RegExpLiteral':case 'ArrowFunctionExpression':case 'FunctionExpression':return true;
    case 'TemplateLiteral':return !expr.expressions.length;
    case 'ArrayExpression':return expr.elements.every(constant);
    case 'ObjectExpression':return expr.properties.every(p=>p.type==='ObjectProperty'&&!p.computed&&constant(p.value));
    case 'CallExpression':{
      const {callee,arguments:args}=expr;
      return callee.type==='MemberExpression'&&!callee.computed&&callee.property.name==='join'&&
        callee.object.type==='ArrayExpression'&&callee.object.elements.every(item=>item?.type==='StringLiteral')&&
        args.length===1&&args[0].type==='StringLiteral'&&args[0].value.length<=8;
    }
    default:return false;
  }
}

const queueMethods=['status','start','command','close'];
function references(parse,name,source){
  const {program}=parse(source,{sourceType:'module',createImportExpressions:true});
  const refs=[],exports=new Set();
  for(const statement of program.body){
    const exported=statement.type==='ExportNamedDeclaration';
    const decl=exported?statement.declaration:statement;
    if(decl?.type==='ImportDeclaration'||decl?.type==='EmptyStatement')continue;
    if(decl?.type==='FunctionDeclaration'&&!decl.generator){
      if(exported)exports.add(decl.id.name);
      continue;
    }
    if(decl?.type==='VariableDeclaration'&&decl.kind==='const'&&
      decl.declarations.every(d=>d.id.type==='Identifier'&&constant(d.init))){
      if(exported)for(const d of decl.declarations)
        if(['ArrowFunctionExpression','FunctionExpression'].includes(d.init.type))exports.add(d.id.name);
      continue;
    }
    if(decl?.type==='ClassDeclaration'&&decl.id.name==='BatchQueue'&&!decl.superClass&&exported){
      const members=decl.body.body;
      if(members.every(m=>!m.static&&!m.computed&&
          (m.type==='ClassMethod'||m.type==='ClassProperty'&&constant(m.value)))&&
        queueMethods.every(key=>members.some(m=>m.type==='ClassMethod'&&m.kind==='method'&&m.key.name===key))&&
        members.some(m=>m.key.name==='busy'&&(m.kind==='get'||m.type==='ClassProperty'))){
        exports.add('BatchQueue');
        continue;
      }
    }
    throw Error('Unsupported Node hotfix initialization in '+name);
  }
  if(exports.has('then')||modules[name].some(key=>!exports.has(key)))throw Error('Invalid Node hotfix exports: '+name);
  function visit(node){
    if(!node||typeof node!=='object')return;
    if(node.type==='ImportExpression'||node.type==='ImportDeclaration'){
      if(node.source.type!=='StringLiteral'||!dependencies[name].includes(node.source.value)||refs.length>=64)
        throw Error('Unsupported Node hotfix dependency in '+name);
      refs.push(node.source);
    }
    if(node.type==='MetaProperty'&&node.meta.name==='import'||node.type==='Identifier'&&
      ['require','eval','Function','process','getBuiltinModule'].includes(node.name))
      throw Error('Unsupported Node hotfix dependency in '+name);
    for(const child of Object.values(node))visit(child);
  }
  visit(program);
  return refs.sort((a,b)=>a.start-b.start);
}

// Only the assistant imports other patchable modules (its five action
// handlers). Rewrite their literal URLs as well, even for an unchanged
// dispatcher. No project paths, extracted scripts or global loader hooks.
async function compile(files){
  const {parse}=await import('@babel/parser');
  const urls=new Map(),visiting=new Set();
  function resolve(name){
    if(urls.has(name))return urls.get(name);
    if(visiting.has(name))throw Error('Circular Node hotfix dependency');
    visiting.add(name);
    const original=new URL(name,import.meta.url);
    const source=files['node/'+name]?.source??fs.readFileSync(original,'utf8');
    const parts=[];
    let offset=0,size=Buffer.byteLength(source);
    for(const {value,start,end} of references(parse,name,source)){
      const target=new URL(value,original);
      const child=value.slice(2);
      const url=value.startsWith('./')&&Object.hasOwn(files,'node/'+child)?resolve(child):target.href;
      size+=url.length;
      if(size>4*1024*1024)throw Error('Node hotfix module graph too large');
      parts.push(source.slice(offset,start),JSON.stringify(url));
      offset=end;
    }
    parts.push(source.slice(offset));
    const url='data:text/javascript;base64,'+Buffer.from(parts.join('')).toString('base64');
    visiting.delete(name);
    urls.set(name,url);
    return url;
  }
  const names=Object.keys(files).filter(key=>nodeFiles.has(key)).map(key=>key.slice(5));
  if(names.includes('batch.mjs'))resolve('batch.mjs');
  if(names.some(name=>name!=='batch.mjs'))resolve('assistant.mjs');
  for(const name of names)if(!urls.has(name))throw Error('Unused Node hotfix module: '+name);
  return urls;
}

// Probe top-level initialization in a disposable worker. A broken module
// must not hang the installer, pollute its cache or write to desktop IPC.
export async function probeNode(patch,{signing=false}={}){
  if(!Object.keys(patch.files).some(key=>nodeFiles.has(key)))return;
  if(signing){
    await compile(patch.files);
    return;
  }
  const worker=new Worker(new URL('./node-hotfix-probe.mjs',import.meta.url),{
    workerData:patch,env:{},execArgv:[],stdout:true,stderr:true
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let timer;
  try {
    await new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('Node hotfix initialization failed'));
      timer=setTimeout(fail,10000);
      worker.once('message',result=>result.ok?resolve():reject(Error(result.error)));
      worker.once('error',fail);
      worker.once('exit',fail);
    });
  }finally{
    clearTimeout(timer);
    await worker.terminate();
  }
}

const loaded=new WeakMap();
export async function nodeModules(patch){
  if(!patch||!Object.keys(patch.files).some(key=>nodeFiles.has(key)))return {};
  if(!loaded.has(patch))loaded.set(patch,load(patch.files));
  return loaded.get(patch);
}

async function load(files){
  const result={};
  for(const [name,url] of await compile(files)){
    // Keep data URLs (and thus source code) out of user-facing errors.
    let mod;
    try {mod=await import(url);}
    catch {throw Error('Node hotfix initialization failed: '+name);}
    if(modules[name].some(key=>typeof mod[key]!=='function')||
      name==='batch.mjs'&&queueMethods.some(key=>typeof mod.BatchQueue.prototype?.[key]!=='function'))
      throw Error('Invalid Node hotfix exports: '+name);
    result[name]=mod;
  }
  return result;
}
