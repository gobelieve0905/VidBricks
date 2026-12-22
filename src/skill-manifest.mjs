import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const repositoryRoot=path.resolve(import.meta.dirname,'..');
const logicalRoot='skills';
const cleanRelative=value=>{
  if(typeof value!=='string'||!value||value.includes('\\')||value.includes('\0'))
    throw Error('Skill 路径无效');
  const normalized=path.posix.normalize(value).replace(/^\.\//,'');
  if(normalized.startsWith('../')||normalized==='..'||normalized.startsWith('/')||normalized.includes('/../'))
    throw Error('Skill 路径越界');
  return normalized;
};
const digest=data=>createHash('sha256').update(data).digest('hex');

// The project copy is portable and remains the default. A host may point to
// one managed Skill root explicitly, which lets CC Switch provide the same
// primary copy to every client without changing project code.
export function skillRoot(){
  const configured=process.env.VIDBRICKS_SKILL_ROOT;
  return path.resolve(configured||path.join(repositoryRoot,logicalRoot));
}

function filePath(relative){
  const clean=cleanRelative(relative).replace(/^skills\//,'');
  const root=skillRoot(),file=path.resolve(root,clean);
  if(file!==root&& !file.startsWith(root+path.sep))throw Error('Skill 路径越界');
  return {file,clean};
}

export function readSkillDocument(relative){
  const {file,clean}=filePath(relative);
  try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('不是普通文件');
    return fs.readFileSync(file,'utf8');
  }catch(error){
    throw Error('无法读取 Skill 文档 '+relative+'，请检查 Skill 主副本是否完整',{cause:error});
  }
}

function collectFiles(directory,prefix=''){
  const rows=[];
  for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    const relative=prefix?prefix+'/'+entry.name:entry.name;
    const file=path.join(directory,entry.name);
    if(entry.isSymbolicLink())throw Error('Skill 主副本不能包含符号链接 '+relative);
    if(entry.isDirectory())rows.push(...collectFiles(file,relative));
    else if(entry.isFile()){
      const data=fs.readFileSync(file);
      rows.push({path:logicalRoot+'/'+relative,bytes:data.length,sha256:digest(data)});
    }
  }
  return rows;
}

export function skillManifest({text}={}){
  const root=skillRoot(),directory=path.join(root,'vidbricks');
  let files;
  try{files=collectFiles(directory,'vidbricks');}
  catch(error){throw Error('无法读取 VidBricks Skill 主副本 '+directory,{cause:error});}
  const primary=files.find(row=>row.path==='skills/vidbricks/SKILL.md');
  if(!primary)throw Error('Skill 主副本缺少 skills/vidbricks/SKILL.md');
  const primaryText=text===undefined?undefined:String(text);
  const primaryMatches=primaryText===undefined||digest(Buffer.from(primaryText))===primary.sha256;
  const bundleHash=digest(JSON.stringify(files));
  return {
    schema:'vidbricks.skill-manifest.v1',name:'vidbricks',sourceRoot:root,
    source:process.env.VIDBRICKS_SKILL_ROOT?'configured':'project',
    primary:{path:primary.path,bytes:primary.bytes,sha256:primary.sha256,provided:primaryMatches},
    files,bundleHash,consistent:primaryMatches
  };
}

export function assertSkillManifest(manifest,{text}={}){
  if(!manifest||manifest.schema!=='vidbricks.skill-manifest.v1'||manifest.name!=='vidbricks')
    throw Error('Skill manifest 无效');
  if(!manifest.primary||!/^[a-f0-9]{64}$/.test(manifest.primary.sha256)||
      !/^[a-f0-9]{64}$/.test(manifest.bundleHash))throw Error('Skill manifest 缺少 hash');
  if(text!==undefined&&digest(Buffer.from(String(text)))!==manifest.primary.sha256)
    throw Error('Skill 主副本 hash 不一致');
  return manifest;
}

export function skillIdentity(text){
  const manifest=skillManifest({text});
  if(manifest.consistent)return manifest;
  const data=Buffer.from(String(text??''));
  return {...manifest,source:'inline',consistent:false,
    primary:{...manifest.primary,bytes:data.length,sha256:digest(data),provided:false},
    files:[{path:manifest.primary.path,bytes:data.length,sha256:digest(data)}],
    bundleHash:digest(JSON.stringify([{path:manifest.primary.path,bytes:data.length,sha256:digest(data)}]))};
}
