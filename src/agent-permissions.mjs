import fs from 'node:fs';
import path from 'node:path';

function absolute(value,base){
  if(typeof value!=='string'||!value.trim())return;
  const text=value.trim().replace(/^['"]|['"]$/g,'');
  if(!text||text==='~'||text.startsWith('~/'))return;
  if(path.isAbsolute(text)&&!/[\r\n"'`;|<>]/.test(text))return path.normalize(text);
  if(base&&/^(?:\.\.?[\\/]|[^/\\]+[\\/])/.test(text))return path.resolve(base,text);
}

function inside(root,target){
  if(!target)return false;
  const base=path.resolve(root),candidate=path.resolve(target);
  return candidate===base||candidate.startsWith(base+path.sep);
}

function existingRealpath(value){
  try{return fs.realpathSync(value);}catch{
    let current=value,suffix=[];
    while(current&&!fs.existsSync(current)){
      const parent=path.dirname(current);
      if(parent===current)break;
      suffix.unshift(path.basename(current));current=parent;
    }
    try{return path.join(fs.realpathSync(current),...suffix);}catch{return value;}
  }
}

function collect(value,base,output=new Set()){
  if(typeof value==='string'){
    const direct=absolute(value,base);
    if(direct)output.add(direct);
    const quoted=/[\"']((?:\/(?!\/)|[A-Za-z]:[\\/])[^\"']*)[\"']/g;
    for(const match of value.matchAll(quoted)){
      const found=absolute(match[1],base);
      if(found)output.add(found);
    }
    const unquoted=value.replace(quoted,' ');
    for(const match of unquoted.matchAll(/(?:^|[\s"'`(){}\[\],])((?:\/(?!\/)|[A-Za-z]:[\\/])[^\s"'`(){}\[\],;&|<>]*)/g)){
      const found=absolute(match[1],base);
      if(found)output.add(found);
    }
  }else if(Array.isArray(value))for(const item of value)collect(item,base,output);
  else if(value&&typeof value==='object')for(const item of Object.values(value))collect(item,base,output);
  return output;
}

function localRuntimePath(value){
  const target=path.resolve(value);
  return target.startsWith('/Applications/VidBricks.app/')||
    ['/bin/zsh','/bin/bash','/bin/sh','/usr/bin/env','/usr/bin/node','/usr/local/bin/node'].includes(target)||
    /\/(?:vidbricks-turn-|vb-author-run-|vb-render-)[^/]*(?:\/|$)/.test(target);
}

// The selected VidBricks project is the default trust boundary. Paths inside
// it are already visible to the editor and do not need a second approval.
// User files outside it still go through the native client's approval UI.
export function workspacePermissionAllowed(root,{cwd,command,paths,permissions}={}){
  const boundary=root&&existingRealpath(root);
  if(!boundary||!inside(boundary,existingRealpath(cwd??root)))return false;
  const values=[paths,permissions];
  const found=collect(values,cwd??root);
  for(const value of found){
    const real=existingRealpath(value);
    if(inside(boundary,real)||localRuntimePath(real))continue;
    return false;
  }
  if(command!==undefined){
    const commands=collect(command,cwd??root);
    for(const value of commands){
      const real=existingRealpath(value);
      if(inside(boundary,real)||localRuntimePath(real))continue;
      return false;
    }
    if(typeof command==='string'&&(
      /(?:^|[\s"'])\.\.(?:[\\/]|$)/.test(command)||
      /(?:^|[\s"'`])~(?:[\\/]|$)/.test(command)||
      /(?:^|[\s"'`])\$(?:\{)?(?:HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|TMPDIR|TEMP|TMP)(?:\})?(?:[\\/]|$)/i.test(command)
    ))return false;
  }
  return true;
}

// A generic permissions request may also cover network, credentials or other
// capabilities. Only auto-handle requests that identify a filesystem scope.
export function filesystemPermissionRequest(value){
  if(value===undefined||value===null)return false;
  const text=typeof value==='string'?value:JSON.stringify(value);
  if(/(?:network|socket|process|shell|command|credential|secret|browser|computer|clipboard|mcp)/i.test(text))return false;
  return /(?:file\s*system|filesystem|file[_ -]?change|directory|folder|path|root)/i.test(text);
}

export function pathInsideWorkspace(root,value){
  const target=absolute(value,root);
  return !!target&&inside(existingRealpath(root),existingRealpath(target));
}
