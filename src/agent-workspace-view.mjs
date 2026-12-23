import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {readProjectManifest} from './content-project.mjs';
import {createCodeVideoPipeline,collectCodeVideoFonts} from './code-video-pipeline.mjs';

// This module is the read-only project view shared by native, task-channel and
// MCP adapters. It deliberately keeps task scratch files outside this view.
const maxSearchMatches=200;
const maxTextBytes=8*1024*1024;
const hiddenSegment=/^(?:\.|node_modules$|coverage$|secrets?$|credentials?$|auth(?:\.json)?$|.*\.env(?:\..*)?$)/i;
const textExt=/\.(?:[cm]?[jt]sx?|json|css|scss|svg|md|txt|html|xml|srt|vtt|yaml|yml|toml|csv|glsl|vert|frag)$/i;
const binaryExt=/\.(?:png|jpe?g|webp|gif|bmp|ico|mp3|wav|m4a|ogg|avif|flac|opus|aac|m4v|mp4|mov|webm|woff2?|ttf|otf)$/i;

export function visibleProjectPath(name){
  try{return normalize(name).length>0;}catch{return false;}
}

function normalize(name,directory=false){
  if(name===undefined||name===null||name===''||name==='.')return [];
  if(typeof name!=='string'||name.includes('\\')||name.includes(':')||name.includes('\0')||path.isAbsolute(name))
    throw Error('项目资源路径必须是项目相对路径');
  const value=name.startsWith('./')?name.slice(2):name;
  const parts=value.split('/');
  if(parts.some(part=>!part||part==='..'||hiddenSegment.test(part)))throw Error('项目资源路径越界或包含受保护目录');
  if(!parts.length)return [];
  if(parts.some(p=>/^(?:.*\.(?:pem|key|p12|pfx|keystore)|id_(?:rsa|dsa|ed25519)|(?:credentials?|secrets?|tokens?|auth)(?:\..*)?)$/i.test(p)))
    throw Error('项目资源路径包含受保护文件');
  return parts;
}

function codeVideoPipeline(root,id) {
  const manifest=readProjectManifest(root);
  if (!manifest || manifest.runtimeVersion !== 1) return null;
  const scene=id?manifest.compositions?.find(c=>c.id===id):manifest.compositions?.[0];
  if (!scene) return null;
  const fontPaths=collectCodeVideoFonts(...(manifest.compositions??[]));
  return createCodeVideoPipeline({directory:root,manifest,scene,fontPaths,mode:'preview'});
}

function real(root){
  const resolved=fs.realpathSync(root);
  if(!fs.lstatSync(resolved).isDirectory())throw Error('项目根目录不是目录');
  return resolved;
}

export function resolveWorkspacePath(root,name,directory=false){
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
  const file=resolveWorkspacePath(root,name,false);
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if(!stat)return null;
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

function walk(root,directory,rows,recursive=true,hashFiles=true){
  const folder=resolveWorkspacePath(root,directory,true);
  if(!fs.existsSync(folder))return;
  for(const entry of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    if(entry.isSymbolicLink())continue;
    const relative=directory==='.'?entry.name:directory+'/'+entry.name;
    try{normalize(relative,true);}catch{continue;}
    try{
      if(entry.isDirectory()){
        if(recursive)walk(root,relative,rows,true,hashFiles);
        else rows.push({path:relative+'/',kind:'directory',read:true});
      }else if(entry.isFile()){
        const file=resolveWorkspacePath(root,relative),stat=fs.statSync(file);
        const row={path:relative,kind:kind(relative,stat),bytes:stat.size};
        if(!hashFiles){rows.push({...row,read:!binaryExt.test(relative)});continue;}
        if(binaryExt.test(relative)){rows.push({...row,read:false,revision:digest(file)});continue;}
        try{rows.push({...row,read:true,revision:scanText(file,()=>{}).revision});}
        catch(error){
          if(!(error instanceof TypeError)&&!error.message.includes('UTF-8'))throw error;
          rows.push({...row,read:false,revision:digest(file),issue:'not-utf8'});
        }
      }
    }catch(error){rows.push({path:relative,read:false,issue:error.code??'unavailable'});}
  }
}

function list(root,directory='.'){
  const rows=[];
  walk(root,normalize(directory,true).join('/')||'.',rows,false);
  return rows;
}

// Hash and decode the same bytes. The page budget never truncates a file
// or makes a large generated source disappear from the project view.
function scanText(file,consume){
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const buffer=Buffer.allocUnsafe(128*1024),state=createHash('sha256');
  const fd=fs.openSync(file,'r');
  let length=0;
  try{
    const stamp=fs.fstatSync(fd,{bigint:true});
    for(;;){
      const bytes=fs.readSync(fd,buffer,0,buffer.length,null);
      const data=buffer.subarray(0,bytes);
      state.update(data);
      const text=decoder.decode(data,{stream:!!bytes});
      if(text.includes('\0'))throw Error('项目资源不是 UTF-8 文本');
      consume(text,length,!bytes);
      length+=text.length;
      if(!bytes)break;
    }
    const end=fs.statSync(file,{bigint:true});
    if(['dev','ino','size','mtimeNs','ctimeNs'].some(k=>end[k]!==stamp[k]))throw Error('读取期间文件已变化，请重试');
    return {length,revision:state.digest('hex'),bytes:Number(end.size)};
  }finally{fs.closeSync(fd);}
}

function read(root,name,{offset=0,limit=4000,ifRevision,expectedRevision}={}){
  const current=visibleFile(root,name);
  if(!current)return {path:name,missing:true};
  if(binaryExt.test(name))throw Error('二进制素材请用 video_pick 或 video_frames 查看画面，video_audio 查看声音，project_assets 列出路径');
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('文本 offset 无效');
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxTextBytes)throw Error('文本 limit 无效');
  let page='';
  const {length,revision,bytes}=scanText(current.file,(text,start)=>{
    if(offset<start+text.length&&start<offset+limit+1)
      page+=text.slice(Math.max(0,offset-start),offset+limit+1-start);
  });
  if(expectedRevision&&expectedRevision!==revision)throw Error('文本版本已变化，请重新读取');
  if(ifRevision===revision)return {path:name,revision,unchanged:true};
  if(offset>length)throw Error('文本 offset 无效');
  if(/[\uDC00-\uDFFF]/.test(page[0]))throw Error('文本 offset 不能落在代理项中');
  let end=Math.min(page.length,limit);
  if(/[\uDC00-\uDFFF]/.test(page[end]))end++;
  return {path:name,revision,offset,text:page.slice(0,end),next:offset+end<length?offset+end:null,bytes};
}

function search(root,{query,path:within,page=1,limit=20,ifRevision}={}){
  if(typeof query!=='string'||!query)throw Error('project_search 需要非空 query');
  if(!Number.isSafeInteger(page)||page<1)throw Error('搜索 page 无效');
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxSearchMatches)throw Error('搜索 limit 无效');
  const files=[];
  if(within){
    const pathParts=normalize(within,true);
    let absolute,isFile=false;
    try{absolute=resolveWorkspacePath(root,within,true);}
    catch{absolute=resolveWorkspacePath(root,within,false);isFile=true;}
    const stat=fs.statSync(absolute,{throwIfNoEntry:false});
    if(!stat){
      if(ifRevision)throw Error('搜索范围已变化，请从第一页重新搜索');
      return {query,matches:[],total:0};
    }
    if(stat.isFile()||isFile)files.push(within);
    else {
      const listed=[];
      walk(root,pathParts.length?pathParts.join('/'):'.',listed,true,false);
      files.push(...listed.filter(row=>row.kind!=='directory').map(row=>row.path));
    }
  }else{
    const all=[];walk(root,'.',all,true,false);files.push(...all.filter(row=>row.kind!=='directory').map(row=>row.path));
  }
  const matched=[],skipped=[];
  const fingerprint=createHash('sha256').update(JSON.stringify([query,within,limit]));
  const first=(page-1)*limit;
  let total=0;
  for(const name of files){
    if(typeof name!=='string'||name.endsWith('/')||binaryExt.test(name))continue;
    const startTotal=total,startCount=matched.length;
    let tail='',cursor=0,line=1;
    try{
      const {revision}=scanText(visibleFile(root,name).file,(chunk,position,last)=>{
        const text=tail+chunk,base=position-tail.length;
        const stop=last?text.length:Math.max(0,text.length-query.length-180);
        let from=cursor-base;
        for(let at=text.indexOf(query,from);at>=0&&at<stop;at=text.indexOf(query,from)){
          for(let i=from;i<at;i++)if(text[i]==='\n')line++;
          if(total++>=first&&matched.length<limit)matched.push({path:name,line,offset:at+base,
            text:text.slice(Math.max(0,at-90),at+query.length+180)});
          from=at+query.length;
          for(let i=at;i<from;i++)if(text[i]==='\n')line++;
        }
        for(let i=from;i<stop;i++)if(text[i]==='\n')line++;
        cursor=base+Math.max(from,stop);
        tail=text.slice(Math.max(0,cursor-base-90));
      });
      fingerprint.update(JSON.stringify([name,revision]));
    }catch{
      matched.length=startCount;total=startTotal;skipped.push(name);
    }
  }
  const revision=fingerprint.update(JSON.stringify(skipped)).digest('hex');
  if(ifRevision&&revision!==ifRevision)throw Error('搜索内容已变化，请从第一页重新搜索');
  return {query,revision,matches:matched,total,next:first+limit<total?page+1:undefined,partial:!!skipped.length,skipped};

}

function manifest(root){
  const rows=[];walk(root,'.',rows);
  return rows.filter(row=>row.kind!=='directory');
}

function assets(root){
  const prefix=(readProjectManifest(root)?.publicDir??'public')+'/';
  return manifest(root).filter(row=>row.kind==='asset'||row.path.startsWith(prefix)||/^\s*(?:public|assets|fonts)\//.test(row.path))
    .map(row=>row.path.startsWith(prefix)?{...row,source:row.path.slice(prefix.length)}:row);
}

const paging={offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().optional(),
  expectedRevision:z.string().optional()};
const pageHelp=' Pass limit for {items, revision, total, returned, next}. Continue at offset=next with expectedRevision.';
function page(rows,{offset,limit,expectedRevision},scope){
  if(offset===undefined&&limit===undefined&&expectedRevision===undefined)return rows;
  const revision=createHash('sha256').update(JSON.stringify([scope,rows])).digest('hex');
  if(expectedRevision!==undefined&&expectedRevision!==revision)throw Error('工程列表已变化，请重新读取第一页');
  offset??=0;
  if(offset>rows.length)throw Error('列表 offset 无效');
  const items=rows.slice(offset,offset+(limit??rows.length)),end=offset+items.length;
  return {items,revision,total:rows.length,offset,returned:items.length,next:end<rows.length?end:null};
}

export const projectViewDefinitions=Object.freeze({
  project_context:{description:'Read the project workspace boundaries and immutable mount manifest. Paging applies to mount.'+pageHelp,schema:z.object(paging).strict(),readOnly:true},
  project_list:{description:'List visible files and directories in the project workspace.'+pageHelp,schema:z.object({...paging,directory:z.string().optional()}).strict(),readOnly:true},
  project_read:{description:'Read a visible project text source with revision and paging. Continue at next using expectedRevision. ifRevision is a conditional read.',schema:z.object({path:z.string(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().positive().max(maxTextBytes).optional(),expectedRevision:z.string().optional(),ifRevision:z.string().optional()}).strict(),readOnly:true},
  project_search:{description:'Search visible project text sources without leaving the project workspace.',schema:z.object({query:z.string().min(1),ifRevision:z.string().optional(),path:z.string().optional(),page:z.number().int().positive().optional(),limit:z.number().int().positive().max(maxSearchMatches).optional()}).strict(),readOnly:true},
  project_assets:{description:'List visible project assets, fonts and media metadata without transmitting binary contents. For pictures use video_pick with the media source field.'+pageHelp,schema:z.object(paging).strict(),readOnly:true}
});

export function describeProjectViewTools(){
  return Object.fromEntries(Object.entries(projectViewDefinitions).map(([name,spec])=>[
    name,{description:spec.description,inputSchema:z.toJSONSchema(spec.schema,{io:'input'}),readOnly:spec.readOnly}
  ]));
}

export function workspaceFiles(root){
  const rows=[];
  walk(real(root),'.',rows,true,false);
  return rows;
}

export function createProjectWorkspaceView({root,taskScratchpad=null,agentCwd=root,composition}={}){
  const projectRoot=real(root);
  const identity=value=>{
    if(!value)return null;
    if(!fs.existsSync(value))return path.resolve(value);
    return fs.realpathSync(value);
  };
  const scratch=identity(taskScratchpad);
  const cwd=identity(agentCwd)??projectRoot;
  const boundaries={projectRoot,taskScratchpad:scratch,agentCwd:cwd};
  const pipeline=codeVideoPipeline(projectRoot,composition);
  return {
    boundaries,
    codeVideoPipeline:pipeline,
    manifest:()=>manifest(projectRoot),
    execute(name,input={}){
      const spec=projectViewDefinitions[name];
      if(!spec)throw Error('未知项目资源工具');
      const args=spec.schema.parse(input);
      if(name==='project_context')return {schema:'vidbricks.project-view.v1',boundaries,mount:page(manifest(projectRoot),args,name),codeVideoPipeline:pipeline};
      if(name==='project_list')return page(list(projectRoot,args.directory??'.'),args,[name,args.directory??'.']);
      if(name==='project_read')return read(projectRoot,args.path,args);
      if(name==='project_search')return search(projectRoot,args);
      if(name==='project_assets')return page(assets(projectRoot),args,name);
    }
  };
}

