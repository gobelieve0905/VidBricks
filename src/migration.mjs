import {legacyEngine,engineImport,legacyPackage,legacyPlan,legacyRefine} from './legacy-identity.mjs';
import {adaptLevel} from './legacy-level.mjs';
import path from 'node:path';
import fs from 'node:fs';
import {parse} from '@babel/parser';
import {hash,sourceText,saveJson} from './files.mjs';
import {createProject} from './scaffold.mjs';
import {validateResources} from './resources.mjs';
import {assetFile,checkProjectContent} from './content-project.mjs';
import {validateRefinement} from './refine-store.mjs';
import {checkPositionProject} from './position-check.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {validateProject} from '../runtime/src/contract.mjs';
import {isAssetPath} from './content.mjs';

const plan='vidbricks-project.json',refine='vidbricks-refine.json';
const known={
  inline:'a79bb86b6d5d2e58680b06adc454d21a1d50370682d25aba1c1dce5dd5305d15',
  entry:'a534f5a97d16ac07c2f9b96b71de3718dd0529512563ff2ca53ffe9e32164bf3',
  stage:new Set(['2b38648cdbb1f44f4ee42261235f71892855d36fbb6dd65a6d650d1eb3de1ad7',
    'ba10a520d018a6a7f814e6a5f85cb3d2d3a6bae88cf1c39798d430f11066f1b4',
    '98c7171669504fb4b6379d03ab3cd4950086178dceaef6dc43c6c42b23aeef31']),
  art:'dc68293ab06b677763c282cbf885af19aecaac983383730770d507e11c2d5739'
};
const normalized=text=>hash(text.replaceAll('\r\n','\n'));
function into(source,dest) {
  const rel=path.relative(source,dest);
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
const field=(type,label)=>({type,label,editable:true});

function infer(spec,names) {
  const parts=new Map();
  for(const scene of spec.compositions) for(const row of scene.objects) {
    const {component:name}=row;
    if (row.audio && name==='AgentSfx') continue;
    if (row.audio || !names.has(name)) throw Error(scene.id+' / '+row.id+' · 无法映射组件 '+name);
    if (!parts.has(name)) parts.set(name,{name,version:1,legacy:true,props:{},content:{}});
    const entry=parts.get(name);
    for(const [key,value] of Object.entries(row.props??{})) {
      const type=['tint','color'].includes(key)&&typeof value==='string'?'color':typeof value;
      entry.props[key]??={...field(type,key),default:value};
    }
    for(const [key,value] of Object.entries(row.content??{}))
      entry.content[key]??=field(key==='asset'?value.kind:key,key);
  }
  return [...parts.values()];
}

function visit(node,fn) {
  if (!node||typeof node!=='object') return;
  if (node.type) fn(node);
  for (const [key,value] of Object.entries(node)) {
    if (key==='loc'||key==='comments'||key==='tokens') continue;
    if (Array.isArray(value)) for (const item of value) visit(item,fn);
    else if (value?.type) visit(value,fn);
  }
}

// A static graph, with no require/import of project code, package installation
// or execution of scripts. Only the source ranges of supported imports change.
function inspectModules(root,entry,read,report,issues,legacy) {
  const modules=new Map(),names=new Set();
  let background;
  function scan(file) {
    if(modules.has(file))return;
    if(modules.size>=200)throw Error('引用模块超过 200 个，请拆分检查');
    const text=read(file);
    const ast=parse(text,{sourceType:'module',plugins:['jsx','typescript','importAttributes']});
    modules.set(file,text);
    const replacements=[];
    const issue=(n,message)=>issues.push({file,line:n.loc.start.line,message});
    visit(ast.program,n=>{
      if(file===entry && n.type==='ExportDefaultDeclaration') {
        for(const p of n.declaration?.properties??[]) if(!p.computed) names.add(p.key?.name??p.key?.value);
      }
      if(legacy&&file===entry&&n.type==='VariableDeclarator'&&n.id.name==='options') {
        if (n.init?.type!=='ObjectExpression') issue(n,'动态画面配置需要手动适配');
        for(const p of n.init?.properties??[]) {
          if(p.key?.name==='background'&&p.value?.type==='StringLiteral') background=p.value.value;
          else issue(n,'画面选项需要手动适配 '+(p.key?.name??''));
        }
      }
      if (n.type==='ImportExpression'||n.type==='CallExpression'&&
          (n.callee?.type==='Import'||['require','eval'].includes(n.callee?.name))) issue(n,'动态导入或执行需要人工检查');
      if(!['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(n.type)||!n.source) return;
      const dep=n.source.value;
      report.imports.push({file,line:n.loc.start.line,dep});
      if(dep.startsWith('.')) {
        const base=path.posix.join(path.posix.dirname(file),dep);
        if (!base.startsWith('src/')||!isAssetPath(base)) return issue(n,'引用超出 src '+dep);
        const child=['','.jsx','.tsx','.js','.ts','.mjs','/index.jsx','/index.tsx'].map(ext=>base+ext)
          .find(f=>/\.[cm]?[jt]sx?$/.test(f)&&fs.existsSync(path.join(root,f)));
        if(!child)return issue(n,'缺少画面依赖 '+dep);
        scan(child);
      } else if(legacy&&dep===legacyEngine&&n.type==='ImportDeclaration'&&n.specifiers.length) {
        for (const s of n.specifiers) if(!['AbsoluteFill','Img','staticFile'].includes(s.imported?.name))
          issue(n,'无法自动替换 API '+(s.imported?.name??s.local?.name));
        replacements.push([n.source.start,n.source.end,"'vidbricks/legacy-drawing'"]);
      } else if([legacyPackage+'/timing',legacyPackage+'/transform',legacyPackage+'/position'].includes(dep)){
        replacements.push([n.source.start,n.source.end,JSON.stringify('vidbricks'+dep.slice(legacyPackage.length))]);
      } else if(!['react','react/jsx-runtime','vidbricks/timing','vidbricks/transform',
        'vidbricks/position','vidbricks/legacy-drawing'].includes(dep)) {
        issue(n,'未支持依赖 '+dep);
      }
    });
    let result=text;
    for(const [a,b,replacement] of replacements.reverse()) result=result.slice(0,a)+replacement+result.slice(b);
    modules.set(file,result);
  }
  if (entry) scan(entry);
  return {modules,names,background};
}

// v0.3.4–v0.4.1 stored these defaults in the single reviewed entry, not
// the manifest. Never execute that entry or infer defaults for custom JSX.
function adaptInlineStarter(original) {
  const manifest=structuredClone(original);
  const [scene]=manifest.compositions;
  if(manifest.compositions.length!==1||scene.layerEntry!==undefined||manifest.art!==undefined||
     (scene.fps!==undefined&&scene.fps!==30)||!scene.timing?.events?.length)
    throw Error('旧版单文件样板的合成或时序已定制，需要单独适配');
  const sizes={Backdrop:[640,360],Platform:[510,26],Group:[162,100],Disc:[48,48],
    Tile:[52,46],Title:[470,50],Artwork:[110,84]};
  const colors=['#244066','#47688a','#713e46','#fc876e','#ffc45e','#26486c','#78b9f2','#7fead8'];
  scene.fps=30;
  for(const [index,row] of scene.objects.entries()){
    if(!Object.hasOwn(sizes,row.component)||row.audio||!row.scalable)
      throw Error('无法映射旧版单文件图层 '+row.id);
    row.size??=sizes[row.component];
    if(['Platform','Group','Disc','Tile'].includes(row.component)){
      if(!colors[index])throw Error('无法确定旧版图层颜色 '+row.id);
      row.props??={tint:colors[index]};
    }
    if(row.id==='cards:a:tile')row.eventId??=scene.timing.events[0].id;
  }
  return manifest;
}

function inspect(source,checks) {
  const root=fs.realpathSync(source);
  const report={version:1,status:'blocked',kind:'unknown',files:{},imports:[],dependencies:[],compositions:[],issues:[]};
  const {issues}=report;
  const read=name=>{
    const text=sourceText(root,name);
    if(text===null)throw Error('缺少文件 '+name);
    report.files[name]=hash(text);
    return text;
  };
  let manifest,modules,publicDir;
  try {
    const oldNames=!fs.lstatSync(path.join(root,plan),{throwIfNoEntry:false}) &&
      !!fs.lstatSync(path.join(root,legacyPlan),{throwIfNoEntry:false});
    const original=JSON.parse(read(oldNames?legacyPlan:plan));
    const values=validateRefinement(JSON.parse(read(oldNames?legacyRefine:refine)));
    const pkg=fs.existsSync(path.join(root,'package.json'))?JSON.parse(read('package.json')):{};
    report.dependencies=Object.entries({...pkg.dependencies,...pkg.devDependencies,...pkg.optionalDependencies})
      .map(([name,version])=>({name,version,legacy:engineImport.test(name)}));
    if(!original.compositions?.length) throw Error('没有可编辑合成');
    publicDir=original.publicDir??'public';
    if(!isAssetPath(publicDir)||/^(src|node_modules|vendor|exports)$/i.test(publicDir.split('/')[0]))
      throw Error('素材目录必须位于独立的工程子目录');
    // Delivery checks need the same paths as desktop import, without
    // retaining or hashing entire videos for a migration report.
    const asset=name=>{
      if(checks)assetFile(root,name);
      else report.files[name]??=hash(fs.readFileSync(assetFile(root,name)));
    };
    for(const file of validateResources(original.resources))asset(publicDir+'/'+file);
    for (const scene of original.compositions) {
      report.compositions.push({id:scene.id,entry:scene.layerEntry,duration:scene.duration??scene.timing?.duration,
        ids:(scene.objects??[]).map(n=>n.id)});
      if (scene.layerVersion!==1||!Array.isArray(scene.objects)) throw Error('缺少图层声明 '+scene.id);
      for (const row of scene.objects) {
        const paths=[...new Set([...(row.content?.asset?.options??[]).map(o=>o.path),row.font].filter(Boolean))];
        for(const file of paths) {
          const key=publicDir+'/'+file;
          try {asset(key);}
          catch(e){issues.push({file,scene:scene.id,object:row.id,message:e.message});}
        }
      }
    }
    if(original.runtimeVersion!==undefined) {
      if(original.runtimeVersion!==1)throw Error('未知运行时版本 '+original.runtimeVersion);
      report.kind='vidbricks';
      const drawing=inspectModules(root,original.art,read,report,issues,false);
      if(oldNames||report.imports.some(({dep})=>dep.startsWith(legacyPackage+'/'))){
        report.kind='previous-project';
        validateProject(schema(original),original,values);
        checkProjectContent(root,original);
        if(!issues.length)report.status='convertible';
        return {root,report,manifest:original,publicDir,rewrites:drawing.modules};
      }
      const checked=checkPositionProject(root,{...checks,requireLayers:true});
      if(!issues.length)report.status='current';
      return {root,report,manifest:original,publicDir,checked};
    }
    if(checks)throw Error('旧工程请先执行 vidbricks scan，再迁移到新目录');
    report.kind='legacy';
    if(original.entry===legacyEngine+'/level1/index.jsx'&&publicDir===legacyEngine+'/public'&&
       original.compositions.length===1&&original.compositions[0].id==='BubbleWordDropLevel1'&&
       original.compositions[0].layerEntry===legacyEngine+'/level1/Video.jsx'){
      report.kind='legacy-canvas';
      const paths=[];
      for(const name of fs.readdirSync(assetDirectory(root,publicDir),{recursive:true}).sort()){
        if(!/\.png$/i.test(name))continue;
        const key=publicDir+'/'+name.split(path.sep).join('/');
        report.files[key]=hash(fs.readFileSync(assetFile(root,key)));
        paths.push({name:path.basename(name),path:key.slice(publicDir.length+1)});
      }
      ({manifest,modules}=adaptLevel(read,original,values,paths));
      for(const row of manifest.compositions[0].objects)if(row.audio&&row.file){
        const key=publicDir+'/'+row.content.asset.default;
        report.files[key]??=hash(fs.readFileSync(assetFile(root,key)));
      }
      validateProject(schema(manifest),manifest,values);
      if(!issues.length)report.status='convertible';
      return {root,report,manifest,modules,publicDir};
    }
    const entry=read(original.entry);
    if(original.entry==='src/index.jsx'&&normalized(entry)===known.inline){
      report.kind='starter';
      manifest=adaptInlineStarter(original);
      modules=new Map();
    }else{
      if(normalized(entry)!==known.entry) {
        issues.push({file:original.entry,message:'手写入口需要单独适配'});
        inspectModules(root,original.entry,read,report,issues,true);
      }
      for(const scene of original.compositions) {
        if(!scene.layerEntry)throw Error('缺少独立 Stage，定制的单文件入口需要手动适配');
        if(!known.stage.has(normalized(read(scene.layerEntry)))) {
          issues.push({file:scene.layerEntry,scene:scene.id,message:'Stage 已定制，保留原件'});
          if(normalized(entry)===known.entry)inspectModules(root,scene.layerEntry,read,report,issues,true);
        }
        for (const row of scene.objects) if(!row.audio&&!row.scalable)issues.push({scene:scene.id,object:row.id,message:'图层缺少缩放能力'});
      }
      const art=['src/art.jsx','src/art.tsx','src/art.js','src/art.ts'].filter(f=>fs.existsSync(path.join(root,f)));
      if(art.length!==1) throw Error('缺少唯一的画面组件入口');
      const graph=inspectModules(root,art[0],read,report,issues,true);
      const stock=normalized(read(art[0]))===known.art;
      report.kind=stock?'starter':'drawing';
      modules=stock?new Map():graph.modules;
      manifest=structuredClone(original);
      if(!stock) {
        manifest.art=art[0];
        manifest.components=infer(original,graph.names);
        if (graph.background) manifest.background=graph.background;
      }
    }
    Object.assign(manifest,{runtimeVersion:1,entry:'src/index.tsx',componentVersions:{}});
    for(const scene of manifest.compositions) {
      scene.layerEntry='src/Stage.tsx';
      for (const n of scene.objects) manifest.componentVersions[n.component]=1;
    }
    if (!issues.length) {
      checkProjectContent(root,manifest);
      validateProject(schema(manifest),manifest,values);
      report.status='convertible';
    }
  } catch(e) {issues.push({message:e.message});}
  return {root,report,manifest,modules,publicDir};
}

// Use the desktop's current/convertible/blocked decision for Skill delivery.
// A valid migration candidate is not yet an editable native project.
export function checkDesktopProject(source,options={}) {
  const {report,checked}=inspect(source,options);
  if(report.status==='convertible')throw Error('旧工程请先执行 vidbricks scan，再迁移到新目录');
  if(report.status!=='current')throw Error(report.issues.map(i=>
    [i.file,i.line,i.scene,i.object,i.message].filter(Boolean).join(' · ')).join('\n'));
  return checked;
}

export function scanProject(source) {return inspect(source).report;}

export async function migrateProject(source,destination,options) {
  const input=inspect(source),{report}=input;
  if(report.status==='current')return report;
  if(report.status!=='convertible')throw Error('旧工程未转换\n'+report.issues.map(e=>[e.file,e.line,e.scene,e.object,e.message].filter(Boolean).join(' · ')).join('\n'));
  return writeCopy(input,destination,options);
}

// A clock upgrade keeps the project's drawing sources. It never inherits the
// old package manifest, dependency tree, npm settings, or lifecycle scripts.
export async function upgradeCopy(source,destination,options,upgrade) {
  const input=inspect(source);
  if(input.report.status!=='current')throw Error('请先完成工程迁移。'+input.report.issues.map(e=>e.message).join(' · '));
  upgrade(input.manifest);
  return writeCopy(input,destination,options);
}

function assetDirectory(root,name) {
  let from=root;
  for(const part of name.split('/')){
    from=path.join(from,part);
    const stat=fs.lstatSync(from,{throwIfNoEntry:false});
    if(!stat)return;
    if(!stat.isDirectory())throw Error('目录含符号链接或类型错误 '+name);
  }
  return from;
}
function copyFolder(root,stage,name,dest=name){
  const from=assetDirectory(root,name);
  if(!from)return;
  fs.cpSync(from,path.join(stage,dest),{recursive:true,filter:file=>{
    const stat=fs.lstatSync(file);
    if(!stat.isDirectory()&&!stat.isFile())throw Error('工程含符号链接或特殊文件 '+file);
    const base=path.basename(file);
    return !base.startsWith('.')&&base.toLowerCase()!=='node_modules';
  }});
}

// Decomposition evidence is optional metadata. Preserve a regular sidecar
// when it is available, but never make a core project migration depend on its
// shape, version or readability.
function copyOptionalMetadata(root,stage,name){
  const from=path.join(root,name);
  const stat=fs.lstatSync(from,{throwIfNoEntry:false});
  if(!stat)return {status:'missing'};
  if(stat.isSymbolicLink()||!stat.isFile())
    return {status:'skipped',reason:'只复制普通文件'};
  try {
    const data=fs.readFileSync(from);
    fs.writeFileSync(path.join(stage,name),data,{flag:'wx'});
    return {status:'copied',digest:hash(data)};
  } catch (error) {
    return {status:'skipped',reason:error.message};
  }
}

async function writeCopy({root,report,manifest,modules,publicDir,rewrites},destination,options) {
  const parent=fs.realpathSync(path.dirname(destination));
  const target=path.join(parent,path.basename(destination));
  if(into(root,target)||fs.lstatSync(target,{throwIfNoEntry:false}))throw Error('请选择原工程外尚不存在的独立目录');
  const temp=fs.mkdtempSync(path.join(parent,'.vidbricks-migrate-'));
  const stage=path.join(temp,'copy');
  try {
    await createProject(stage,options);
    for(const name of ['public','src'])fs.rmSync(path.join(stage,name),{recursive:true,force:true});
    copyFolder(root,stage,publicDir,manifest.publicDir??publicDir);
    if(!modules)copyFolder(root,stage,'src');
    if((report.kind==='previous-project'||report.kind==='vidbricks')&&sourceText(root,'vidbricks-checks.json')!==null)
      fs.copyFileSync(path.join(root,'vidbricks-checks.json'),path.join(stage,'vidbricks-checks.json'));
    if((report.kind==='previous-project'||report.kind==='vidbricks')&&sourceText(root,'vidbricks-decomposition-checks.json')!==null)
      fs.copyFileSync(path.join(root,'vidbricks-decomposition-checks.json'),path.join(stage,'vidbricks-decomposition-checks.json'));
    const decompositionMetadata=copyOptionalMetadata(root,stage,'vidbricks-decomposition.json');
    for(const [name,text] of modules??[]) {
      const file=path.join(stage,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,text,{flag:'wx'});
    }
    for(const [file,text] of rewrites??[]){
      if(hash(text)!==report.files[file])fs.writeFileSync(path.join(stage,file),text);
    }
    const sourceRefine=Object.hasOwn(report.files,legacyRefine)?legacyRefine:refine;
    fs.copyFileSync(path.join(root,sourceRefine),path.join(stage,refine));
    saveJson(path.join(stage,plan),manifest);
    const result=checkPositionProject(stage,{requireLayers:true,edits:true});
    const {checkDrawings}=await import('./check-drawings.mjs');
    await checkDrawings(stage);
    const after=scanProject(root);
    if(after.status!==report.status||JSON.stringify(after.files)!==JSON.stringify(report.files))throw Error('转换期间原件变化，已停止');
    if(scanProject(stage).status!=='current')throw Error('迁移副本未通过重复扫描');
    const record={...report,status:'converted',checked:result,originalUnchanged:true,
      idsPreserved:true,refinement:hash(fs.readFileSync(path.join(stage,refine))),decompositionMetadata};
    saveJson(path.join(stage,'migration-report.json'),record);
    if(fs.lstatSync(target,{throwIfNoEntry:false}))throw Error('迁移目录已被占用');
    fs.renameSync(stage,target);
    return {...record,target};
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
}
