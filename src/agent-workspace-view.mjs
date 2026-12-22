import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {readProjectManifest} from './content-project.mjs';
import {createCodeVideoPipeline,collectCodeVideoFonts} from './code-video-pipeline.mjs';

// This module is the read-only project view shared by native, task-channel and
// MCP adapters. It deliberately keeps task scratch files outside this view.
const maxFiles=4096;
const maxSearchMatches=200;
const maxTextBytes=8*1024*1024;
const hiddenSegment=/^(?:\.|node_modules$|vendor$|dist$|build$|out$|output$|coverage$|secrets?$|credentials?$|auth(?:\.json)?$|.*\.env(?:\..*)?$)/i;
const allowedRoots=new Set([
  'scene.json','vidbricks-project.json','vidbricks-refine.json','vidbricks-checks.json',
  'dependency-lock.json','package.json','package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lockb',
  'vite.config.js','vite.config.mjs','vite.config.ts','tsconfig.json',
  'drawings','src','work','public','assets','fonts','config'
]);
const textExt=/\.(?:[cm]?[jt]sx?|json|css|scss|svg|md|txt|html|xml|srt|vtt|yaml|yml|toml|csv|glsl|vert|frag)$/i;
const binaryExt=/\.(?:png|jpe?g|webp|gif|bmp|ico|mp3|wav|m4a|ogg|mp4|mov|webm|woff2?|ttf|otf)$/i;

function normalize(name,directory=false){
  if(name===undefined||name===null||name===''||name==='.')return [];
  if(typeof name!=='string'||name.includes('\\')||name.includes(':')||name.includes('\0')||path.isAbsolute(name))
    throw Error('项目资源路径必须是项目相对路径');
  const value=name.startsWith('./')?name.slice(2):name;
  const parts=value.split('/');
  if(parts.some(part=>!part||part==='..'||hiddenSegment.test(part)))throw Error('项目资源路径越界或包含受保护目录');
  if(!parts.length)return [];
  const top=parts[0];
  if(!allowedRoots.has(top))throw Error('项目资源不在受控可见范围内');
  if(parts.length===1&&allowedRoots.has(top)&&!['scene.json','vidbricks-project.json','vidbricks-refine.json','vidbricks-checks.json','dependency-lock.json','package.json','package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lockb','vite.config.js','vite.config.mjs','vite.config.ts','tsconfig.json'].includes(top)&&!directory){
    throw Error('目录不能作为文件读取');
  }
  return parts;
}

function codeVideoPipeline(root) {
  const manifest=readProjectManifest(root);
  if (!manifest || manifest.runtimeVersion !== 1) return null;
  const scene=manifest.compositions?.[0];
  if (!scene) return null;
  const fontPaths=collectCodeVideoFonts(...(manifest.compositions??[]));
  return createCodeVideoPipeline({directory:root,manifest,scene,fontPaths,mode:'preview'});
}

function real(root){
  const resolved=fs.realpathSync(root);
  if(!fs.lstatSync(resolved).isDirectory())throw Error('项目根目录不是目录');
  return resolved;
}

function resolvePath(root,name,directory=false){
  const parts=normalize(name,directory);
  let current=root;
  for(const [index,part] of parts.entries()){
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(stat?.isSymbolicLink())throw Error('项目资源视图禁止符号链接');
    if(stat&&index<parts.length-1&&!stat.isDirectory())throw Error('项目资源父目录不是目录');
    if(stat&&index===parts.length-1&&directory&&!stat.isDirectory())throw Error('项目资源路径不是目录');
    if(stat&&index===parts.length-1&&!directory&&!stat.isFile())throw Error('项目资源路径不是文件');
  }
  return current;
}

function visibleFile(root,name){
  const file=resolvePath(root,name,false);
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if(!stat)return null;
  if(stat.size>maxTextBytes&&textExt.test(name))throw Error('项目文本文件超过工作区读取上限');
  return {file,stat};
}

function kind(name,stat){
  if(stat.isDirectory())return 'directory';
  if(binaryExt.test(name))return 'asset';
  return textExt.test(name)||name==='package-lock.json'||name==='pnpm-lock.yaml'||name==='yarn.lock'?'source':'file';
}

function digest(file){
  const state=createHash('sha256'),fd=fs.openSync(file,'r'),buffer=Buffer.allocUnsafe(1024*1024);
  try{
    let bytes;
    do{
      bytes=fs.readSync(fd,buffer,0,buffer.length,null);
      if(bytes)state.update(buffer.subarray(0,bytes));
    }while(bytes);
    return state.digest('hex');
  }finally{fs.closeSync(fd);}
}

function walk(root,directory,rows){
  if(rows.length>=maxFiles)return;
  const folder=resolvePath(root,directory,true);
  if(!fs.existsSync(folder))return;
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
    if(rows.length>=maxFiles||hiddenSegment.test(entry.name)||entry.isSymbolicLink())continue;
    const relative=directory==='.'?entry.name:`${directory}/${entry.name}`;
    if(entry.isDirectory()){
      rows.push({path:relative+'/',kind:'directory',read:true});
      walk(root,relative,rows);
      continue;
    }
    if(!entry.isFile())continue;
    const stat=fs.statSync(path.join(root,relative));
    rows.push({path:relative,kind:kind(relative,stat),bytes:stat.size,revision:digest(path.join(root,relative)),read:true});
  }
}

function list(root,directory='.'){
  const rows=[];
  const folder=resolvePath(root,directory,true);
  if(!fs.existsSync(folder))return rows;
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
    if(hiddenSegment.test(entry.name)||entry.isSymbolicLink())continue;
    const relative=directory==='.'?entry.name:`${directory}/${entry.name}`;
    if(entry.isDirectory())rows.push({path:relative+'/',kind:'directory',read:true});
    else if(entry.isFile()){
      const stat=fs.statSync(path.join(root,relative));
      rows.push({path:relative,kind:kind(relative,stat),bytes:stat.size,revision:digest(path.join(root,relative)),read:true})
    }
  }
  return rows;
}

function read(root,name,{offset=0,limit=4000,ifRevision}={}){
  const current=visibleFile(root,name);
  if(!current)return {path:name,missing:true};
  if(binaryExt.test(name))throw Error('二进制素材只能通过 project_assets 查看元数据');
  const source=fs.readFileSync(current.file,'utf8');
  if(source.includes('\0'))throw Error('项目资源不是 UTF-8 文本');
  const revision=digest(current.file);
  if(ifRevision===revision)return {path:name,revision,unchanged:true};
  if(!Number.isSafeInteger(offset)||offset<0||offset>source.length)throw Error('文本 offset 无效');
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxTextBytes)throw Error('文本 limit 无效');
  let end=Math.min(source.length,offset+limit);
  if(/[\uDC00-\uDFFF]/.test(source[offset])||/[\uD800-\uDBFF]/.test(source[offset-1]??''))throw Error('文本 offset 不能落在代理项中');
  if(/[\uDC00-\uDFFF]/.test(source[end]))end++;
  return {path:name,revision,offset,text:source.slice(offset,end),next:end<source.length?end:null,bytes:current.stat.size};
}

function search(root,{query,path:within,page=1,limit=20}={}){
  if(typeof query!=='string'||!query)throw Error('project_search 需要非空 query');
  if(!Number.isSafeInteger(page)||page<1)throw Error('搜索 page 无效');
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxSearchMatches)throw Error('搜索 limit 无效');
  const rows=[];
  const files=[];
  if(within){
    const pathParts=normalize(within,true);
    let absolute,isFile=false;
    try{absolute=resolvePath(root,within,true);}
    catch{absolute=resolvePath(root,within,false);isFile=true;}
    const stat=fs.statSync(absolute,{throwIfNoEntry:false});
    if(!stat) return {query,matches:[],total:0};
    if(stat.isFile()||isFile)files.push(within);
    else {
      const listed=[];
      walk(root,pathParts.length?pathParts.join('/'):'.',listed);
      files.push(...listed.filter(row=>row.kind!=='directory').map(row=>row.path));
    }
  }else{
    const all=[];walk(root,'.',all);files.push(...all.filter(row=>row.kind!=='directory').map(row=>row.path));
  }
  const matched=[];
  for(const name of files){
    if(typeof name!=='string'||name.endsWith('/')||binaryExt.test(name))continue;
    let source;
    try{source=fs.readFileSync(visibleFile(root,name).file,'utf8');}catch{continue;}
    let start=0,line=1;
    for(let at=source.indexOf(query);at>=0;at=source.indexOf(query,at+Math.max(query.length,1))){
      for(let i=start;i<at;i++)if(source[i]==='\n')line++;
      matched.push({path:name,line,offset:at,text:source.slice(Math.max(0,at-90),at+query.length+180)});
      start=at;
      if(matched.length>=maxSearchMatches)break;
    }
    if(matched.length>=maxSearchMatches)break;
  }
  const start=(page-1)*limit;
  return {query,matches:matched.slice(start,start+limit),total:matched.length,next:start+limit<matched.length?page+1:undefined};
}

function manifest(root){
  const rows=[];walk(root,'.',rows);
  return rows.filter(row=>row.kind!=='directory');
}

function assets(root){
  return manifest(root).filter(row=>row.kind==='asset'||/^\s*(?:public|assets|fonts)\//.test(row.path));
}

export const projectViewDefinitions=Object.freeze({
  project_context:{description:'Read the project workspace boundaries and immutable mount manifest.',schema:z.object({}).strict(),readOnly:true},
  project_list:{description:'List visible files and directories in the project workspace.',schema:z.object({directory:z.string().optional()}).strict(),readOnly:true},
  project_read:{description:'Read a visible project text source with revision and paging.',schema:z.object({path:z.string(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().max(maxTextBytes).optional(),ifRevision:z.string().optional()}).strict(),readOnly:true},
  project_search:{description:'Search visible project text sources without leaving the project workspace.',schema:z.object({query:z.string().min(1),path:z.string().optional(),page:z.number().int().positive().optional(),limit:z.number().int().positive().max(maxSearchMatches).optional()}).strict(),readOnly:true},
  project_assets:{description:'List visible project assets, fonts and media metadata without transmitting binary contents.',schema:z.object({}).strict(),readOnly:true}
});

export function describeProjectViewTools(){
  return Object.fromEntries(Object.entries(projectViewDefinitions).map(([name,spec])=>[
    name,{description:spec.description,inputSchema:z.toJSONSchema(spec.schema,{io:'input'}),readOnly:spec.readOnly}
  ]));
}

export function createProjectWorkspaceView({root,taskScratchpad=null,agentCwd=root}={}){
  const projectRoot=real(root);
  const identity=value=>{
    if(!value)return null;
    if(!fs.existsSync(value))return path.resolve(value);
    return fs.realpathSync(value);
  };
  const scratch=identity(taskScratchpad);
  const cwd=identity(agentCwd)??projectRoot;
  const boundaries={projectRoot,taskScratchpad:scratch,agentCwd:cwd};
  const pipeline=codeVideoPipeline(projectRoot);
  return {
    boundaries,
    codeVideoPipeline:pipeline,
    manifest:()=>manifest(projectRoot),
    execute(name,input={}){
      const spec=projectViewDefinitions[name];
      if(!spec)throw Error('未知项目资源工具');
      const args=spec.schema.parse(input);
      if(name==='project_context')return {schema:'vidbricks.project-view.v1',boundaries,mount:manifest(projectRoot),codeVideoPipeline:pipeline};
      if(name==='project_list')return list(projectRoot,args.directory??'.');
      if(name==='project_read')return read(projectRoot,args.path,args);
      if(name==='project_search')return search(projectRoot,args);
      if(name==='project_assets')return assets(projectRoot);
    }
  };
}

